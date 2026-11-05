"""Deterministic SHA-256 inventory for the Git-managed RAG/evaluation corpus.

Run after editing sources; --check fails on added, changed, or deleted files.
Large research datasets are tracked separately with `dvc add`, not scanned here.
"""

import argparse
import hashlib
import json
from pathlib import Path


def manifest(root: Path) -> dict:
    files = []
    for directory in ("data/literature", "data/eval"):
        base = root / directory
        if not base.is_dir():
            raise FileNotFoundError(f"Missing corpus directory: {directory}")
        # Sort by POSIX path parts, as PosixPath does: WindowsPath sorts
        # case-insensitively, which would change data_version on Windows.
        for path in sorted(base.rglob("*"),
                           key=lambda p: p.relative_to(root).as_posix().split("/")):
            relative = path.relative_to(root)
            if path.is_symlink():
                raise ValueError(f"Corpus symlinks are not supported: {relative}")
            if not path.is_file() or any(p.startswith(".") for p in relative.parts):
                continue
            digest = hashlib.sha256()
            size = 0
            with path.open("rb") as stream:
                while block := stream.read(1024 * 1024):
                    size += len(block)
                    digest.update(block)
            files.append({"path": relative.as_posix(), "size_bytes": size,
                          "sha256": digest.hexdigest()})
    encoded = json.dumps(files, sort_keys=True, separators=(",", ":")).encode()
    return {"schema_version": 1, "data_version": hashlib.sha256(encoded).hexdigest(),
            "files": files}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    dest = root / "data/version_manifest.json"
    expected = json.dumps(manifest(root), indent=2, ensure_ascii=False) + "\n"
    if args.check:
        if not dest.exists() or dest.read_text(encoding="utf-8") != expected:
            print("Data version is out of date. Run make data-version and commit the manifest.")
            return 1
        print("Data version verified.")
    else:
        # LF on every OS, so DVC hashes the same manifest bytes everywhere.
        dest.write_text(expected, encoding="utf-8", newline="\n")
        print(f"Wrote {dest.relative_to(root)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
