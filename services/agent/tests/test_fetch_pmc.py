"""JATS -> markdown conversion (no network)."""

import xml.etree.ElementTree as ET

from app.fetch_pmc import license_of, to_markdown

JATS = """<article xmlns:xlink="http://www.w3.org/1999/xlink"><front>
<journal-meta><journal-id journal-id-type="nlm-ta">BMC Musculoskelet Disord</journal-id></journal-meta>
<article-meta><title-group><article-title>Retear rates after repair</article-title></title-group>
<pub-date><year>2021</year></pub-date>
<permissions><license xlink:href="http://creativecommons.org/licenses/by/4.0/"><license-p>Open.</license-p></license></permissions>
<abstract><sec><title>Results</title><p>Retear was 15% at 3 months <xref ref-type="bibr">[12]</xref>. Pooled <xref ref-type="bibr">1</xref>,<xref ref-type="bibr">2</xref>, then rose.</p></sec></abstract>
</article-meta></front>
<body>
<sec><title>Results</title><p>Age raised retear risk (OR 1.8) <xref ref-type="bibr">4</xref>.</p>
<table-wrap><label>Table 1</label><caption><p>Risk factors</p></caption>
<table><tr><th>Factor</th><th>OR</th></tr><tr><td>Age</td><td>1.8</td></tr></table></table-wrap></sec>
<sec><title>Search strategy</title><p>We searched PubMed.</p></sec>
<sec><title>Competing interests</title><p>None.</p></sec>
</body></article>"""

ROW = {"pmcid": "PMC1", "source_id": "longo2021", "evidence_level": "meta_analysis",
       "intervention_type": "complications", "protocol_phase": "all"}


def test_to_markdown_keeps_content_and_drops_noise():
    md, lic = to_markdown(ET.fromstring(JATS), ROW)
    assert lic == "cc-by-4.0"
    assert "title: Retear rates after repair (BMC Musculoskelet Disord)" in md
    assert "year: 2021" in md and "protocol_phase: all" in md
    assert "Retear was 15% at 3 months." in md and "[12]" not in md
    assert "Pooled, then rose." in md and ",," not in md
    assert "Age raised retear risk (OR 1.8)." in md
    assert "Table 1 Risk factors" in md and "Age | 1.8" in md
    assert "PubMed" not in md and "None." not in md


def test_license_requires_creative_commons():
    no_cc = ET.fromstring("<article><front><article-meta><permissions><license>"
                          "<license-p>All rights reserved.</license-p></license></permissions>"
                          "</article-meta></front></article>")
    assert license_of(no_cc) is None
