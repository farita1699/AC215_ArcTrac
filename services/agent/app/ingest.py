"""Parsing and chunking for literature sources (markdown and PDF). Pure
functions: no database access. Writing to the database is the job of
app/sync.py, which calls these to build chunks.

Markdown files may start with a header block of `key: value` lines
(protocol_phase, intervention_type, evidence_level, year, title, source_id)
followed by a blank line and the body. Chunks never cross a heading and their
`section` is the heading path ("Results > Age").

PDFs take their metadata from `sources.csv` in the same folder (one row per
file, same keys plus `file`). Text is extracted page by page, the reference
list and running headers/footers are dropped, and each chunk's `section` is its
page ("p. 6"). Protocols (evidence_level=protocol) are bullet lists of short,
unrelated rules, so they get smaller chunks (PROTOCOL_MAX_CHARS) to keep a rule
like "call your physician if you develop a fever" from drowning in its page.

Both formats pack whole sentences into chunks of <= MAX_CHARS that overlap by
~OVERLAP_CHARS.

CHUNKER_VERSION is part of every source's sync fingerprint: bump it whenever a
change here alters chunk output, and the next sync rebuilds every source."""

import csv
import logging
import re
import sys
from collections import Counter
from pathlib import Path

from app.rag import Chunk

CHUNKER_VERSION = "2026-10-12.1"
CATALOG = "sources.csv"
MAX_CHARS = 1200
PROTOCOL_MAX_CHARS = 500
OVERLAP_CHARS = 150  # tail of each chunk repeated at the start of the next
MIN_CHARS = 80  # PDF: drops fragments like "Table 3." or stray captions
MD_MIN_CHARS = 30  # markdown has no such fragments; keep short sections (a one-line conclusion)
# Running headers/footers: lines in the top/bottom EDGE_LINES of a page that recur
# (digits ignored, so page numbers match) on at least this share of pages.
EDGE_LINES = 3
REPEAT_SHARE = 0.4
# A line that is only "References" (any case) starts the bibliography.
REFERENCES_RE = re.compile(r"^\s*(references|reference list|bibliography)\s*$", re.I | re.M)
SENTENCE_RE = re.compile(r"(?<=[.!?])\s+")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")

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


def sentences(body: str, max_chars: int = MAX_CHARS) -> list[str]:
    """Sentences, with period-less runs (tables, bullet lists) cut at word
    boundaries so no piece exceeds max_chars."""
    out = []
    for s in SENTENCE_RE.split(body):
        while len(s) > max_chars:
            cut = s.rfind(" ", 0, max_chars)
            cut = cut if cut > 0 else max_chars
            out.append(s[:cut])
            s = s[cut:].lstrip()
        out.append(s)
    return out


def _joined_len(parts: list[str]) -> int:
    return sum(map(len, parts)) + max(len(parts) - 1, 0)


def overlap_tail(parts: list[str], overlap: int = OVERLAP_CHARS) -> list[str]:
    """Last sentences of a chunk totalling <= overlap chars; if the final sentence
    alone is longer, its last `overlap` chars starting at a word boundary."""
    tail: list[str] = []
    for s in reversed(parts):
        if _joined_len([s, *tail]) > overlap:
            break
        tail.insert(0, s)
    if not tail and parts:
        piece = parts[-1][-overlap:]
        tail = [piece[piece.find(" ") + 1:]]
    return tail


def pack(
    source_id: str,
    title: str,
    units: list[tuple[str | None, str]],
    max_chars: int = MAX_CHARS,
    min_chars: int = MIN_CHARS,
) -> list[Chunk]:
    """Sentence-packed chunks of up to max_chars. `units` are (section, text)
    blocks a chunk never crosses (a PDF page, a markdown section). Each chunk
    starts with the tail of the previous one in the same unit, so a
    recommendation split at a boundary is still whole in one chunk."""
    overlap = min(OVERLAP_CHARS, max_chars // 4)
    chunks: list[Chunk] = []

    def flush(parts: list[str], section: str | None) -> None:
        body = " ".join(parts).strip()
        if len(body) >= min_chars:
            chunks.append(Chunk(source_id, title, section, body, len(chunks)))

    for section, body in units:
        parts: list[str] = []
        fresh = 0  # sentences not already emitted in the previous chunk
        for sentence in sentences(body, max_chars):
            if fresh and _joined_len([*parts, sentence]) > max_chars:
                flush(parts, section)
                parts, fresh = overlap_tail(parts, overlap), 0
            if _joined_len([*parts, sentence]) > max_chars:
                parts = []  # overlap does not fit next to this long sentence
            parts.append(sentence)
            fresh += 1
        if fresh:
            flush(parts, section)
    return chunks


def chunk_pdf(
    source_id: str, title: str, pages: list[str], max_chars: int = MAX_CHARS
) -> list[Chunk]:
    return pack(source_id, title, [(f"p. {i}", p) for i, p in enumerate(pages, 1)], max_chars)


def markdown_sections(md: str) -> list[tuple[str | None, str]]:
    """(heading path, text) per section, e.g. ("Results > Age", "...")."""
    units: list[tuple[str | None, str]] = []
    path: list[tuple[int, str]] = []
    buf: list[str] = []

    def flush() -> None:
        body = "\n".join(buf).strip()
        if body:
            section = " > ".join(t for _, t in path)[:200] or None
            units.append((section, body))
        buf.clear()

    for line in md.splitlines():
        m = HEADING_RE.match(line)
        if m:
            flush()
            level = len(m.group(1))
            path[:] = [(lv, t) for lv, t in path if lv < level] + [(level, m.group(2).strip())]
        else:
            buf.append(line)
    flush()
    return units


def chunk_markdown(source_id: str, title: str, md: str) -> list[Chunk]:
    return pack(source_id, title, markdown_sections(md), min_chars=MD_MIN_CHARS)


if __name__ == "__main__":
    # Kept so old commands still work: the only way to write chunks is the sync,
    # which cannot create duplicates.
    from app.sync import main

    print("app.ingest is now app.sync (incremental); running it.")
    sys.exit(main(sys.argv[1:]))
