"""Fetch open-access papers from Europe PMC and save them as markdown sources.

    uv run python -m app.fetch_pmc ../../data/literature/pmc_sources.csv ../../data/literature/pmc

Each row of the CSV names a PMC id plus the tags ingest needs (source_id,
evidence_level, intervention_type, protocol_phase). For each paper we download
the JATS full text from Europe PMC, keep the abstract and body sections, drop
references, acknowledgements, funding, declarations and supplementary material,
and write `<source_id>.md` with the header block ingest.py reads. Title, year,
journal and license come from the XML itself.

Papers without a Creative Commons license are skipped: only openly licensed
text goes into the repo. Run this on a machine with internet access; ingest
then reads the markdown like any other source."""

import csv
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

API = "https://www.ebi.ac.uk/europepmc/webservices/rest/{pmcid}/fullTextXML"
XLINK = "{http://www.w3.org/1999/xlink}href"
# Section titles that carry no clinical content: back matter, and review/statistics
# methodology that would crowd patient-facing retrieval ("we searched PubMed...").
SKIP_SECTIONS = re.compile(
    r"acknowledg|funding|declaration|competing|conflict|disclosure|author.?s?.? contribution|"
    r"abbreviation|availability|ethic|consent|supplementary|footnote|contributor|references|"
    r"search (strategy|method)|literature search|data (extraction|collection|analysis|synthesis)|"
    r"risk.of.bias|quality (assessment|appraisal)|statistic|selection (process|criteria)|"
    r"study selection|eligibility|sample size|registration",
    re.I,
)


def text_of(el: ET.Element | None) -> str:
    """Element text with citation markers (<xref ref-type="bibr">) removed."""
    if el is None:
        return ""
    parts: list[str] = []

    def walk(node: ET.Element) -> None:
        if node.tag == "xref" and node.get("ref-type") == "bibr":
            if node.tail:
                parts.append(node.tail)
            return
        if node.text:
            parts.append(node.text)
        for child in node:
            walk(child)
        if node is not el and node.tail:
            parts.append(node.tail)

    walk(el)
    t = re.sub(r"\s+", " ", "".join(parts))
    t = re.sub(r"\s*[\[(]\s*[,;–\-\s]*[\])]", "", t)  # empty brackets left by removed citations
    t = re.sub(r"\s+([.,;:])", r"\1", t)
    t = re.sub(r",(\s*,)+", ",", t)  # "a,, b" left by a run of removed superscript citations
    t = re.sub(r"([.;:]),+", r"\1", t)  # "pooled.,, The" -> "pooled. The"
    return t.strip()


def table_lines(wrap: ET.Element) -> list[str]:
    lines = []
    caption = text_of(wrap.find("caption"))
    label = text_of(wrap.find("label"))
    if label or caption:
        lines.append(f"{label} {caption}".strip())
    for row in wrap.iter("tr"):
        cells = [text_of(c) for c in row if c.tag in ("td", "th")]
        if any(cells):
            lines.append(" | ".join(cells))
    return lines


def blocks(el: ET.Element, depth: int) -> list[str]:
    """Markdown blocks for a section-like element, recursing into sub-sections."""
    out: list[str] = []
    for child in el:
        tag = child.tag
        if tag == "sec":
            title = text_of(child.find("title"))
            if child.get("sec-type", "").startswith("supplementary") or SKIP_SECTIONS.search(title):
                continue
            if title:
                out.append("#" * min(depth, 3) + " " + title)
            out.extend(blocks(child, depth + 1))
        elif tag == "p":
            # Tables/figures nested in a paragraph are handled as their own blocks.
            nested = [c for c in child if c.tag in ("table-wrap", "fig")]
            for c in nested:
                child.remove(c)
            if t := text_of(child):
                out.append(t)
            for c in nested:
                out.extend(blocks_for(c))
        elif tag in ("table-wrap", "fig"):
            out.extend(blocks_for(child))
        elif tag == "list":
            items = [text_of(li) for li in child.iter("list-item")]
            out.append("\n".join(f"- {i}" for i in items if i))
        elif tag in ("boxed-text", "disp-quote"):
            out.extend(blocks(child, depth))
    return out


def blocks_for(el: ET.Element) -> list[str]:
    if el.tag == "table-wrap":
        lines = table_lines(el)
        return ["\n".join(lines)] if lines else []
    caption = f"{text_of(el.find('label'))} {text_of(el.find('caption'))}".strip()
    return [caption] if caption else []


def license_of(root: ET.Element) -> str | None:
    """'cc-by-4.0' style id from the article's license, or None if not CC."""
    lic = root.find(".//article-meta/permissions/license")
    if lic is None:
        return None
    blob = (lic.get(XLINK) or "") + " " + text_of(lic) + " " + (lic.get("license-type") or "")
    for el in lic.iter():  # newer JATS put the URL in <ali:license_ref>
        if el.tag.endswith("license_ref") and el.text:
            blob += " " + el.text
    m = re.search(r"creativecommons\.org/licenses/([a-z-]+)/(\d\.\d)", blob, re.I)
    if m:
        return f"cc-{m.group(1).lower()}-{m.group(2)}"
    m = re.search(r"\bCC[ -]BY(?:[ -](NC|ND|SA))*(?:[ -](NC|ND|SA))?\b", blob)
    if m or re.search(r"creative commons attribution", blob, re.I):
        return "cc-" + (m.group(0) if m else "by").lower().replace(" ", "-")
    if re.search(r"\bopen.?access\b", blob, re.I) and "creativecommons" in blob.lower():
        return "cc"
    return None


def to_markdown(root: ET.Element, row: dict) -> tuple[str, str | None]:
    meta = root.find(".//article-meta")
    title = text_of(meta.find("title-group/article-title"))
    journal = text_of(root.find(".//journal-meta/journal-id[@journal-id-type='nlm-ta']")) or text_of(
        root.find(".//journal-meta/journal-title-group/journal-title")
    )
    year = next((y.text for y in meta.iter("year") if y.text and y.text.isdigit()), "")
    lic = license_of(root)
    header = {
        "source_id": row["source_id"],
        "title": f"{title} ({journal})" if journal else title,
        "protocol_phase": row["protocol_phase"],
        "intervention_type": row["intervention_type"],
        "evidence_level": row["evidence_level"],
        "year": year,
        "license": lic or "unknown",
        "url": f"https://europepmc.org/article/PMC/{row['pmcid']}",
    }
    body: list[str] = []
    abstract = meta.find("abstract")
    if abstract is not None:
        body.append("# Abstract")
        body.extend(blocks(abstract, 2))
    main = root.find("body")
    if main is not None:
        body.extend(blocks(main, 1))
    head = "\n".join(f"{k}: {v.replace(chr(10), ' ')}" for k, v in header.items())
    return head + "\n\n" + "\n\n".join(b for b in body if b.strip()) + "\n", lic


def fetch(pmcid: str) -> ET.Element:
    req = urllib.request.Request(API.format(pmcid=pmcid), headers={"User-Agent": "ArcTrac/0.2"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return ET.fromstring(resp.read())


def main(catalog: Path, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    with catalog.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    for row in rows:
        try:
            root = fetch(row["pmcid"])
        except Exception as exc:  # one bad id should not stop the batch
            print(f"FAIL  {row['pmcid']} {row['source_id']}: {exc}")
            continue
        md, lic = to_markdown(root, row)
        if lic is None:
            print(f"SKIP  {row['pmcid']} {row['source_id']}: no Creative Commons license")
            continue
        path = out_dir / f"{row['source_id']}.md"
        path.write_text(md, encoding="utf-8")
        print(f"OK    {row['pmcid']} {row['source_id']}: {lic}, {len(md):,} chars")
        time.sleep(0.5)  # be polite to the API


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
