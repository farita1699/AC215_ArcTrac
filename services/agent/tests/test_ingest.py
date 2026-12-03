"""PDF chunking helpers (no PDF files or database needed)."""

from itertools import pairwise

from app.ingest import (
    MAX_CHARS,
    MIN_CHARS,
    OVERLAP_CHARS,
    PROTOCOL_MAX_CHARS,
    REFERENCES_RE,
    chunk_markdown,
    chunk_pdf,
    clean_page,
    markdown_sections,
    strip_repeated_lines,
)


def test_clean_page_joins_lines_and_hyphenation():
    assert clean_page("after arthro-\nscopic repair\nof the cuff") == "after arthroscopic repair of the cuff"


def test_references_heading_detected_only_as_own_line():
    assert REFERENCES_RE.search("Results.\nReferences\n1. Smith")
    assert not REFERENCES_RE.search("as shown in the references below")


def test_chunks_respect_size_and_page_labels():
    sentence = "Passive forward flexion is progressed to 140 degrees by week 12. "
    table = "Week ROM Flexion Abduction " * 100  # period-less table text
    chunks = chunk_pdf("s", "T", [sentence * 40, table, "Table 3."])
    assert all(MIN_CHARS <= len(c.text) <= MAX_CHARS for c in chunks)
    assert {c.section for c in chunks} == {"p. 1", "p. 2"}  # "Table 3." page dropped
    assert [c.chunk_index for c in chunks] == list(range(len(chunks)))


def test_chunks_overlap_within_a_page():
    sents = [f"Sentence {i} about passive flexion progression in phase two." for i in range(60)]
    chunks = chunk_pdf("s", "T", [" ".join(sents)])
    assert len(chunks) > 1
    for a, b in pairwise(chunks):
        shared = max(i for i in range(len(b.text) + 1) if a.text.endswith(b.text[:i]))
        assert 50 <= shared <= OVERLAP_CHARS  # b starts with a's tail
        assert len(b.text) <= MAX_CHARS


def test_strip_repeated_lines_removes_running_headers_only():
    bodies = ["Sling for four weeks.", "Passive flexion only.", "Begin isometrics.",
              "Add scapular work.", "Progress to bands."]
    pages = [f"J Sports Med 2015 | Page {n}\n{b}\nFrankNorbergMD.com" for n, b in enumerate(bodies)]
    out = strip_repeated_lines(pages)
    assert out == bodies


def test_markdown_chunks_follow_heading_path():
    md = "# Results\n\nIntro text about results that is long enough to keep as a chunk here.\n\n" \
         "## Age\n\nOlder patients had higher retear rates in pooled analysis of thirty-one studies.\n\n" \
         "# Discussion\n\nDiscussion text that is also long enough to be kept as its own chunk."
    assert markdown_sections(md)[1][0] == "Results > Age"
    chunks = chunk_markdown("s", "T", md)
    assert [c.section for c in chunks] == ["Results", "Results > Age", "Discussion"]


def test_protocol_pdfs_get_smaller_chunks():
    page = "Do not lift objects heavier than a coffee cup. " * 60
    small = chunk_pdf("s", "T", [page], max_chars=PROTOCOL_MAX_CHARS)
    assert small and all(len(c.text) <= PROTOCOL_MAX_CHARS for c in small)
    assert len(small) > len(chunk_pdf("s", "T", [page]))
