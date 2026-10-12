"""Literature sync: every planning case, idempotency, atomicity and validation.

Runs against an in-memory store and a fake embedder (no Postgres, no API), so
the counts asserted here are exact: `embedder.calls` is every text embedded."""

import hashlib
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path

import pytest
from app.sync import State

from app import ingest, sync

BODY = (
    "# Results\n\nRetear rates were higher in older patients across thirty-one studies.\n\n"
    "# Discussion\n\nEarly passive motion did not increase retear in small tears."
)


def write_md(folder: Path, source_id: str, body: str = BODY, **tags) -> Path:
    header = {"source_id": source_id, "title": f"Title of {source_id}",
              "protocol_phase": "all", "intervention_type": "complications",
              "evidence_level": "meta_analysis", "year": "2021", **tags}
    path = folder / f"{source_id}.md"
    path.write_text("\n".join(f"{k}: {v}" for k, v in header.items()) + "\n\n" + body,
                    encoding="utf-8")
    return path


class FakeEmbedder:
    def __init__(self, id_: str = "fake:4", fail_on: str | None = None):
        self.id, self.fail_on, self.calls = id_, fail_on, 0

    def vector(self, text_: str) -> list[float]:
        h = hashlib.sha256((self.id + text_).encode()).digest()
        return [b / 255 for b in h[:4]]

    def embed(self, texts):
        self.calls += len(texts)
        if self.fail_on and any(self.fail_on in t for t in texts):
            raise RuntimeError("embedding API error")
        return [self.vector(t) for t in texts]

    def produced(self, vector, text_):
        return vector == self.vector(text_)


class MemoryStore:
    """Same contract as sync.PgStore, held in lists so duplicates would be visible."""

    def __init__(self):
        self.chunks: list[dict] = []
        self.sources: dict[str, State] = {}
        self.writes = 0

    def schema_ready(self):
        return True

    @contextmanager
    def lock(self):
        yield True

    def states(self):
        return {k: replace(v) for k, v in self.sources.items()}

    def chunk_counts(self):
        counts: dict[str, int] = {}
        for c in self.chunks:
            counts[c["source_id"]] = counts.get(c["source_id"], 0) + 1
        return counts

    def _of(self, sid):
        return sorted((c for c in self.chunks if c["source_id"] == sid), key=lambda c: c["chunk_index"])

    def stored_chunks(self, sid):
        return [(c["title"], c["section"], c["text"]) for c in self._of(sid)]

    def first_embedding(self, sid):
        rows = self._of(sid)
        return rows[0]["embedding"] if rows else None

    def replace(self, src, chunks, vectors, state):
        self.writes += 1
        new = [{"source_id": src.source_id, "title": c.title, "section": c.section,
                "chunk_index": c.chunk_index, "text": c.text, "embedding": v, **src.tags}
               for c, v in zip(chunks, vectors, strict=True)]
        self.chunks = [c for c in self.chunks if c["source_id"] != src.source_id] + new
        self.sources[src.source_id] = state

    def update_tags(self, src, state):
        self.writes += 1
        for c in self.chunks:
            if c["source_id"] == src.source_id:
                c.update(src.tags)
        self.sources[src.source_id] = state

    def delete(self, sid):
        self.writes += 1
        self.chunks = [c for c in self.chunks if c["source_id"] != sid]
        self.sources.pop(sid, None)

    def assert_consistent(self):
        keys = [(c["source_id"], c["chunk_index"]) for c in self.chunks]
        assert len(keys) == len(set(keys)), "duplicate chunks"
        for sid, st in self.sources.items():
            assert len(self._of(sid)) == st.chunk_count
        for c in self.chunks:  # never empty tags
            assert c["protocol_phase"] and c["intervention_type"] and c["evidence_level"]


@pytest.fixture
def lib(tmp_path):
    write_md(tmp_path, "longo2021")
    write_md(tmp_path, "hong2020", intervention_type="complications", year="2020")
    return tmp_path


def sync_once(folder, store, embedder=None, **kw):
    embedder = embedder or FakeEmbedder()
    report = sync.run(folder, store, embedder, **kw)
    store.assert_consistent()
    return report, embedder


# ---- the planning cases ------------------------------------------------------

def test_new_sources_are_added_and_embedded(lib):
    store = MemoryStore()
    report, emb = sync_once(lib, store)
    assert (report.added, report.embedding_calls) == (2, len(store.chunks))
    assert emb.calls == len(store.chunks) > 0


def test_second_sync_changes_nothing(lib):
    store = MemoryStore()
    sync_once(lib, store)
    before, writes = [dict(c) for c in store.chunks], store.writes
    report, emb = sync_once(lib, store)
    assert (report.unchanged, report.embedding_calls, emb.calls) == (2, 0, 0)
    assert store.chunks == before and store.writes == writes  # no duplicates, no writes


def test_adding_one_paper_embeds_only_that_paper(lib):
    store = MemoryStore()
    sync_once(lib, store)
    write_md(lib, "burns2021", intervention_type="home_rehabilitation")
    report, emb = sync_once(lib, store)
    new_chunks = len(store._of("burns2021"))
    assert (report.added, report.unchanged) == (1, 2)
    assert emb.calls == report.embedding_calls == new_chunks


def test_content_change_rebuilds_only_that_source(lib):
    store = MemoryStore()
    sync_once(lib, store)
    write_md(lib, "longo2021", body=BODY + "\n\nA new sentence about retear after six months.")
    report, emb = sync_once(lib, store)
    assert (report.rebuilt, report.unchanged) == (1, 1)
    assert emb.calls == len(store._of("longo2021"))
    assert "six months" in " ".join(t for _, _, t in store.stored_chunks("longo2021"))


def test_title_change_rebuilds_because_title_is_embedded(lib):
    store = MemoryStore()
    sync_once(lib, store)
    path = lib / "longo2021.md"
    path.write_text(path.read_text().replace("Title of longo2021", "Retear rates"), encoding="utf-8")
    report, _ = sync_once(lib, store)
    assert report.rebuilt == 1


def test_tag_change_updates_without_embedding(lib):
    store = MemoryStore()
    sync_once(lib, store)
    write_md(lib, "longo2021", protocol_phase="phase_2", year="2022")
    report, emb = sync_once(lib, store)
    assert (report.metadata_updated, report.embedding_calls, emb.calls) == (1, 0, 0)
    assert {(c["protocol_phase"], c["year"]) for c in store._of("longo2021")} == {("phase_2", 2022)}


def test_chunker_version_change_rebuilds_everything(lib, monkeypatch):
    store = MemoryStore()
    sync_once(lib, store)
    monkeypatch.setattr(ingest, "CHUNKER_VERSION", "next")
    report, _ = sync_once(lib, store)
    assert report.rebuilt == 2


def test_embedder_change_rebuilds_everything(lib):
    store = MemoryStore()
    sync_once(lib, store)
    report, emb = sync_once(lib, store, FakeEmbedder("fake:other"))
    assert report.rebuilt == 2 and emb.calls == len(store.chunks)
    assert {s.embedder for s in store.sources.values()} == {"fake:other"}


def test_removed_source_is_deleted(lib):
    store = MemoryStore()
    sync_once(lib, store)
    (lib / "hong2020.md").unlink()
    report, emb = sync_once(lib, store)
    assert (report.deleted, emb.calls) == (1, 0)
    assert "hong2020" not in store.chunk_counts() and "hong2020" not in store.sources


def test_force_rebuilds_everything(lib):
    store = MemoryStore()
    sync_once(lib, store)
    report, _ = sync_once(lib, store, force=True)
    assert report.rebuilt == 2


def test_tampered_chunk_count_triggers_rebuild(lib):
    store = MemoryStore()
    sync_once(lib, store)
    store.chunks = [c for c in store.chunks if not (c["source_id"] == "longo2021" and c["chunk_index"] == 0)]
    report, _ = sync_once(lib, store)
    assert report.rebuilt == 1


# ---- migration: chunks stored before sync existed -----------------------------

def legacy_store(lib, embedder):
    """Chunks as the old ingest wrote them: no literature_sources rows."""
    store = MemoryStore()
    sync.run(lib, store, embedder)
    store.sources.clear()
    return store


def test_existing_chunks_are_adopted_without_embedding(lib):
    emb = FakeEmbedder()
    store = legacy_store(lib, emb)
    before = [dict(c) for c in store.chunks]
    report, emb2 = sync_once(lib, store, FakeEmbedder())
    assert (report.adopted, report.embedding_calls, emb2.calls) == (2, 0, 0)
    assert store.chunks == before and set(store.sources) == {"longo2021", "hong2020"}
    report, emb3 = sync_once(lib, store)
    assert (report.unchanged, emb3.calls) == (2, 0)


def test_existing_chunks_from_another_embedder_are_rebuilt(lib):
    store = legacy_store(lib, FakeEmbedder("fake:old"))
    report, _ = sync_once(lib, store, FakeEmbedder("fake:new"))
    assert (report.adopted, report.rebuilt) == (0, 2)


def test_existing_chunks_with_different_text_are_rebuilt(lib):
    store = legacy_store(lib, FakeEmbedder())
    store.chunks[0]["text"] = "chunked by an older chunker"
    report, _ = sync_once(lib, store)
    assert report.rebuilt == 1 and report.adopted == 1


# ---- atomicity and failures -----------------------------------------------------

def test_failing_source_does_not_stop_others_and_keeps_old_chunks(lib):
    store = MemoryStore()
    sync_once(lib, store)
    old = store.stored_chunks("longo2021")
    write_md(lib, "longo2021", body=BODY + "\n\nBOOM sentence that the embedding API rejects.")
    write_md(lib, "burns2021", intervention_type="home_rehabilitation")
    report, _ = sync_once(lib, store, FakeEmbedder(fail_on="BOOM"))
    assert (report.failed, report.added) == (1, 1)
    assert store.stored_chunks("longo2021") == old  # untouched, not half-written
    report, _ = sync_once(lib, store)  # retried next time
    assert report.rebuilt == 1


def test_dry_run_writes_nothing(lib):
    store = MemoryStore()
    report, emb = sync_once(lib, store, dry_run=True)
    assert report.added == 2 and report.embedding_calls > 0
    assert emb.calls == 0 and store.writes == 0 and not store.chunks


# ---- validation -------------------------------------------------------------------

def test_invalid_tags_are_skipped_and_existing_chunks_kept(lib, caplog):
    store = MemoryStore()
    sync_once(lib, store)
    write_md(lib, "longo2021", protocol_phase="phase two")  # invalid
    write_md(lib, "smith2017", evidence_level="")  # new, missing tag
    report, emb = sync_once(lib, store)
    assert (report.skipped, report.deleted, report.added, emb.calls) == (2, 0, 0, 0)
    assert store.chunk_counts().get("longo2021") and "smith2017" not in store.chunk_counts()
    assert "protocol_phase 'phase two'" in caplog.text and "evidence_level '(empty)'" in caplog.text


def test_pdf_without_row_and_row_without_pdf_warn(lib, caplog):
    (lib / "orphan.pdf").write_bytes(b"%PDF-1.4 not parsed")
    (lib / "sources.csv").write_text(
        "file,source_id,title,year,evidence_level,intervention_type,protocol_phase,license\n"
        "missing.pdf,missing2020,Missing paper,2020,rct,complications,all,check\n",
        encoding="utf-8",
    )
    report, _ = sync_once(lib, MemoryStore())
    assert report.skipped == 1 and report.added == 2
    assert "orphan.pdf: no row in sources.csv" in caplog.text
    assert "row for 'missing.pdf' has no file" in caplog.text


def test_duplicate_source_id_is_skipped(lib):
    dup = write_md(lib, "longo2021")
    dup.rename(lib / "copy_of_longo.md")
    write_md(lib, "longo2021")
    report, _ = sync_once(lib, MemoryStore())
    assert (report.added, report.skipped) == (2, 1)


def test_validate_rejects_bad_year_and_slug():
    tags, errors = sync.validate({"source_id": "a", "title": "T", "protocol_phase": "all",
                                  "intervention_type": "Post Op", "evidence_level": "rct",
                                  "year": "20x1"})
    assert tags is None and len(errors) == 2
