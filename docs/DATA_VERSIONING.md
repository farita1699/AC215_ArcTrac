# Data versioning

ArcTrac uses Git for the small literature/evaluation corpus, DVC for large
research datasets, and stored input/evidence snapshots for patient analyses.
Version metadata is useful only when committed alongside the corresponding code.

## Literature and evaluation data

`data/version_manifest.json` inventories every non-hidden file under
`data/literature/` and `data/eval/`: relative path, byte size, SHA-256, and one
aggregate `data_version`. There is no timestamp, so the same files produce the
same version. Added, modified, and deleted files all change it.

After changing sources, metadata CSVs, or labelled questions:

```bash
make data-version
make data-check
make data-status
```

`data-version` runs the `version-corpus` stage in `dvc.yaml`, updating both the
manifest and `dvc.lock`. Commit the changed source files, manifest, and lock
together. `data-check` needs only Python; it exits nonzero if the inventory is
stale. DVC is pinned in the Makefile, including its compatible `pathspec` version.
The manifest uses `cache: false`: these existing sources stay available in a
normal Git checkout, with no DVC download required.

The manifest and `dvc.lock` hash raw bytes, so they must match on Windows,
macOS and Linux. Files are listed in case-sensitive POSIX path order on every
OS, and `.gitattributes` checks out text files under `data/` with LF line
endings, even with `core.autocrlf=true`. The same goes for
`scripts/data_version.py`, which DVC hashes as a dependency of the stage. A
Windows clone made before those rules can still hold CRLF copies, so
`make data-check` fails and `dvc status` reports the stage as changed with no
edits. Refresh them once from Git Bash (it does nothing if either path has
uncommitted changes):

```bash
git diff --quiet HEAD -- data scripts/data_version.py && git ls-files -z -- data scripts/data_version.py | xargs -0 rm -- && git checkout -- data scripts/data_version.py
```

Deleting and checking out is needed: `git checkout-index -f` rewrites the files
but keeps CRLF. macOS and Linux clones are already LF and need nothing.

Git checkout restores the corpus at an earlier revision. Literature sync then
rebuilds the derived chunks as needed; it is not a historical archive by itself.

## Large research datasets

Place acquired UI-PRMD/KIMORE data or consented research recordings under
`data/raw/<dataset>`, and derived angle/pose exports under
`data/processed/<dataset>`. Then:

```bash
make data-add DATA=data/raw/uiprmd
make data-add DATA=data/processed/uiprmd
```

Commit the generated `.dvc` pointer files and any updated ignore rules. They
identify the content stored in the local DVC cache. No dataset is fabricated or
downloaded by setup, and no remote storage is configured by default.

For team sharing, configure an existing storage destination once (use the same
DVC wrapper shown by `make -n data-status`):

```bash
uvx --from dvc==3.63.0 --with pathspec==0.12.1 dvc remote add --local -d team /path/to/shared/dvc-storage
make data-push
```

The destination must be available to the team. After switching Git revisions,
`make data-pull` downloads the datasets referenced by that revision's pointers.
For cloud storage, install the appropriate DVC storage extra and configure
credentials locally. See [DVC add](https://dvc.org/doc/command-reference/add) and
[remote setup](https://dvc.org/doc/command-reference/remote/add).

Patient uploads in the Docker `videos` volume are runtime records, separate from
the shared research datasets. This workflow does not upload them to a DVC remote.

## Per-session provenance

New analyses save `session_metrics.raw.provenance` without changing the SQL schema:

- Input video's SHA-256 and byte size; CV version is in `raw.cv_model_version`.
- Scoring version and quality threshold, including on recordings needing a retake.
- Recording timestamp and its source (video metadata or upload fallback), plus
  the recency window, including for recordings needing a retake.
- Exact agent request and its SHA-256: patient/plan snapshot, prior completed
  recordings, timing/day counts, and health check-ins at or before the video's
  recording time (upload time when metadata is unavailable). Upload order does
  not make a later recording part of a historical video's baseline.
- Agent version in `raw.agent_model_version`; prompt hash, escalation policy
  version, embedder identity, actual retrieved chunk text and evidence hash in
  `provenance.agent`. Additional retrieval rounds are included.
- For LLM symptom escalations, the category and exact latest-check-in quote.

These snapshots preserve what an analysis used when a prescription, check-in or
literature source is changed later. They support audit and replay of the inputs;
they do not guarantee byte-identical output from a remotely hosted LLM. Old
sessions remain readable; missing provenance is not backfilled with guessed data.
The deterministic video hash identifies a recording but does not replace backups
of the database and video volume.
