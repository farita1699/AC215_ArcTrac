"""Ingest literature (markdown and PDF) into pgvector.

    uv run python -m app.ingest /data/literature

Markdown files may start with a header block of `key: value` lines
(protocol_phase, intervention_type, evidence_level, year, title, source_id)
followed by a blank line and the body.

PDFs take their metadata from `sources.csv` in the same folder (one row per
file, same keys plus `file`). Text is extracted page by page, the reference
list and running headers/footers are dropped, and sentences are packed into
chunks of <= MAX_CHARS that overlap by ~OVERLAP_CHARS. Each chunk's `section` is
its page ("p. 6") so citations point somewhere a reader can check. See
data/literature/README.md."""

import csv
import logging
from collections import Counter
import re
import sys
from pathlib import Path

from sqlalchemy import text

from app.rag import Chunk, chunk_markdown, embed, embedder, engine

CATALOG = "sources.csv"
MAX_CHARS = 1200
OVERLAP_CHARS = 150  # tail of each chunk repeated at the start of the next
MIN_CHARS = 80  # drops fragments like "Table 3." or stray captions
# Running headers/footers: lines in the top/bottom EDGE_LINES of a page that recur
# (digits ignored, so page numbers match) on at least this share of pages.
EDGE_LINES = 3
REPEAT_SHARE = 0.4
# A line that is only "References" (any case) starts the bibliography.
REFERENCES_RE = re.compile(r"^\s*(references|reference list|bibliography)\s*$", re.I | re.M)
SENTENCE_RE = re.compile(r"(?<=[.!?])\s+")

logging.getLogger("pypdf").setLevel(logging.ERROR)  # font-encoding warnings are noise


def parse_markdown(path: Path) -> tuple[dict, str]:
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


def load_catalog(folder: Path) -> dict[str, dict]:
    path = folder / CATALOG
    if not path.exists():
        return {}
    with path.open(encoding="utf-8", newline="") as f:
        return {row["file"]: row for row in csv.DictReader(f)}


def clean_page(raw: str) -> str:
    """Join PDF line breaks into prose and undo end-of-line hyphenation."""
    t = re.sub(r"(\w)- *\n\s*(\w)", r"\1\2", raw)  # "arthro-\nscopic" -> "arthroscopic"
    t = re.sub(r"\s*\n\s*", " ", t)
    return re.sub(r"[ \t]+", " ", t).strip()


def _line_key(line: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\d+", "#", line)).strip().lower()


def strip_repeated_lines(pages: list[str]) -> list[str]:
    """Remove running headers/footers (journal name, author, page number) that
    recur at the top or bottom of many pages."""
    if len(pages) < 3:
        return pages
    split = [[ln for ln in p.splitlines() if ln.strip()] for p in pages]

    def edges(lines: list[str]) -> list[tuple[int, str]]:
        n = len(lines)
        idx = set(range(min(EDGE_LINES, n))) | set(range(max(0, n - EDGE_LINES), n))
        return [(i, lines[i]) for i in sorted(idx)]

    counts = Counter(k for lines in split for k in {_line_key(ln) for _, ln in edges(lines)})
    repeated = {k for k, c in counts.items() if c >= max(2, REPEAT_SHARE * len(pages))}
    out = []
    for lines in split:
        drop = {i for i, ln in edges(lines) if _line_key(ln) in repeated}
        out.append("\n".join(ln for i, ln in enumerate(lines) if i not in drop))
    return out


def pdf_pages(path: Path) -> list[str]:
    """Cleaned text per page: reference list cut, running headers/footers removed."""
    from pypdf import PdfReader  # imported lazily: only ingest needs it

    raw_pages = []
    for page in PdfReader(path).pages:
        raw = page.extract_text() or ""
        m = REFERENCES_RE.search(raw)
        if m:
            raw_pages.append(raw[: m.start()])
            break
        raw_pages.append(raw)
    return [clean_page(p) for p in strip_repeated_lines(raw_pages)]


def sentences(page: str) -> list[str]:
    """Sentences, with period-less runs (tables, bullet lists) cut at word
    boundaries so no piece exceeds MAX_CHARS."""
    out = []
    for s in SENTENCE_RE.split(page):
        while len(s) > MAX_CHARS:
            cut = s.rfind(" ", 0, MAX_CHARS)
            cut = cut if cut > 0 else MAX_CHARS
            out.append(s[:cut])
            s = s[cut:].lstrip()
        out.append(s)
    return out


def _joined_len(parts: list[str]) -> int:
    return sum(map(len, parts)) + max(len(parts) - 1, 0)


def overlap_tail(parts: list[str]) -> list[str]:
    """Last sentences of a chunk totalling <= OVERLAP_CHARS; if the final sentence
    alone is longer, its last OVERLAP_CHARS starting at a word boundary."""
    tail: list[str] = []
    for s in reversed(parts):
        if _joined_len([s, *tail]) > OVERLAP_CHARS:
            break
        tail.insert(0, s)
    if not tail and parts:
        piece = parts[-1][-OVERLAP_CHARS:]
        tail = [piece[piece.find(" ") + 1:]]
    return tail


def chunk_pdf(source_id: str, title: str, pages: list[str]) -> list[Chunk]:
    """Sentence-packed chunks of up to MAX_CHARS that never cross a page; each
    chunk starts with the last ~OVERLAP_CHARS of the previous one on that page,
    so a recommendation split at a boundary is still whole in one chunk."""
    chunks: list[Chunk] = []

    def flush(parts: list[str], page_no: int) -> None:
        body = " ".join(parts).strip()
        if len(body) >= MIN_CHARS:
            chunks.append(Chunk(source_id, title, f"p. {page_no}", body, len(chunks)))

    for page_no, page in enumerate(pages, start=1):
        parts: list[str] = []
        fresh = 0  # sentences not already emitted in the previous chunk
        for sentence in sentences(page):
            if fresh and _joined_len([*parts, sentence]) > MAX_CHARS:
                flush(parts, page_no)
                parts, fresh = overlap_tail(parts), 0
            if _joined_len([*parts, sentence]) > MAX_CHARS:
                parts = []  # overlap does not fit next to this long sentence
            parts.append(sentence)
            fresh += 1
        if fresh:
            flush(parts, page_no)
    return chunks


def store(meta: dict, chunks: list[Chunk]) -> int:
    # Embed title + text so short chunks still carry their document's topic.
    vecs = embed([f"{c.title}\n{c.text}" for c in chunks])
    with engine().begin() as conn:  # one transaction per source: a failure keeps earlier ones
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
                    "phase": meta.get("protocol_phase") or None,
                    "itype": meta.get("intervention_type") or None,
                    "elevel": meta.get("evidence_level") or None,
                    "year": int(meta["year"]) if meta.get("year") else None,
                    "idx": c.chunk_index,
                    "text": c.text,
                    "emb": str(v),
                },
            )
    return len(chunks)


def ingest_dir(folder: Path) -> int:
    n = 0
    for md in sorted(folder.glob("*.md")):
        if md.name.lower() == "readme.md":
            continue
        meta, body = parse_markdown(md)
        count = store(meta, chunk_markdown(meta["source_id"], meta["title"], body))
        print(f"{md.name}: {count} chunks")
        n += count

    catalog = load_catalog(folder)
    for pdf in sorted(folder.glob("*.pdf")):
        meta = catalog.get(pdf.name)
        if meta is None:
            print(f"SKIP {pdf.name}: no row in {CATALOG}")
            continue
        chunks = chunk_pdf(meta["source_id"], meta["title"], pdf_pages(pdf))
        if not chunks:
            print(f"SKIP {pdf.name}: no extractable text (scanned PDF?)")
            continue
        count = store(meta, chunks)
        print(f"{pdf.name}: {count} chunks")
        n += count
    return n


if __name__ == "__main__":
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "/data/literature")
    print(f"embedder: {embedder()}")
    print(f"ingested {ingest_dir(folder)} chunks from {folder}")
