"""The fine-tuned model in the UCO evaluation (eval/pose_models.py, uco_poses.py,
uco_speed.py, uco_eval.py, uco_report.py): it is scored only on the subjects it never
saw, beside its base, in its own report section, and changes nothing the pretrained
models report. Synthetic data only: no video, no model, no dataset."""

import json
import sys
import types
from pathlib import Path

import pytest

from app.angles import LANDMARKS
from eval import pose_models, uco, uco_eval, uco_poses, uco_report, uco_speed
from tests.test_uco_eval import adapter_shaped, fake_versions, synthetic_clip

FT = {"base": "yolo26n", "train_subjects": [0], "val_subjects": [1]}
SUBJECTS, CAMERAS, UNSEEN = ("0", "1", "2", "3"), (0, 3), ["2", "3"]
TUNED = "yolo26n_uco"


def record(**changes) -> dict:
    """metrics/uco_finetune.json as eval/uco_finetune.py writes it (the fields read here)."""
    return {"base": "yolo26n", "base_sha256": pose_models.get("yolo26n").sha256,
            "weights": "models/finetuned/yolo26n-pose-uco.pt", "weights_sha256": "f" * 64,
            "settings": {"base": "yolo26n", "train_subjects": ["0"], "val_subjects": ["1"],
                         "epochs": 3, "far_arm_side_on": "hidden", "pseudo_conf": 0.5},
            "unseen_subjects": UNSEEN, "device": "0",
            "epochs": [{"epoch": 1.0}, {"epoch": 2.0}, {"epoch": 3.0}],
            "versions": {"machine": "Linux x86_64"}, "git": "abc1234",
            "wandb_run": "https://wandb.ai/team/proj/runs/r1"} | changes


def write_json(path: Path, data: dict) -> Path:
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


# ---- registry ---------------------------------------------------------------------


def test_finetuned_entries_are_static_unpinned_yolo_models():
    spec = pose_models.get(TUNED)
    assert spec.finetuned and spec.base == "yolo26n" and spec.family == "yolo"
    assert spec.file == "finetuned/yolo26n-pose-uco.pt" and spec.url == ""
    assert spec.sha256 is None and spec.size is None and spec.sources == ("image",)
    assert not pose_models.get("yolo26n").finetuned
    assert sorted(m for m, s in pose_models.MODELS.items() if s.finetuned) == [
        "yolo26m_uco", "yolo26n_uco", "yolo26s_uco"]


def test_selected_stays_pretrained_and_params_name_the_finetuned_model():
    with pytest.raises(ValueError, match="yolo26n_uco: a fine-tuned model"):
        pose_models.selected({"models": ["full"], "yolo": ["yolo26n", TUNED]})
    assert pose_models.selected({"models": ["full"], "yolo": ["yolo26n"], "finetune": FT}) == [
        "full", "yolo26n"]
    assert pose_models.finetuned_name({"finetune": FT | {"base": "yolo26s"}}) == "yolo26s_uco"
    assert pose_models.finetuned_name({"models": ["full"]}) is None
    with pytest.raises(ValueError, match="no fine-tuned entry"):
        pose_models.finetuned_name({"finetune": FT | {"base": "full"}})


def test_expected_stamps_take_a_finetuned_models_sha_from_its_training_record(monkeypatch):
    fake_versions(monkeypatch)
    want = uco_eval.expected_stamps(["yolo26n", TUNED], {TUNED: "f" * 64})
    assert want[TUNED]["model_sha256"] == "f" * 64
    assert want["yolo26n"]["model_sha256"] == pose_models.get("yolo26n").sha256
    assert {k: v for k, v in want[TUNED].items() if k != "model_sha256"} == {
        k: v for k, v in want["yolo26n"].items() if k != "model_sha256"}  # same runtime
    with pytest.raises(ValueError, match="training record"):
        uco_eval.expected_stamps([TUNED])


# ---- the training record ------------------------------------------------------------


def test_finetune_record_reads_the_training_run(tmp_path):
    found = uco_poses.finetune_record(pose_models.get(TUNED), {"finetune": FT},
                                      write_json(tmp_path / "ft.json", record()))
    assert found["sha256"] == "f" * 64 and found["excluded"] == ["0", "1"]
    assert (found["train"], found["val"]) == (["0"], ["1"])
    assert found["record"]["git"] == "abc1234"
    facts = uco_eval.training_facts(found["record"])
    assert facts == {"train_subjects": ["0"], "val_subjects": ["1"], "epochs": 3,
                     "far_arm_side_on": "hidden", "pseudo_conf": 0.5, "device": "0",
                     "vertex_ai": False, "machine": "Linux x86_64", "git": "abc1234",
                     "wandb_run": "https://wandb.ai/team/proj/runs/r1"}
    vertex = uco_eval.training_facts(record(vertex={
        "region": "us-central1", "machine_type": "n1-standard-8",
        "accelerator_type": "NVIDIA_TESLA_T4", "accelerator_count": 1, "job_id": "123"}))
    assert vertex["vertex_ai"] and vertex["machine"] == "n1-standard-8"
    assert (vertex["accelerator"], vertex["region"], vertex["job"]) == (
        "1 x NVIDIA_TESLA_T4", "us-central1", "123")
    assert uco_report.trained_where(vertex) == ("on Google Cloud Vertex AI (us-central1, "
                                                "n1-standard-8, 1 x NVIDIA_TESLA_T4)")
    assert uco_report.trained_where(facts) == "on Linux x86_64 (CUDA GPU 0)"


@pytest.mark.parametrize("changes, message", [
    ({"base": "yolo26s"}, "trained from yolo26s"),
    ({"weights": "/tmp/quick-test.pt"}, "describes the weights /tmp/quick-test.pt"),
    ({"settings": {"train_subjects": ["0", "1"], "val_subjects": ["2"]}},
     r"trained on subjects 0, 1 \(val 2\), not params"),
])
def test_finetune_record_refuses_any_other_training_run(tmp_path, changes, message):
    path = write_json(tmp_path / "ft.json", record(**changes))
    with pytest.raises(SystemExit, match=message):
        uco_poses.finetune_record(pose_models.get(TUNED), {"finetune": FT}, path)


def test_finetune_record_refuses_a_missing_record_or_params(tmp_path):
    with pytest.raises(SystemExit, match="make finetune-yolo"):
        uco_poses.finetune_record(pose_models.get(TUNED), {"finetune": FT},
                                  tmp_path / "missing.json")
    with pytest.raises(SystemExit, match="no uco.finetune"):
        uco_poses.finetune_record(pose_models.get(TUNED), {},
                                  write_json(tmp_path / "ft.json", record()))


# ---- landmarks and speed ----------------------------------------------------------


def test_a_finetuned_model_runs_only_on_the_subjects_it_never_saw():
    seen = ["0", "1", "2"]
    assert uco_poses.subject_selection(None, [0, 1, 2, 3, 4], seen) == ["3", "4"]
    assert uco_poses.subject_selection(None, "all", seen) == [str(s) for s in range(3, 27)]
    assert uco_poses.subject_selection("3,4", "all", seen) == ["3", "4"]
    for flag in ("2,3", "all"):
        with pytest.raises(SystemExit, match="trained or validated"):
            uco_poses.subject_selection(flag, "all", seen)
    with pytest.raises(SystemExit, match="all train or val"):
        uco_poses.subject_selection(None, ["0", "1"], seen)
    # A pretrained model: the flag, else params, as before.
    assert uco_poses.subject_selection(None, "all") == "all"
    assert uco_poses.subject_selection("all", ["1"]) == "all"
    assert uco_poses.subject_selection("0,1", "all") == ["0", "1"]
    assert uco_poses.subject_selection("", [5]) == [5]


def write_params(path: Path, **uco_changes) -> Path:
    prm = {"exercises": ["13"], "subjects": [int(s) for s in SUBJECTS], "cameras": list(CAMERAS),
           "models": ["full"], "yolo": ["yolo26n"], "movenet": [], "workers": 1,
           "target_fps": 15, "lag": 5, "lag_scan": [2, 8], "min_keypoint_frames": 30,
           "bootstrap": 20, "seed": 0, "gate_thresholds": [0.5, 0.3],
           "gate_target_pass": 0.95, "finetune": FT}
    return write_json(path, {"uco": prm | uco_changes, "wandb": {"enabled": False}})  # YAML


def test_uco_poses_keeps_a_finetuned_models_folder_to_its_unseen_subjects(tmp_path,
                                                                           monkeypatch):
    fake_versions(monkeypatch)
    data, models_dir, poses = tmp_path / "clips_mp4", tmp_path / "models", tmp_path / "poses"
    for s in SUBJECTS:
        (data / s / "13").mkdir(parents=True)
        (data / s / "13" / "cam0.mp4").write_bytes(b"")
    weights = models_dir / "finetuned" / "yolo26n-pose-uco.pt"
    weights.parent.mkdir(parents=True)
    weights.write_bytes(b"fine-tuned weights")
    spec = pose_models.get(TUNED)
    want = uco_poses.stamp(spec, weights, 15)
    folder = poses / TUNED
    folder.mkdir(parents=True)
    video = uco.video_pose(synthetic_clip()[0])
    for s in SUBJECTS:  # current files everywhere, as if a training subject had been run
        uco.save_pose(folder / f"13_{s}_cam0.npz", video, 1.0, want | {"workers": "1"})
    ft_json = write_json(tmp_path / "ft.json", record(weights_sha256=uco.sha256(weights)))
    args = ["uco_poses.py", "--model", TUNED, "--params",
            str(write_params(tmp_path / "params.yaml", cameras=[0])), "--data", str(data),
            "--models-dir", str(models_dir), "--out", str(poses), "--finetune-metrics",
            str(ft_json)]
    monkeypatch.setattr(sys, "argv", args)
    assert uco_poses.main() == 0  # every unseen file is current: nothing to extract
    assert sorted(f.name for f in folder.glob("*.npz")) == ["13_2_cam0.npz", "13_3_cam0.npz"]
    manifest = json.loads((folder / "manifest.json").read_text())
    assert manifest["base"] == "yolo26n" and manifest["videos"] == 2
    assert manifest["trained_weights_sha256"] == manifest["model_sha256"] == uco.sha256(weights)
    assert manifest["trained_subjects"] == ["0", "1"] and "uco-finetune" in manifest["model_url"]
    monkeypatch.setattr(sys, "argv", args + ["--subjects", "1,2"])
    with pytest.raises(SystemExit, match=r"subject\(s\) 1 trained or validated"):
        uco_poses.main()
    write_json(ft_json, record())  # another run's weights
    monkeypatch.setattr(sys, "argv", args)
    with pytest.raises(SystemExit, match="its training run recorded"):
        uco_poses.main()


def test_uco_speed_refuses_a_finetuned_model(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["uco_speed.py", "--models", f"full,{TUNED}", "--params",
                                      str(write_params(tmp_path / "params.yaml"))])
    with pytest.raises(SystemExit, match="time yolo26n instead"):
        uco_speed.main()


# ---- the evaluation end to end ----------------------------------------------------


def caches() -> dict[str, dict]:
    """One video's landmarks per model. Both arms rise. MediaPipe ("full") sees both
    elbows; the base YOLO26 puts the marked elbow 25 px off and scores the far elbow
    high; the fine-tuned one hits UCO's points and scores the far elbow low."""
    cache, _, _, _ = synthetic_clip("right", n_reps=3, peak=150.0, other_peak=140.0)
    far = LANDMARKS["left"]["elbow"]
    out = {"full": cache | {"image": cache["image"].copy()}}
    out["full"]["image"][:, far, 2] = 0.99
    for model, score, shift in (("yolo26n", 0.99, 25.0), (TUNED, 0.1, 0.0)):
        image = cache["image"].copy()
        image[:, far, 2] = score
        image[:, LANDMARKS["right"]["elbow"], 0] += shift
        out[model] = adapter_shaped(cache | {"image": image})
    return out


def write_dataset(root: Path, monkeypatch) -> dict[str, Path]:
    """UCO's layout for exercise 13 (right arm), cams 0 (profile) and 3 (rear-oblique):
    empty videos, the synthetic clip's annotation files, ++ labels, and every model's
    landmark cache (the fine-tuned model's for the unseen subjects only)."""
    fake_versions(monkeypatch)
    data, poses = root / "clips_mp4", root / "poses"
    want = uco_eval.expected_stamps(["full", "yolo26n", TUNED], {TUNED: "f" * 64})
    landmarks, labels = caches(), []
    for s in SUBJECTS:
        _, truth, _, _ = synthetic_clip("right", n_reps=3, peak=150.0)
        folder = data / s / "13"
        folder.mkdir(parents=True)
        (folder / "p3d.txt").write_text("".join(
            " ".join(f"{v:.5f}" for v in row.ravel()) + " \r\n" for row in truth.p3d))
        labels.append({"subject_id": s, "exercise_id": "13", "scores": [
            {"init_frame": r.init_frame, "final_frame": r.final_frame, "score": r.score}
            for r in truth.reps]})
        for cam in CAMERAS:
            (folder / f"cam{cam}.mp4").write_bytes(b"")
            (folder / f"cam{cam}_p2d.txt").write_text("".join(
                " ".join(f"{v:.3f}" for v in row.ravel()) + " \r\n" for row in truth.p2d))
            for model, cache in landmarks.items():
                if model == TUNED and s not in UNSEEN:
                    continue
                path = uco.pose_file(poses, model, uco.Clip(data, s, "13", cam))
                path.parent.mkdir(parents=True, exist_ok=True)
                uco.save_pose(path, uco.video_pose(cache), 2.0, want[model] | {
                    "model": model, "target_fps": "15.0", "workers": "1"})
    (root / "labels.jsonl").write_text("".join(json.dumps(x) + "\n" for x in labels))
    return {"data": data, "poses": poses, "labels": root / "labels.jsonl",
            "params": write_params(root / "params.yaml")}


def run_eval(paths: dict[str, Path], out: Path, monkeypatch, *flags: str) -> dict:
    """uco_eval.main on the synthetic dataset; its outputs as text."""
    monkeypatch.setattr(sys, "argv", [
        "uco_eval.py", "--params", str(paths["params"]), "--data", str(paths["data"]),
        "--labels", str(paths["labels"]), "--poses", str(paths["poses"]), "--out", str(out),
        "--metrics", str(out / "metrics.json"), "--speed", str(out / "no_speed.json"),
        "--report", str(out / "report.md"), *flags])
    assert uco_eval.main() == 0
    return {name: (out / name).read_text(encoding="utf-8") for name in (
        "per_clip.csv", "aggregate.csv", "gate_sweep.csv", "finetune_aggregate.csv",
        "metrics.json", "report.md")}


def sections(report: str) -> dict[str, str]:
    """"## " title -> text up to the next one ("" for the part before the first)."""
    parts = report.split("\n## ")
    return {"": parts[0]} | {p.split("\n", 1)[0]: p for p in parts[1:]}


@pytest.fixture(scope="module")
def runs(tmp_path_factory):
    """The evaluation without the fine-tuned model's training record, then with it."""
    root = tmp_path_factory.mktemp("uco")
    with pytest.MonkeyPatch.context() as mp:
        paths = write_dataset(root, mp)
        without = run_eval(paths, root / "without", mp,
                           "--finetune-metrics", str(root / "missing.json"))
        record_path = write_json(root / "uco_finetune.json", record())
        with_ft = run_eval(paths, root / "with", mp, "--finetune-metrics", str(record_path))
    return {"without": without, "with": with_ft, "paths": paths, "root": root,
            "record": record_path}


def test_the_finetuned_model_leaves_every_pretrained_output_as_it_was(runs):
    before, after = runs["without"], runs["with"]
    assert after["aggregate.csv"] == before["aggregate.csv"]
    assert after["gate_sweep.csv"].startswith(before["gate_sweep.csv"])
    assert TUNED not in before["per_clip.csv"] + before["gate_sweep.csv"]
    lines = after["per_clip.csv"].splitlines()
    assert [x for x in lines if not x.startswith(f"{TUNED},")] == \
        before["per_clip.csv"].splitlines()
    head_before, head_after = json.loads(before["metrics.json"]), json.loads(after["metrics.json"])
    assert {k: v for k, v in head_after.items() if k != "finetune"} == head_before
    assert before["finetune_aggregate.csv"] == ",".join(uco_eval.AGG_COLUMNS) + "\n"


def test_the_finetuned_model_is_scored_on_its_unseen_subjects_only(runs):
    rows = [dict(zip(uco_eval.COLUMNS, x.split(","), strict=True))
            for x in runs["with"]["per_clip.csv"].splitlines()[1:]]
    tuned = [r for r in rows if r["model"] == TUNED]
    assert {r["subject"] for r in tuned} == set(UNSEEN) and len(tuned) == 2 * 2 * 2
    order = [r["model"] for r in rows if (r["subject"], r["camera"]) == ("2", "0")]
    assert order == ["full"] * 4 + ["yolo26n"] * 2 + [TUNED] * 2 + ["perfect"]
    gate = [x.split(",") for x in runs["with"]["gate_sweep.csv"].splitlines()[1:]]
    assert {g[2] for g in gate if g[0] == TUNED} == set(UNSEEN)
    agg = [dict(zip(uco_eval.AGG_COLUMNS, x.split(","), strict=True))
           for x in runs["with"]["finetune_aggregate.csv"].splitlines()[1:]]
    # Every model on the test subjects, the fine-tuned one last.
    assert list(dict.fromkeys(a["model"] for a in agg)) == ["full", "yolo26n", TUNED]
    assert {a["subjects"] for a in agg} == {"2"}


def test_the_metrics_hold_the_comparison_under_finetune(runs):
    head = json.loads(runs["with"]["metrics.json"])
    ft = head["finetune"]
    assert (ft["model"], ft["base"], ft["subjects"], ft["subject_ids"]) == (
        TUNED, "yolo26n", 2, UNSEEN)
    assert ft["weights_sha256"] == "f" * 64
    assert ft["trained"]["train_subjects"] == ["0"] and ft["trained"]["epochs"] == 3
    base, tuned = ft["unseen"]["base"], ft["unseen"]["finetuned"]
    assert tuned["pck_0_2"] == 1.0 and base["pck_0_2"] < 1.0
    assert tuned["kp_median_px"]["elbow"] == 0.0 and base["kp_median_px"]["elbow"] == 25.0
    # The base's gate on the unseen side-on videos is the gate check's held-out outcome.
    held = head["yolo26n"]["gate_check"]["held_out"]["test"]["at_0_50"]
    assert {k: base["gate_check"][k] for k in held} == held
    assert (base["gate_check"]["far_pass"], tuned["gate_check"]["far_pass"]) == (2, 0)
    assert tuned["gate_check"]["elbow_score_median"]["far"] == pytest.approx(0.1)
    assert "cpu_model_ms_per_frame" not in tuned and "yolo26n" not in head["gate_check"]
    # The same numbers for every model on the test subjects, base and fine-tuned included.
    assert list(ft["test_set"]) == ["full", "yolo26n", TUNED]
    assert ft["test_set"]["yolo26n"] == base and ft["test_set"][TUNED] == tuned
    assert ft["test_set"]["full"]["gate_check"]["videos"] == 2


def test_the_report_gives_the_finetuned_model_its_own_section_only(runs):
    before, after = sections(runs["without"]["report.md"]), sections(runs["with"]["report.md"])
    title = "Test subjects 2–3: every model and the fine-tuned yolo26n"
    assert list(after) == [*list(before)[:3], title, *list(before)[3:]]
    assert list(before)[1:3] == ["Headline: ArcTrac as deployed (image angles), shoulder flexion",
                                 "Model comparison: MediaPipe and YOLO26-pose"]
    for name, text in before.items():  # every other section: not one character changed
        if name not in ("", "Limits", "Reproduce"):
            assert after[name] == text, name
    assert "| all 2 models |" in after["Stability across models"]
    intro = after[""]
    assert ("Nothing is trained or fine-tuned except the model in *Test subjects 2–3: every "
            "model and the fine-tuned yolo26n*, scored only on subjects it never saw; only *The "
            "gate and each model's confidence* tries visibility thresholds") in intro
    assert "Nothing is trained or fine-tuned; only *The gate" in before[""]
    assert "the fine-tuned yolo26n_uco: subjects 2–3 only, 4 videos" in intro
    assert ("- Fine-tuned model yolo26n_uco: `models/finetuned/yolo26n-pose-uco.pt` sha256 "
            "`ffffffffffff…`, yolo26n (`eb3bb8268828…`) fine-tuned on subjects 0 (checked on 1), "
            "3 epochs on Linux x86_64 (CUDA GPU 0), code git `abc1234`") in intro
    assert "yolo26n_uco" not in intro.split("- Models (sha256")[1].split("\n")[0]
    assert f"*{title}* is one training run" in after["Limits"]
    assert "make finetune-yolo" in after["Reproduce"] and "make finetune-yolo" not in \
        before["Reproduce"]


def test_the_finetuned_section_reads_its_own_aggregate_and_gate(runs):
    text = sections(runs["with"]["report.md"])["Test subjects 2–3: every model and the fine-tuned yolo26n"]
    rows = {line.split(" | ")[0][2:]: line for line in text.splitlines()
            if line.startswith(("| full |", "| yolo26n |", f"| {TUNED} |"))}
    assert list(rows) == ["full", "yolo26n", TUNED]  # every model, the fine-tuned one last
    assert "Every row counts only subjects 2–3" in text and "same landmark files" in text
    assert rows[TUNED].startswith(f"| {TUNED} | 1.00 | 0/0/0 | 0.0 |")
    assert rows["yolo26n"].startswith("| yolo26n | 0.67 | 0/25/0 |")
    assert rows[TUNED].endswith("| 2/2 | 0/2 | 0.99 / 0.10 | 1.00 |")
    assert " | 2/2 | 2/2 | 0.99 / 0.99 | " in rows["yolo26n"]  # the far elbow passes
    assert "trained on subjects 0 and checked on 1 after every epoch" in text
    assert "for 3 epochs on Linux x86_64 (CUDA GPU 0)" in text
    assert "only subjects 2–3, which it never saw (4 flexion videos per model, 2 of them " \
           "side-on)" in text
    assert "`far_arm_side_on: hidden`" in text and "marker convention" in text
    assert "not bit-reproducible" in text and "https://wandb.ai/team/proj/runs/r1" in text
    assert "### The gate and each model's confidence" not in text


def test_uco_eval_refuses_another_training_run_and_finetuned_model_names(runs, tmp_path,
                                                                          monkeypatch):
    fake_versions(monkeypatch)  # the versions the landmark files were stamped with
    other = write_json(tmp_path / "quick.json", record(settings={
        "train_subjects": ["0", "1"], "val_subjects": ["2"]}))
    with pytest.raises(SystemExit, match="not params uco.finetune's"):
        run_eval(runs["paths"], tmp_path / "out", monkeypatch, "--finetune-metrics", str(other))
    with pytest.raises(SystemExit, match="yolo26n_uco is fine-tuned"):
        run_eval(runs["paths"], tmp_path / "out", monkeypatch, "--models", f"yolo26n,{TUNED}")
    # A run whose subjects the fine-tuned model all saw, or without its base, skips it.
    for flags in (("--subjects", "0,1"), ("--models", "full")):
        found = run_eval(runs["paths"], tmp_path / "out", monkeypatch,
                         "--finetune-metrics", str(runs["record"]), *flags)
        assert "finetune" not in json.loads(found["metrics.json"])
        assert "## Fine-tuned" not in found["report.md"]


def test_a_gate_check_that_disagrees_with_the_finetuned_comparison_stops_the_run():
    held = {"videos": 2, "near_pass": 2, "far_pass": 0}
    gate = {"setup": {"test_subjects": UNSEEN, "production": 0.5},
            "models": {"yolo26n": {"held_out": {"test": {"at_0_50": held}}}}}
    uco_eval.check_finetune_gate(held | {"elbow_auc_near_vs_far": 0.9}, gate, "yolo26n", UNSEEN)
    with pytest.raises(SystemExit, match="disagree for yolo26n"):
        uco_eval.check_finetune_gate(held | {"far_pass": 1}, gate, "yolo26n", UNSEEN)
    # Other test subjects: nothing to compare.
    uco_eval.check_finetune_gate(held | {"far_pass": 1}, gate, "yolo26n", ["3"])


# ---- W&B -----------------------------------------------------------------------------


def test_log_wandb_gives_the_finetuned_model_its_own_namespaced_run(monkeypatch):
    runs = []

    class Run:
        def __init__(self, **kwargs):
            self.kwargs, self.logged, self.name, self.id = kwargs, {}, kwargs["name"], "id"

        def log(self, data):
            self.logged |= data

        def finish(self):
            pass

    def init(**kwargs):
        runs.append(Run(**kwargs))
        return runs[-1]

    table = type("Table", (), {"MAX_ROWS": 100,
                                "__init__": lambda self, columns, data, **_: setattr(
                                    self, "data", data)})
    offline = types.SimpleNamespace(settings=types.SimpleNamespace(mode="offline"))
    monkeypatch.setitem(sys.modules, "wandb", types.SimpleNamespace(
        setup=lambda: offline, login=lambda **_: True, init=init, Table=table))
    entry = {"model": TUNED, "base": "yolo26n", "subjects": 13, "subject_ids": ["14"],
             "weights_sha256": "f" * 64, "trained": {"epochs": 10},
             "unseen": {"base": {"pck_0_2": 0.5}, "finetuned": {"pck_0_2": 0.7}},
             "test_set": {"yolo26n": {"pck_0_2": 0.5}, TUNED: {"pck_0_2": 0.7}}}
    head = {"subjects": 27, "yolo26n": {"pck_0_2": 0.6}, "finetune": entry}
    clips = [{"model": "yolo26n", "subject": "1"}, {"model": TUNED, "subject": "14"}]
    uco_eval.log_wandb("proj", None, {"params": {}}, head, [], clips, ["yolo26n"], [],
                       finetune={"head": entry, "aggregate": [{"model": TUNED}],
                                 "per_clip": clips[1:], "gate_sweep": []})
    assert [r.kwargs["name"] for r in runs] == ["yolo26n", TUNED]
    base, tuned = runs
    assert base.kwargs["config"]["subjects"] == 27 and base.logged["pck_0_2"] == 0.6
    assert len(base.logged["per_clip"].data) == 1  # its own rows only
    config = tuned.kwargs["config"]
    assert (config["subjects"], config["finetuned"], config["base"]) == (13, True, "yolo26n")
    assert config["eval_id"] == base.kwargs["config"]["eval_id"]
    assert tuned.kwargs["job_type"] == "evaluation" and "fine-tuned" in tuned.kwargs["tags"]
    assert tuned.logged["unseen/base/pck_0_2"] == 0.5
    assert tuned.logged["unseen/finetuned/pck_0_2"] == 0.7
    assert all(k.startswith(("unseen/", "test_set/")) for k in tuned.logged)
    assert set(k for k in tuned.logged if "/" in k and k.count("/") == 1) == {
        "unseen/aggregate", "unseen/per_clip", "test_set/pck_0_2"}  # empty tables are not logged
    # The same test_set/ keys in every run, so one W&B chart compares all models on them.
    assert (base.logged["test_set/pck_0_2"], tuned.logged["test_set/pck_0_2"]) == (0.5, 0.7)


def test_selection_line_names_the_finetuned_models_videos(tmp_path):
    prm = {"subjects": list(SUBJECTS), "exercises": ["13"], "cameras": [0]}
    clips = [uco.Clip(tmp_path, s, "13", 0) for s in SUBJECTS]
    line = uco_report.selection_text(prm, [str(s) for s in range(27)], clips,
                                     {"model": TUNED, "unseen": UNSEEN})[0]
    assert line.endswith(": 4 videos per model; the fine-tuned yolo26n_uco: subjects 2–3 only, "
                         "2 videos")
    assert uco_report.selection_text(prm, [str(s) for s in range(27)], clips)[0].endswith(
        "4 videos per model")


def test_finetune_section_cells_read_their_own_aggregate():
    ex, agg = "flexion", {}

    def put(model, mode, view, metric, value):
        agg[(model, "image", mode, ex, view, metric)] = {
            "value": value, "videos": 10, "ci_low": None, "ci_high": None}

    for model, pck in (("yolo26n", 0.5), (TUNED, 0.8)):
        put(model, "as_is", "all", "pck_0_2", pck)
        for j, joint in enumerate(uco.JOINTS):
            put(model, "as_is", "all", f"kp_median_px_{joint}", 10 * j + pck)
        put(model, "as_is", "all", "kp_angle_mae_all", 4.0 + pck)
        put(model, "forced", "profile", "peak_error_marker", -pck)
        put(model, "forced", "profile", "peak_in_bracket", pck)
        put(model, "forced", "profile", "reps_exact", 0.3)
        put(model, "forced", "profile", "gate_pass", 0.9)  # the gate columns come from `gate`
        # Decoys a wrong lookup would print: other arm, other view.
        for mode, view in (("as_is", "profile"), ("forced", "all")):
            for metric in ("peak_error_marker", "peak_in_bracket", "reps_exact"):
                put(model, mode, view, metric, 0.05)
        put(model, "forced", "all", "pck_0_2", 0.11)
    gate = {m: {"videos": 6, "near_pass": 6, "far_pass": far,
                "elbow_score_median": {"near": 0.9, "far": f}, "elbow_auc_near_vs_far": a}
            for m, far, f, a in (("yolo26n", 5, 0.8, 0.6), (TUNED, 1, 0.2, 0.95))}
    trained = {"train_subjects": ["0", "1"], "val_subjects": ["2"], "epochs": 10,
               "far_arm_side_on": "pseudo", "device": "mps", "machine": "Darwin arm64"}
    ft = {"model": TUNED, "base": "yolo26n", "unseen": ["3", "4"], "agg": agg, "gate": gate,
          "trained": trained}
    lines = uco_report.finetune_section(ft, ex, "Fine-tuned yolo26n: subjects 3–4 only")
    rows = [line for line in lines if line.startswith(("| yolo26n |", f"| {TUNED} |"))]
    assert rows == [
        "| yolo26n | 0.50 | 0/10/20 | 4.5 | -0.5 | 5/10 | 3/10 | 6/6 | 5/6 | 0.90 / 0.80 | 0.60 |",
        "| yolo26n_uco | 0.80 | 1/11/21 | 4.8 | -0.8 | 8/10 | 3/10 | 6/6 | 1/6 | 0.90 / 0.20 | "
        "0.95 |"]
    text = "\n".join(lines)
    assert "for 10 epochs on Darwin arm64 (Apple-silicon GPU)" in text
    assert "(`far_arm_side_on: pseudo`)" in text and "learnt from yolo26n" in text
    assert "W&B" not in text  # no run recorded
    assert "The gate and each model's confidence" not in text  # that section is not shown


def split_params(tmp_path: Path) -> dict:
    """params uco.finetune with the team's kind of split: test 8 and 10 are never trained
    or validated on; fold 0 validates, folds 1 and 2 train."""
    split = {"test": ["8", "10"], "train": ["0", "1", "2", "3"],
             "folds": [["0", "3"], ["1"], ["2"]]}
    path = write_json(tmp_path / "split.json", split)
    return {"base": "yolo26n", "split": str(path), "val_fold": 0, "epochs": 3}


def split_record(**settings) -> dict:
    return record(settings={"base": "yolo26n", "train_subjects": ["1", "2"],
                            "val_subjects": ["0", "3"],
                            "test_subjects": ["8", "10"], "split": None, "val_fold": 0,
                            "epochs": 3} | settings)


def test_finetune_record_follows_the_split_and_refuses_runs_it_does_not_describe(tmp_path):
    ft = split_params(tmp_path)
    spec = pose_models.get(TUNED)
    good = split_record(split=ft["split"])
    found = uco_poses.finetune_record(spec, {"finetune": ft}, write_json(tmp_path / "a.json", good))
    assert found["excluded"] == ["0", "1", "2", "3"] and found["test"] == ["8", "10"]
    bad = {
        "a list-based quick run": split_record(split=ft["split"], train_subjects=["0"],
                                               val_subjects=["1"]),
        "no subject lists": split_record(split=ft["split"], train_subjects=[], val_subjects=[]),
        "other test subjects": split_record(split=ft["split"], test_subjects=["8"]),
        "a 1-epoch test run": split_record(split=ft["split"], epochs=1),
    }
    for why, rec in bad.items():
        with pytest.raises(SystemExit):
            uco_poses.finetune_record(spec, {"finetune": ft}, write_json(tmp_path / "b.json", rec))
            pytest.fail(f"accepted {why}")
    # The Vertex AI run passes --device 0: still the params experiment.
    uco_poses.finetune_record(spec, {"finetune": ft | {"device": "auto"}},
                              write_json(tmp_path / "c.json", good | {"settings": good["settings"]
                                                                      | {"device": "0"}}))


def test_with_a_split_only_its_test_subjects_are_scored(tmp_path):
    ft = split_params(tmp_path)
    path = write_json(tmp_path / "ft.json", split_record(split=ft["split"]))
    plan = uco_eval.finetune_plan({"finetune": ft}, ["yolo26n"],
                                  [str(s) for s in range(12)], path)
    assert plan["unseen"] == ["8", "10"]  # not 4-7, 9, 11: outside the split's test set
