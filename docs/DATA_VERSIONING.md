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
`scripts/data_version.py`, which DVC hashes as a dependency of the stage, and
for the code and Git-tracked outputs of the pose-model evaluation stages
(`services/cv-pipeline/`, `docs/cv/eval_uco.md`, `metrics/`): with CRLF copies
DVC would report those stages as changed and re-extract every landmark file. A
Windows clone made before those rules can still hold CRLF copies, so
`make data-check` fails and `dvc status` reports stages as changed with no
edits. Refresh them once from Git Bash (it does nothing if any of these paths
has uncommitted changes):

```bash
git diff --quiet HEAD -- data scripts/data_version.py services/cv-pipeline docs/cv/eval_uco.md metrics && git ls-files -z -- data scripts/data_version.py services/cv-pipeline docs/cv/eval_uco.md metrics | xargs -0 rm -- && git checkout -- data scripts/data_version.py services/cv-pipeline docs/cv/eval_uco.md metrics
```

Deleting and checking out is needed: `git checkout-index -f` rewrites the files
but keeps CRLF. macOS and Linux clones are already LF and need nothing.

Git checkout restores the corpus at an earlier revision. Literature sync then
rebuilds the derived chunks as needed; it is not a historical archive by itself.

## Large research datasets

Datasets too large for Git live in a private Google Cloud Storage bucket and are
tracked with DVC. Git holds only a small pointer file per dataset (path, file
count, size and an md5 of the folder listing); the bytes live in the bucket.

| Pointer | Contents | Size |
|---|---|---|
| `data/raw/uco-phyrehab.dvc` | UCO Physical Rehabilitation, shoulder subset (below) | 2.96 GB, 1,123 files |
| `data/raw/ucophyrehab2_data.jsonl.dvc` | UCOPhyRehab++ repetition start/end frames and physiotherapist scores for the same clips (CC BY 4.0, Zenodo 10.5281/zenodo.17935737), imported from Zenodo | 149 KB |
| `data/raw/rehab24-6.dvc` | REHAB24-6 (below): videos, 2-D and 3-D skeleton joints and repetition labels of all six exercises (CC BY-NC 4.0, Zenodo 10.5281/zenodo.13305826) | 4.2 GB, 522 files |
| `models/pose_landmarker_{lite,full,heavy}.task.dvc` | MediaPipe Pose Landmarker release 1, float16 (Apache-2.0): the files the CV Dockerfile downloads, imported from Google's model bucket | 5.8 / 9.4 / 30.7 MB |
| `models/yolo26{n,s,m}-pose.pt.dvc` | YOLO26-pose (AGPL-3.0), scored for comparison only, imported from Ultralytics' GitHub release v8.4.0 | 7.9 / 24.2 / 49.0 MB |
| `models/movenet_{lightning,thunder}.tflite.dvc` | MoveNet single-pose v4, float16 (Apache-2.0), scored for comparison only, imported from TensorFlow Hub | 4.8 / 12.6 MB |

Every row after the first is a `dvc import-url` pointer: each records its source URL
and the file's md5, and the sha256 values pinned in
`services/cv-pipeline/eval/pose_models.py` are checked again by
`services/cv-pipeline/eval/uco_poses.py`. `make data-pull` restores them from the
bucket once someone has run `make data-push`; until then,
`uvx --from "dvc[gs]==3.63.0" --with pathspec==0.12.1 dvc update <pointer>`
downloads them from the source (a changed upstream file then shows up as a diff
in the pointer). The pose-model evaluation that uses them is described in
`docs/cv/README.md`.

Remote: `gs://arctrac-team-dvc/dvc` (the team's project `arctrac-team`, region
`us-central1`, Standard class, public access prevention enforced, 7-day soft
delete; copied object for object from the first remote,
`gs://ac215-cguo-arctrac-dvc/dvc`). The remote URL is committed in `.dvc/config`
so every clone shares it. Credentials are never committed: DVC uses each
person's own Google login.

### Getting the data

1. Ask Cora to grant your Google account access to the bucket
   (`roles/storage.objectViewer` to pull, `roles/storage.objectAdmin` to push), or
   a project role in `arctrac-team` that includes it.
2. Once per machine: `gcloud auth application-default login` (a browser opens;
   pick the account that was granted; in WSL add `--no-launch-browser`).
3. `make data-pull` downloads the datasets and model files the current commit
   points to (the `.dvc` pointers under `data/raw/` and `models/`). For one
   dataset only: `uvx --from "dvc[gs]==3.63.0" --with pathspec==0.12.1 dvc pull data/raw/uco-phyrehab.dvc`.
   Pipeline outputs (landmarks, evaluation tables) come from `make eval-cv`.

After switching branches or commits, `make data-pull` again fetches the data
that revision points to. `make data-status` lists "not in cache" entries until
you pull; that is expected. It also lists the `uco-poses` and `uco-eval` stages
as changed until a full `make eval-cv` run and its `dvc.lock` are committed.

### UCO Physical Rehabilitation (shoulder subset)

Source: Aguilar-Ortega et al., "UCO Physical Rehabilitation: New Dataset and
Study of Human Pose Estimation Methods on Physical Rehabilitation Exercises",
*Sensors* 23(21):8862, 2023, doi:10.3390/s23218862;
<https://github.com/AVAuco/ucophyrehab>. The data is distributed on request by
the authors (inforeha@uco.es). Our request (2026-10-13, for non-commercial
academic research by the four team members) was approved on 2026-10-14 on three
conditions: the data may only be used for research purposes, may not be
distributed, and any published research must cite the paper. No licence is
published. So the copy stays in the team's private bucket, only the team can
read it, and it is processed only inside the team's own GCP project: on our
machines and, for fine-tuning (`eval/uco_finetune.py`), in Vertex AI jobs whose
frames live on the job's temporary disk. No frame or image of it goes to logs,
W&B or the public-facing VM, and models trained on it stay private. The
download credentials from the authors' email must never be committed.

Subset kept: exercises 09/13 (shoulder flexion, seated, left/right) and 11/15
(external rotation with elastic band, elbows at the side, left/right), all 27
healthy subjects, all 5 RGB cameras. That is 540 videos (1280x720, 25 fps,
H.264) and 583 annotation files. The official layout is unchanged:

```
data/raw/uco-phyrehab/clips_mp4/<subject 0-26>/<exercise 09|11|13|15>/
    cam0.mp4 ... cam4.mp4   five synchronised viewpoints. Cams 0-2 share one horizontal
                            angle at 15 / 180 / 100 cm and face the exercised arm, so
                            they are near-profile views of flexion; cams 3 and 4 are
                            front- and rear-oblique (which is which depends on the arm)
    camN_p2d.txt            per frame: x y pixels of shoulder, elbow, wrist
    p3d.txt                 per frame: x y z (OptiTrack, metres, +y down) of the same
                            joints; a line "0" means no 3-D value for that frame. The
                            frame is mirrored (left-handed), so flip one axis before a
                            cross product or a signed angle such as external rotation
```

Points an evaluation must handle (checked on the local copy):

- Every annotation file has exactly 5 fewer lines than its video has frames
  (485 of 485 here), and overlays show line `i` belongs to video frame `i + 5`.
  The first 5 frames have no ground truth.
- Only the exercised arm's shoulder, elbow and wrist are annotated, although
  volunteers raise both arms in 09/13. There is no hip, so ArcTrac's trunk-based
  elevation angle needs another reference (e.g. the vertical) when compared with
  ground truth. The cameras are not level (cam0 looks up ~18°, cam1 down ~10°),
  so image "down" and MediaPipe's camera-aligned world "down" differ from gravity
  by that pitch.
- Some annotation files are missing: 53/54 flexion clips and 45/54 external
  rotation clips have 3-D ground truth; 485 of the 540 per-camera 2-D files exist.
- The upstream `dataset_2d.json` / `dataset_3d.json` are partial exports (40 of
  432 clips) of the same values as the text files, so they are not included.

### REHAB24-6 (arm abduction)

Source: Černek, Sedmidubský, Budíková, "REHAB24-6: Physical Therapy Dataset for
Analyzing Pose Estimation Methods", SISAP 2024; Zenodo
<https://zenodo.org/records/13305826>, licence CC BY-NC 4.0 (academic,
non-commercial research; cite the paper). Open download, no request needed; the
copy in the bucket saves everyone the 4 GB and keeps the exact bytes the
reports were made from. The videos show identifiable people: keep them in the
bucket, never in Git or W&B.

Kept: everything except the marker-level archives (`videos.zip`, `3d_joints.zip`,
`2d_joints.zip`, `Segmentation.csv`, `joints_names.txt`, unzipped in place):
10 volunteers, 6 exercises, 65 recordings. ArcTrac uses exercise 1, arm
abduction (right arm; 9 volunteers, 13 recordings), the others are not shoulder
exercises. The official layout is unchanged:

```
data/raw/rehab24-6/
    Segmentation.csv            one row per repetition (semicolon-separated): video_id,
                                exercise_id, person_id, first/last video frame, correctness
                                (1/0), the person's orientation towards Camera17, lighting,
                                other people in frame, mocap errors (Segmentation.txt on Zenodo)
    joints_names.txt            the 26 skeleton joints by index (BVH names: RightArm is the
                                shoulder joint, RightForeArm the elbow, RightUpLeg the hip)
    Ex<1-6>/<video_id>-Camera17-30fps.mp4              landscape 1920x1080, H.264, 30 fps
    Ex<1-6>/<video_id>-Camera18-30fps-transposed.mp4   the orthogonal camera, stored portrait
                                                       1080x1920
    Ex<1-6>/<video_id>-30fps.npy                        3-D joints (frames, 26, 4): x y z metres,
                                                       +y up, plus a constant 1
    Ex<1-6>/<video_id>-c17-30fps.npy, -c18-30fps.npy    2-D joints (frames, 26, 2), pixels in
                                                       that camera's stored frame
    Ex<1-6>/<video_id>-*120fps.npy                      the same at 120 fps (not used)
```

Points an evaluation must handle (checked on the local copy):

- Row i of the arrays is video frame i: no lag. Every abduction video has as
  many frames as its arrays, or one fewer.
- The 2-D joints are projections of the skeleton and exist on every frame, visible
  or not, so a joint behind the body still counts against a pose model.
- Camera18 is orthogonal to Camera17: when the person faces Camera17 (`front`),
  Camera18 sees them side-on; `half-profile` is oblique for both; `profile`
  towards Camera17 means Camera18 is the front view.
- Correct and incorrect repetitions are mixed in one untrimmed video, and the
  volunteers often hold the arm up before the first repetition; the labels are
  per repetition, so scoring cuts at the labelled frame ranges.
- Mocap errors are flagged per repetition (`mocap_erroneous`; none in exercise 1).

### Adding a dataset

Put it under `data/raw/<dataset>` (derived exports under
`data/processed/<dataset>`), then:

```bash
make data-add DATA=data/raw/<dataset>   # writes data/raw/<dataset>.dvc
make data-push                          # upload first...
git add data/raw/<dataset>.dvc          # ...then commit the pointer
```

Push the data before pushing the commit, so nobody pulls a pointer whose data is
missing. A derived table should come from a `dvc.yaml` stage, not `data-add`.

Two details of the setup matter:

- The Makefile runs DVC with the Google Cloud plugin (`dvc[gs]`). Plain `dvc`
  only supports http(s) and cannot reach a `gs://` remote.
- `.gitignore` uses `data/raw/?*`, not `data/raw/*`. With `*`, DVC treats
  `data/raw/` itself as ignored, never sees the `.dvc` pointers in it, and
  `make data-push` silently uploads nothing.

Not in the bucket yet: UI-PRMD (on Cora's laptop, `data/raw/ui-prmd`) and the
seven team recordings cited by `docs/m2/e2e_run_2026-10-16.md`.

Patient uploads in the Docker `videos` volume are runtime records, separate from
the shared research datasets. This workflow does not upload them to a DVC remote.

## Train/test splits for fine-tuning

Fine-tuning uses one fixed split per dataset, by subject, kept in the bucket so that
every training run, on a laptop or on Vertex AI, reads the same people. A
volunteer's videos never sit on both sides. Each split is a DVC stage (settings in
`params.yaml`) that writes:

| Dataset | Stage, script | Git | Bucket (DVC) |
|---|---|---|---|
| UCO shoulder flexion (09/13): 6 test subjects, 21 training subjects in 3 folds | `uco-flexion-split`, `services/cv-pipeline/eval/uco_split.py` | `data/splits/uco_flexion.json`, `docs/cv/uco_split.md` | `data/processed/uco-flexion/train/`, `.../test/`: the raw layout for that part's subjects, their UCOPhyRehab++ labels, `split.json` |
| REHAB24-6 arm abduction (exercise 1): 2 test subjects, 7 training subjects in 3 folds | `rehab24-abduction-split`, `services/cv-pipeline/eval/rehab24_split.py` | `data/splits/rehab24_abduction.json`, `docs/cv/rehab24_split.md` | `data/processed/rehab24-abduction/train/`, `.../test/`: the raw layout for that part's recordings, `Segmentation.csv` cut to them, `joints_names.txt`, `split.json` |

The JSON lists the test subjects, the training subjects and their
cross-validation folds, and per-subject counts; the markdown is the same as a
table, with how to use it. The folders are byte copies of `data/raw`, and DVC
stores files by content, so they add only folder listings and a few small files
to the bucket. To get them, for example:

```bash
uvx --from "dvc[gs]==3.63.0" --with pathspec==0.12.1 dvc pull data/processed/uco-flexion/train
uvx --from "dvc[gs]==3.63.0" --with pathspec==0.12.1 dvc pull data/processed/rehab24-abduction/test
```

Rebuilding a split needs the whole raw dataset (both scripts refuse a partial
pull) and gives the same subjects for the same settings. Do not change the
settings once a test result has been reported: a new split is a new test set.
REHAB24-6 is CC BY-NC 4.0, so a model trained on it stays non-commercial.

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
