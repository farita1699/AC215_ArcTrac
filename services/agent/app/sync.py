"""Incremental literature sync: make `literature_chunks` match data/literature.

    uv run python -m app.sync /data/literature            # apply
    uv run python -m app.sync /data/literature --dry-run  # show the plan only
    uv run python -m app.sync /data/literature --force    # rebuild every source

Also runs automatically in a background thread when the agent starts
(ARCTRAC_LITERATURE_SYNC=0 disables it).

Every source gets fingerprints, stored per source in `literature_sources`:
  content_hash     what the chunks and their embeddings are made from: the text
                   (markdown body / PDF bytes), the title (it is embedded with
                   every chunk) and the PDF chunk size
  metadata_hash    the tags only: protocol_phase, intervention_type,
                   evidence_level, year
  chunker_version  ingest.CHUNKER_VERSION
  embedder         rag.embedder_id(), e.g. vertex:gemini-embedding-001:384

Comparing them with the repo gives one action per source:
  add          new source                              -> chunk, embed, insert
  rebuild      content / chunker / embedder changed    -> delete + chunk, embed, insert
  update_tags  only tags changed                       -> UPDATE tags, no embedding
  adopt        chunks stored before sync existed       -> verify, record state, no embedding
  delete       source removed from the repo            -> delete its chunks
  unchanged                                            -> nothing

Each action runs in its own transaction, so a source is never half-written;
(source_id, chunk_index) is unique in the DB, so it can never be duplicated.
A failing source is logged and counted and the others continue. Sources with
missing or invalid metadata are skipped with a warning, and their existing
chunks are kept (a typo in a CSV should not wipe a paper from the knowledge
base). A Postgres advisory lock stops two workers from syncing at once."""

import argparse
import hashlib
import json
import logging
import os
import re
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Protocol

import numpy as np
from sqlalchemy import text

from app import ingest, rag
from app.rag import Chunk

log = logging.getLogger("app.sync")

DEFAULT_DIR = os.getenv("ARCTRAC_LITERATURE_DIR", "/data/literature")
PMC_CATALOG = "pmc_sources.csv"
LOCK_KEY = 2152026  # app-wide id for pg_try_advisory_lock
SCHEMA_WAIT_S = 180  # startup waits this long for the schema (backend) and the sync lock

PHASES = {"phase_1", "phase_2", "phase_3", "phase_4", "all", "nonsurgical"}
EVIDENCE_LEVELS = {
    "cpg", "consensus", "meta_analysis", "systematic_review", "scoping_review", "rct",
    "cohort_study", "narrative_review", "reliability_study", "lab_study", "protocol",
    # ArcTrac movement cards (data/literature/movement_cards): written by the team,
    # citing the papers above; not evidence in their own right.
    "team_guidance",
}
SLUG_RE = re.compile(r"^[a-z0-9_]+$")


# --------------------------------------------------------------------------- model


@dataclass
class Source:
    """A literature source found in the repo, with its fingerprints."""

    source_id: str
    path: str  # relative to the literature folder
    title: str
    tags: dict
    content_hash: str
    metadata_hash: str
    build: Callable[[], list[Chunk]] = field(repr=False)


@dataclass
class State:
    """What a source's stored chunks were built from (one literature_sources row)."""

    source_id: str
    path: str
    content_hash: str
    metadata_hash: str
    chunker_version: str
    embedder: str
    chunk_count: int


@dataclass
class Action:
    kind: str  # add | rebuild | update_tags | adopt | delete | unchanged
    source_id: str
    reason: str = ""
    source: Source | None = None


@dataclass
class Report:
    added: int = 0
    rebuilt: int = 0
    metadata_updated: int = 0
    adopted: int = 0
    deleted: int = 0
    unchanged: int = 0
    skipped: int = 0
    failed: int = 0
    embedding_calls: int = 0
    dry_run: bool = False

    def summary(self) -> str:
        verb = "would embed" if self.dry_run else "embedding calls"
        return (
            f"literature sync{' (dry run)' if self.dry_run else ''}: "
            f"added={self.added} rebuilt={self.rebuilt} metadata_updated={self.metadata_updated} "
            f"adopted={self.adopted} deleted={self.deleted} unchanged={self.unchanged} "
            f"skipped={self.skipped} failed={self.failed}; {verb}={self.embedding_calls}"
        )


class Embedder(Protocol):
    id: str

    def embed(self, texts: list[str]) -> list[list[float]]: ...

    def produced(self, vector: list[float], text_: str) -> bool:
        """Whether `vector` looks like this embedder's output for `text_`, without
        an API call. Used once, to adopt chunks stored before sync existed."""
        ...


class Store(Protocol):
    def schema_ready(self) -> bool: ...
    def lock(self) -> Iterator[bool]: ...
    def states(self) -> dict[str, State]: ...
    def chunk_counts(self) -> dict[str, int]: ...
    def stored_chunks(self, source_id: str) -> list[tuple[str, str | None, str]]: ...
    def first_embedding(self, source_id: str) -> list[float] | None: ...
    def replace(self, src: Source, chunks: list[Chunk], vectors: list, state: State) -> None: ...
    def update_tags(self, src: Source, state: State) -> None: ...
    def delete(self, source_id: str) -> None: ...


def _hash(obj) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def embed_input(c: Chunk) -> str:
    """Text actually embedded for a chunk: the title gives short chunks their topic."""
    return f"{c.title}\n{c.text}"


# ----------------------------------------------------------------------- discovery


def validate(meta: dict) -> tuple[dict | None, list[str]]:
    """Required tags present and valid -> (tags, []); otherwise (None, errors)."""
    errors = []
    if not (meta.get("source_id") or "").strip():
        errors.append("missing source_id")
    if not (meta.get("title") or "").strip():
        errors.append("missing title")
    phase = (meta.get("protocol_phase") or "").strip()
    if phase not in PHASES:
        errors.append(f"protocol_phase {phase or '(empty)'!r} not in {sorted(PHASES)}")
    level = (meta.get("evidence_level") or "").strip()
    if level not in EVIDENCE_LEVELS:
        errors.append(f"evidence_level {level or '(empty)'!r} not in {sorted(EVIDENCE_LEVELS)}")
    itype = (meta.get("intervention_type") or "").strip()
    if not SLUG_RE.match(itype):
        errors.append(f"intervention_type {itype or '(empty)'!r} must be a lowercase_slug")
    year_raw = (meta.get("year") or "").strip()
    year = None
    if year_raw:
        if year_raw.isdigit() and 1900 <= int(year_raw) <= 2100:
            year = int(year_raw)
        else:
            errors.append(f"year {year_raw!r} is not a year")
    if errors:
        return None, errors
    return {"protocol_phase": phase, "intervention_type": itype, "evidence_level": level,
            "year": year}, []


@dataclass
class Discovery:
    sources: list[Source]
    skipped: list[str]  # problems that caused a source to be skipped
    warnings: list[str]  # problems that did not (e.g. a catalog row without a file)
    protected_ids: set[str]  # skipped sources whose stored chunks must be kept
    protected_paths: set[str]


def discover(folder: Path) -> Discovery:
    d = Discovery([], [], [], set(), set())
    seen: dict[str, str] = {}

    def add(src: Source) -> None:
        if src.source_id in seen:
            d.skipped.append(
                f"{src.path}: source_id {src.source_id!r} already used by {seen[src.source_id]}; skipped"
            )
            return
        seen[src.source_id] = src.path
        d.sources.append(src)

    def skip(rel: str, source_id: str | None, why: str) -> None:
        d.skipped.append(f"{rel}: {why}; skipped (stored chunks kept)")
        d.protected_paths.add(rel)
        if source_id:
            d.protected_ids.add(source_id)

    md_ids: set[str] = set()
    for md in sorted(folder.rglob("*.md")):
        if md.name.lower() == "readme.md":
            continue
        rel = md.relative_to(folder).as_posix()
        meta, body = ingest.parse_markdown(md)
        tags, errors = validate(meta)
        if errors:
            skip(rel, meta.get("source_id"), "; ".join(errors))
            continue
        sid, title = meta["source_id"].strip(), meta["title"].strip()
        md_ids.add(sid)
        add(Source(
            source_id=sid, path=rel, title=title, tags=tags,
            content_hash=_hash({"kind": "md", "title": title, "body": body}),
            metadata_hash=_hash(tags),
            build=lambda sid=sid, title=title, body=body: ingest.chunk_markdown(sid, title, body),
        ))

    catalog = ingest.load_catalog(folder)
    pdf_names = set()
    for pdf in sorted(folder.rglob("*.pdf")):
        rel = pdf.relative_to(folder).as_posix()
        pdf_names.add(pdf.name)
        row = catalog.get(pdf.name)
        if row is None:
            skip(rel, None, f"no row in {ingest.CATALOG}")
            continue
        tags, errors = validate(row)
        if errors:
            skip(rel, row.get("source_id"), f"{ingest.CATALOG} row: " + "; ".join(errors))
            continue
        sid, title = row["source_id"].strip(), row["title"].strip()
        size = ingest.PROTOCOL_MAX_CHARS if tags["evidence_level"] == "protocol" else ingest.MAX_CHARS
        add(Source(
            source_id=sid, path=rel, title=title, tags=tags,
            content_hash=_hash({
                "kind": "pdf", "title": title, "max_chars": size,
                "file": hashlib.sha256(pdf.read_bytes()).hexdigest(),
            }),
            metadata_hash=_hash(tags),
            build=lambda sid=sid, title=title, pdf=pdf, size=size: ingest.chunk_pdf(
                sid, title, ingest.pdf_pages(pdf), size
            ),
        ))

    for name, row in catalog.items():
        if name not in pdf_names:
            d.warnings.append(f"{ingest.CATALOG}: row for {name!r} has no file")
            if row.get("source_id"):
                d.protected_ids.add(row["source_id"].strip())  # keep chunks of a moved/renamed file
    pmc = folder / PMC_CATALOG
    if pmc.exists():
        import csv

        with pmc.open(encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                if row.get("source_id") and row["source_id"] not in md_ids:
                    d.warnings.append(
                        f"{PMC_CATALOG}: {row['source_id']} has no markdown file "
                        "(run app.fetch_pmc, or it was skipped as not openly licensed)"
                    )
    return d


# ------------------------------------------------------------------------ planning


def plan(disc: Discovery, store: Store, embedder_id: str, force: bool = False) -> list[Action]:
    states, counts = store.states(), store.chunk_counts()
    actions: list[Action] = []
    for s in disc.sources:
        st = states.get(s.source_id)
        if st is None:
            if counts.get(s.source_id) and not force:
                actions.append(Action("adopt", s.source_id, "chunks stored before sync", s))
            else:
                actions.append(Action("add", s.source_id, "new source", s))
        elif force:
            actions.append(Action("rebuild", s.source_id, "--force", s))
        elif st.content_hash != s.content_hash:
            actions.append(Action("rebuild", s.source_id, "content or title changed", s))
        elif st.chunker_version != ingest.CHUNKER_VERSION:
            actions.append(Action("rebuild", s.source_id,
                                  f"chunker {st.chunker_version} -> {ingest.CHUNKER_VERSION}", s))
        elif st.embedder != embedder_id:
            actions.append(Action("rebuild", s.source_id, f"embedder {st.embedder} -> {embedder_id}", s))
        elif counts.get(s.source_id, 0) != st.chunk_count:
            actions.append(Action("rebuild", s.source_id,
                                  f"{counts.get(s.source_id, 0)} chunks stored, expected {st.chunk_count}", s))
        elif st.metadata_hash != s.metadata_hash:
            actions.append(Action("update_tags", s.source_id, "tags changed", s))
        else:
            actions.append(Action("unchanged", s.source_id, "", s))

    in_repo = {s.source_id for s in disc.sources}
    for sid in sorted((set(states) | set(counts)) - in_repo):
        st = states.get(sid)
        if sid in disc.protected_ids or (st and st.path in disc.protected_paths):
            continue  # skipped this run, keep its chunks
        actions.append(Action("delete", sid, "no longer in the repo"))
    return actions


# ----------------------------------------------------------------------- execution


def _state(src: Source, n: int, embedder_id: str) -> State:
    return State(src.source_id, src.path, src.content_hash, src.metadata_hash,
                 ingest.CHUNKER_VERSION, embedder_id, n)


def _adoptable(src: Source, chunks: list[Chunk], store: Store, embedder: Embedder) -> bool:
    """Stored chunks are exactly what we would build now, made by this embedder."""
    if [(c.title, c.section, c.text) for c in chunks] != store.stored_chunks(src.source_id):
        return False
    vec = store.first_embedding(src.source_id)
    return vec is not None and bool(chunks) and embedder.produced(vec, embed_input(chunks[0]))


def run(
    folder: Path, store: Store, embedder: Embedder, dry_run: bool = False, force: bool = False
) -> Report:
    report = Report(dry_run=dry_run)
    disc = discover(folder)
    for w in disc.warnings:
        log.warning(w)
    for s in disc.skipped:
        log.warning(s)
    report.skipped = len(disc.skipped)

    for a in plan(disc, store, embedder.id, force):
        try:
            _execute(a, store, embedder, report, dry_run)
        except Exception as exc:  # one bad source must not stop the rest
            report.failed += 1
            log.error("FAILED %s %s: %s", a.kind, a.source_id, exc)
    log.info(report.summary())
    return report


def _execute(a: Action, store: Store, embedder: Embedder, report: Report, dry_run: bool) -> None:
    prefix = "would " if dry_run else ""
    if a.kind == "unchanged":
        report.unchanged += 1
        return
    if a.kind == "delete":
        if not dry_run:
            store.delete(a.source_id)
        report.deleted += 1
        log.info("%sdelete %s (%s)", prefix, a.source_id, a.reason)
        return
    if a.kind == "update_tags":
        if not dry_run:
            st = store.states()[a.source_id]
            store.update_tags(a.source, _state(a.source, st.chunk_count, embedder.id))
        report.metadata_updated += 1
        log.info("%supdate tags %s", prefix, a.source_id)
        return

    chunks = a.source.build()  # add / rebuild / adopt all need the chunks
    if not chunks:
        raise ValueError("no chunks produced (empty or scanned document?)")
    if a.kind == "adopt":
        if _adoptable(a.source, chunks, store, embedder):
            if not dry_run:
                store.update_tags(a.source, _state(a.source, len(chunks), embedder.id))
            report.adopted += 1
            log.info("%sadopt %s: %d existing chunks kept", prefix, a.source_id, len(chunks))
            return
        a = Action("rebuild", a.source_id, "stored chunks differ from current chunking/embedder",
                   a.source)

    report.embedding_calls += len(chunks)
    if not dry_run:
        vectors = embedder.embed([embed_input(c) for c in chunks])
        store.replace(a.source, chunks, vectors, _state(a.source, len(chunks), embedder.id))
    if a.kind == "add":
        report.added += 1
    else:
        report.rebuilt += 1
    log.info("%s%s %s: %d chunks (%s)", prefix, a.kind, a.source_id, len(chunks), a.reason)


# ------------------------------------------------------------ production adapters


class RagEmbedder:
    """The configured document embedder (rag.embed)."""

    def __init__(self) -> None:
        self.id = rag.embedder_id()

    def embed(self, texts: list[str]) -> list[list[float]]:
        return rag.embed(texts, task="document")

    def produced(self, vector: list[float], text_: str) -> bool:
        # The hash embedder is deterministic and local, so we can check exactly;
        # anything that is not hash output is taken to be the configured API model.
        is_hash = bool(np.allclose(vector, rag.hash_embed([text_])[0], atol=1e-4))
        return is_hash == self.id.startswith("hash:")


class PgStore:
    """literature_chunks + literature_sources in Postgres (schema owned by the backend)."""

    def schema_ready(self) -> bool:
        with rag.engine().connect() as conn:
            return bool(conn.execute(text(
                """SELECT to_regclass('public.literature_sources') IS NOT NULL
                          AND EXISTS (SELECT 1 FROM pg_indexes
                                      WHERE indexname = 'uq_literature_chunks_source_chunk')"""
            )).scalar())

    @contextmanager
    def lock(self) -> Iterator[bool]:
        conn = rag.engine().connect()
        try:
            got = bool(conn.execute(text("SELECT pg_try_advisory_lock(:k)"), {"k": LOCK_KEY}).scalar())
            try:
                yield got
            finally:
                if got:
                    conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": LOCK_KEY})
        finally:
            conn.close()

    def states(self) -> dict[str, State]:
        with rag.engine().connect() as conn:
            rows = conn.execute(text(
                """SELECT source_id, path, content_hash, metadata_hash, chunker_version,
                          embedder, chunk_count FROM literature_sources"""
            )).all()
        return {r[0]: State(*r) for r in rows}

    def chunk_counts(self) -> dict[str, int]:
        with rag.engine().connect() as conn:
            rows = conn.execute(text(
                "SELECT source_id, count(*) FROM literature_chunks GROUP BY source_id"
            )).all()
        return {r[0]: r[1] for r in rows}

    def stored_chunks(self, source_id: str) -> list[tuple[str, str | None, str]]:
        with rag.engine().connect() as conn:
            rows = conn.execute(text(
                """SELECT title, section, text FROM literature_chunks
                   WHERE source_id = :s ORDER BY chunk_index"""
            ), {"s": source_id}).all()
        return [tuple(r) for r in rows]

    def first_embedding(self, source_id: str) -> list[float] | None:
        with rag.engine().connect() as conn:
            v = conn.execute(text(
                """SELECT embedding::text FROM literature_chunks
                   WHERE source_id = :s ORDER BY chunk_index LIMIT 1"""
            ), {"s": source_id}).scalar()
        return json.loads(v) if v else None

    @staticmethod
    def _upsert_state(conn, st: State) -> None:
        conn.execute(text(
            """INSERT INTO literature_sources
                 (source_id, path, content_hash, metadata_hash, chunker_version, embedder,
                  chunk_count, synced_at)
               VALUES (:source_id, :path, :content_hash, :metadata_hash, :chunker_version,
                       :embedder, :chunk_count, now())
               ON CONFLICT (source_id) DO UPDATE SET
                 path = EXCLUDED.path, content_hash = EXCLUDED.content_hash,
                 metadata_hash = EXCLUDED.metadata_hash,
                 chunker_version = EXCLUDED.chunker_version, embedder = EXCLUDED.embedder,
                 chunk_count = EXCLUDED.chunk_count, synced_at = now()"""
        ), asdict(st))

    def replace(self, src: Source, chunks: list[Chunk], vectors: list, state: State) -> None:
        rows = [
            {"source_id": src.source_id, "title": c.title, "section": c.section,
             "idx": c.chunk_index, "text": c.text, "emb": str(list(v)), **src.tags}
            for c, v in zip(chunks, vectors, strict=True)
        ]
        with rag.engine().begin() as conn:  # one transaction: all or nothing
            conn.execute(text("DELETE FROM literature_chunks WHERE source_id = :s"),
                         {"s": src.source_id})
            conn.execute(text(
                """INSERT INTO literature_chunks
                     (source_id, title, section, protocol_phase, intervention_type,
                      evidence_level, year, chunk_index, text, embedding)
                   VALUES (:source_id, :title, :section, :protocol_phase, :intervention_type,
                           :evidence_level, :year, :idx, :text, CAST(:emb AS vector))"""
            ), rows)
            self._upsert_state(conn, state)

    def update_tags(self, src: Source, state: State) -> None:
        with rag.engine().begin() as conn:
            conn.execute(text(
                """UPDATE literature_chunks
                   SET protocol_phase = :protocol_phase, intervention_type = :intervention_type,
                       evidence_level = :evidence_level, year = :year
                   WHERE source_id = :s"""
            ), {"s": src.source_id, **src.tags})
            self._upsert_state(conn, state)

    def delete(self, source_id: str) -> None:
        with rag.engine().begin() as conn:
            conn.execute(text("DELETE FROM literature_chunks WHERE source_id = :s"), {"s": source_id})
            conn.execute(text("DELETE FROM literature_sources WHERE source_id = :s"), {"s": source_id})


# --------------------------------------------------------------------- entry points

_status: dict = {"state": "not started"}


def status() -> dict:
    """For /health: last startup-sync outcome."""
    return dict(_status)


def startup_enabled() -> bool:
    return os.getenv("ARCTRAC_LITERATURE_SYNC", "1").strip().lower() not in {"0", "false", "no", "off"}


def start_background_sync(folder: str = DEFAULT_DIR) -> threading.Thread | None:
    """Run the sync once in a daemon thread so the API starts immediately.
    Failures are logged; the service keeps running on whatever is stored."""
    if not startup_enabled():
        _status.update(state="disabled")
        log.info("literature sync on startup disabled (ARCTRAC_LITERATURE_SYNC=0)")
        return None
    t = threading.Thread(target=_startup_sync, args=(Path(folder),), name="literature-sync",
                         daemon=True)
    t.start()
    return t


def _startup_sync(folder: Path) -> None:
    store = PgStore()
    try:
        _status.update(state="waiting for schema")
        deadline = time.monotonic() + SCHEMA_WAIT_S
        while not store.schema_ready():
            if time.monotonic() > deadline:
                raise TimeoutError("literature tables not found; has the backend started?")
            time.sleep(3)
        # Another worker (or a manual sync) may be running: wait for it rather than
        # giving up; once it finishes, our run finds everything unchanged.
        while True:
            with store.lock() as got:
                if got:
                    _status.update(state="running")
                    report = run(folder, store, RagEmbedder())
                    break
            if time.monotonic() > deadline:
                _status.update(state="skipped", reason="sync lock held by another worker")
                log.warning("literature sync skipped: lock still held after %ss", SCHEMA_WAIT_S)
                return
            _status.update(state="waiting for lock")
            time.sleep(3)
        _status.update(state="done", report=asdict(report))
        rag.check_embedder_consistency(force=True)
    except Exception as exc:
        _status.update(state="failed", error=str(exc))
        log.exception("literature sync failed; the agent keeps serving the stored chunks")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.sync", description=__doc__.splitlines()[0])
    p.add_argument("folder", nargs="?", default=DEFAULT_DIR)
    p.add_argument("--dry-run", action="store_true", help="show what would change; write nothing")
    p.add_argument("--force", action="store_true", help="rebuild and re-embed every source")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    for noisy in ("httpx", "google_genai", "google"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

    store, embedder = PgStore(), RagEmbedder()
    if not store.schema_ready():
        print("literature tables missing: start the backend once (it creates them), then retry")
        return 2
    print(f"embedder: {embedder.id}")
    if args.dry_run:
        report = run(Path(args.folder), store, embedder, dry_run=True, force=args.force)
    else:
        with store.lock() as got:
            if not got:
                print("another literature sync is running; try again shortly")
                return 1
            report = run(Path(args.folder), store, embedder, force=args.force)
    print(report.summary())
    return 1 if report.failed else 0


if __name__ == "__main__":
    sys.exit(main())
