import runpy
from pathlib import Path

import pytest

manifest = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/data_version.py"))["manifest"]


def test_corpus_version_detects_edits_additions_and_deletions(tmp_path):
    literature = tmp_path / "data/literature"
    literature.mkdir(parents=True)
    (tmp_path / "data/eval").mkdir()
    source = literature / "paper.md"
    source.write_text("original")
    original = manifest(tmp_path)
    assert manifest(tmp_path) == original
    source.write_text("revised")
    assert manifest(tmp_path)["data_version"] != original["data_version"]
    source.write_text("original")
    added = literature / "new.csv"
    added.write_text("id,title\n1,Paper\n")
    assert manifest(tmp_path)["data_version"] != original["data_version"]
    added.unlink()
    assert manifest(tmp_path) == original
    source.unlink()
    assert manifest(tmp_path)["data_version"] != original["data_version"]


def test_file_order_is_case_sensitive_on_every_os(tmp_path):
    # Windows paths sort case-insensitively; the manifest must use the
    # Linux/macOS order or data_version differs between teammates' machines.
    literature = tmp_path / "data/literature"
    (literature / "a").mkdir(parents=True)
    (tmp_path / "data/eval").mkdir()
    for name in ("a.md", "B.md", "a/b.md"):
        (literature / name).write_text(name)
    paths = [entry["path"] for entry in manifest(tmp_path)["files"]]
    assert paths == ["data/literature/B.md", "data/literature/a/b.md",
                     "data/literature/a.md"]


def test_missing_corpus_is_not_silently_versioned(tmp_path):
    with pytest.raises(FileNotFoundError):
        manifest(tmp_path)
