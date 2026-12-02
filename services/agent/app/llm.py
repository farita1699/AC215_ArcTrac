"""Thin wrapper around Gemini on Vertex AI (google-genai SDK).

Enabled when GOOGLE_CLOUD_PROJECT is set. Credentials come from Application
Default Credentials: in Docker, GOOGLE_APPLICATION_CREDENTIALS points at a
service-account key mounted from ./secrets (see README). When disabled, the
agent falls back to its deterministic template, so the stack still runs on any
laptop without a GCP account.

Kept to three functions (`generate_json`, `embed`, `rank`) so tests can
monkeypatch them.

Transient Vertex errors (rate limits like 429 RESOURCE_EXHAUSTED, brief 5xx
outages) are retried with exponential backoff before the agent falls back and
tells the patient: Gemini and embeddings through the SDK's own retry, the
Ranking API (plain HTTP) through `_post_with_retry`, both with the same policy."""

import logging
import os
import random
import threading
import time
from functools import lru_cache

import numpy as np
from google import genai
from google.genai import types
from pydantic import BaseModel

GEMINI_MODEL = os.getenv("ARCTRAC_GEMINI_MODEL", "gemini-3.5-flash")
EMBEDDING_MODEL = os.getenv("ARCTRAC_EMBEDDING_MODEL", "gemini-embedding-001")
# Vertex AI Ranking API (Discovery Engine). Pinned, not @latest, so a model
# update shows up as a version change in provenance instead of silently.
RERANK_MODEL = os.getenv("ARCTRAC_RERANK_MODEL", "semantic-ranker-default-005")
RANK_URL = ("https://discoveryengine.googleapis.com/v1/projects/{project}/locations/global/"
            "rankingConfigs/default_ranking_config:rank")
RANK_TIMEOUT_S = 15
# Newer Gemini models are served from the global endpoint; embeddings from a region.
GEMINI_LOCATION = os.getenv("GOOGLE_CLOUD_LOCATION", "global")
EMBEDDING_LOCATION = os.getenv("ARCTRAC_EMBEDDING_LOCATION", "us-central1")

# Retry policy for transient errors: 4 attempts in all, waiting ~1, 2, 4 s
# (+ up to 1 s jitter, each wait capped at 8 s). A call that keeps failing adds
# about 8-10 s before the fallback, well inside the backend's 120 s timeout.
RETRY_ATTEMPTS = 4
RETRY_INITIAL_S = 1.0
RETRY_MAX_S = 8.0
RETRY_STATUS = (408, 429, 500, 502, 503, 504)  # not 400/403/404: those do not heal

log = logging.getLogger(__name__)


def enabled() -> bool:
    return bool(os.getenv("GOOGLE_CLOUD_PROJECT"))


def retry_options() -> types.HttpRetryOptions:
    """The SDK's built-in retry (off unless configured), with our policy."""
    return types.HttpRetryOptions(
        attempts=RETRY_ATTEMPTS, initial_delay=RETRY_INITIAL_S, max_delay=RETRY_MAX_S,
        http_status_codes=list(RETRY_STATUS),
    )


_client_lock = threading.Lock()


@lru_cache
def _new_client(location: str) -> genai.Client:
    return genai.Client(
        vertexai=True, project=os.environ["GOOGLE_CLOUD_PROJECT"], location=location,
        http_options=types.HttpOptions(retry_options=retry_options()),
    )


def _client(location: str) -> genai.Client:
    """The one client for `location`, created on first use.

    The lock matters: /recommend runs in a thread pool, and lru_cache alone lets
    two first calls each build a client and caches only one. The other is then
    referenced by nobody (`client.models` does not keep its client alive), is
    garbage-collected, and closes its HTTP connection in __del__, so that call
    fails with "Cannot send a request, as the client has been closed"."""
    with _client_lock:
        return _new_client(location)


def _post_with_retry(url: str, **kwargs):
    """requests.post, retried on RETRY_STATUS with the same backoff as the SDK.
    Returns the last response; the caller raises for its status."""
    import requests  # comes with google-auth / google-genai

    for attempt in range(1, RETRY_ATTEMPTS + 1):
        resp = requests.post(url, **kwargs)
        if resp.status_code not in RETRY_STATUS or attempt == RETRY_ATTEMPTS:
            return resp
        wait = min(RETRY_MAX_S, RETRY_INITIAL_S * 2 ** (attempt - 1)) + random.uniform(0, 1)
        log.info("HTTP %s from %s; retry %d/%d in %.1f s", resp.status_code, url.split("/")[2],
                 attempt, RETRY_ATTEMPTS - 1, wait)
        time.sleep(wait)
    return resp  # unreachable; keeps type checkers calm


def generate_json[T: BaseModel](system: str, prompt: str, schema: type[T]) -> T:
    """One Gemini call constrained to `schema` (controlled JSON output)."""
    resp = _client(GEMINI_LOCATION).models.generate_content(
        model=GEMINI_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=system,
            response_mime_type="application/json",
            response_schema=schema,
            temperature=0.2,
        ),
    )
    return schema.model_validate_json(resp.text)


@lru_cache
def _credentials():
    import google.auth  # installed with google-genai

    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
    return creds


def rank(query: str, records: list[tuple[str, str, str]]) -> dict[str, float]:
    """Relevance (0-1) of each (id, title, content) record to `query`, from the
    Vertex AI Ranking API: a cross-encoder that reads query and passage
    together. Needs the Discovery Engine API enabled and the service account
    to hold roles/discoveryengine.viewer (see README)."""
    import google.auth.transport.requests

    creds = _credentials()
    if not creds.valid:
        creds.refresh(google.auth.transport.requests.Request())
    project = os.environ["GOOGLE_CLOUD_PROJECT"]
    resp = _post_with_retry(
        RANK_URL.format(project=project),
        headers={"Authorization": f"Bearer {creds.token}", "X-Goog-User-Project": project},
        json={"model": RERANK_MODEL, "query": query, "ignoreRecordDetailsInResponse": True,
              "records": [{"id": i, "title": t, "content": c} for i, t, c in records]},
        timeout=RANK_TIMEOUT_S,
    )
    resp.raise_for_status()
    return {r["id"]: float(r.get("score", 0.0)) for r in resp.json().get("records", [])}


def embed(texts: list[str], task_type: str, dim: int) -> list[list[float]]:
    """Embed with gemini-embedding-001 truncated to `dim` dimensions.

    Truncated (Matryoshka) vectors are not unit length, so we re-normalise for
    pgvector cosine distance. One text per request keeps us inside the
    per-request limits; the corpus is small enough that this is fine."""
    client = _client(EMBEDDING_LOCATION)
    out = []
    for t in texts:
        resp = client.models.embed_content(
            model=EMBEDDING_MODEL,
            contents=t,
            config=types.EmbedContentConfig(task_type=task_type, output_dimensionality=dim),
        )
        v = np.asarray(resp.embeddings[0].values, dtype=np.float32)
        n = np.linalg.norm(v)
        out.append((v / n if n else v).tolist())
    return out
