"""Ingest markdown literature into pgvector.

    uv run python -m app.ingest /data/literature

Each file may start with a YAML-ish header block of `key: value` lines
(protocol_phase, intervention_type, evidence_level, year, title, source_id)
followed by a blank line and the markdown body. See data/literature/README.md."""

import sys
from pathlib import Path

from sqlalchemy import text

from app.rag import chunk_markdown, embed, embedder, engine


def parse(path: Path) -> tuple[dict, str]:
    raw = path.read_text(encoding="utf-8")
    meta: dict[str, str] = {}
    body = raw
    head, _, rest = raw.partition("\n\n")
    if all(":" in ln for ln in head.splitlines() if ln.strip()):
        for ln in head.splitlines():
            k, _, v = ln.partition(":")
            meta[k.strip()] = v.strip()
        body = rest
    meta.setdefault("source_id", path.stem)
    meta.setdefault("title", path.stem)
    return meta, body


def ingest_dir(folder: Path) -> int:
    n = 0
    with engine().begin() as conn:
        for md in sorted(folder.glob("*.md")):
            if md.name.lower() == "readme.md":
                continue
            meta, body = parse(md)
            chunks = chunk_markdown(meta["source_id"], meta["title"], body)
            vecs = embed([c.text for c in chunks])
            conn.execute(
                text("DELETE FROM literature_chunks WHERE source_id = :s"), {"s": meta["source_id"]}
            )
            for c, v in zip(chunks, vecs):
                conn.execute(
                    text(
                        """INSERT INTO literature_chunks
                           (source_id, title, section, protocol_phase, intervention_type,
                            evidence_level, year, chunk_index, text, embedding)
                           VALUES (:source_id, :title, :section, :phase, :itype,
                                   :elevel, :year, :idx, :text, CAST(:emb AS vector))"""
                    ),
                    {
                        "source_id": c.source_id,
                        "title": c.title,
                        "section": c.section,
                        "phase": meta.get("protocol_phase"),
                        "itype": meta.get("intervention_type"),
                        "elevel": meta.get("evidence_level"),
                        "year": int(meta["year"]) if meta.get("year") else None,
                        "idx": c.chunk_index,
                        "text": c.text,
                        "emb": str(v),
                    },
                )
                n += 1
            print(f"{md.name}: {len(chunks)} chunks")
    return n


if __name__ == "__main__":
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "/data/literature")
    print(f"embedder: {embedder()}")
    print(f"ingested {ingest_dir(folder)} chunks from {folder}")
