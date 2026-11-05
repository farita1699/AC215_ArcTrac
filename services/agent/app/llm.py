"""Thin wrapper around Gemini on Vertex AI (google-genai SDK).

Enabled when GOOGLE_CLOUD_PROJECT is set. Credentials come from Application
Default Credentials: in Docker, GOOGLE_APPLICATION_CREDENTIALS points at a
service-account key mounted from ./secrets (see README). When disabled, the
agent falls back to its deterministic template, so the stack still runs on any
laptop without a GCP account.

Kept to three functions (`generate_json`, `embed`, `rank`) so tests can
monkeypatch them."""

import os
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


def enabled() -> bool:
    return bool(os.getenv("GOOGLE_CLOUD_PROJECT"))


@lru_cache
def _client(location: str) -> genai.Client:
    return genai.Client(
        vertexai=True, project=os.environ["GOOGLE_CLOUD_PROJECT"], location=location
    )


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
    import requests  # comes with google-auth / google-genai

    creds = _credentials()
    if not creds.valid:
        creds.refresh(google.auth.transport.requests.Request())
    project = os.environ["GOOGLE_CLOUD_PROJECT"]
    resp = requests.post(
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
