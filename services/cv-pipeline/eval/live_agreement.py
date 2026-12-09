"""Live coaching against the CV service on the same landmarks: docs/cv/live_agreement.md.

Live coaching (frontend/src/live) counts repetitions and judges the movement in the
browser while the person moves; the report of a recording comes from this service.
Both follow the same rules, and both count repetitions with one rule that does not
depend on what comes later (app/angles.py segment_reps, frontend/src/live/reps.ts).
This script measures how far the two are apart on real movement:

    uv run --locked --project services/cv-pipeline --extra eval \\
        python services/cv-pipeline/eval/live_agreement.py        # or: make eval-live

1. The cached landmarks of each REHAB24-6 abduction video (rehab24_poses.py, the
   service's model) are written out frame by frame.
2. frontend/scripts/live-replay.mjs feeds them to the live tracker (needs Node and
   the frontend's node_modules).
3. What live coaching records and summarises is a SET: from the moment its set-up
   check passes until the set ends (here: a pause of 20 s, or the end of the
   video). So the service analyses the same landmarks of each set, as it would the
   uploaded clip, with the plan target the tracker was given (it sizes the swing
   that counts as a repetition).
4. The two results are compared per set and written to the report and to
   metrics/live_agreement.json.

The same landmarks go to both sides, so differences are differences of logic
(the set-up check, smoothing with or without the frames that follow, where a set
ends), not of the pose model. The browser's own pose model is not run
here. Numbers only: no frames."""

import argparse
import json
import statistics
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.analysis import analyze, side_series  # noqa: E402
from app.angles import REPS_VERSION, segment_reps, smooth, swing_for  # noqa: E402
from app.movement import CHECKS_VERSION  # noqa: E402
from app.pose import Frame, VideoPose  # noqa: E402
from eval import rehab24, uco  # noqa: E402
from eval.uco_poses import load_params  # noqa: E402

REPO = Path(__file__).resolve().parents[3]

EXERCISE = "abduction"  # REHAB24-6 exercise 1
# The landmarks the live tracker reads: nose, ears, shoulders, elbows, wrists, hips.
JOINTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]
CHECKS = ("trunk_lean", "shoulder_hiking", "bent_elbow", "uneven_reps", "fast_lowering")
CHECK_NAMES = {"trunk_lean": "trunk lean", "shoulder_hiking": "shoulder hiking",
               "bent_elbow": "bent elbow", "uneven_reps": "uneven reps",
               "fast_lowering": "fast lowering"}
QUALITY_GATE = 0.6  # backend/app/core/config.py: quality_threshold
# A repetition ends a little later live (it averages the last five samples, the
# service the five around a frame): ends this close are the same repetition.
MATCH_WINDOW_MS = 1500
CUES = {"no_person": "nobody in the picture", "out_of_frame": "too close to the edge",
        "joints_hidden": "shoulder, elbow or hip hidden", "face_camera": "not facing the camera",
        "side_on": "not side-on", "arm_down": "arm not at rest", "hold_still": "holding still"}


# ---- one set on each side ------------------------------------------------------

def recording(video: VideoPose, exercise: str = EXERCISE) -> dict:
    """The landmarks as frontend/src/live/replay.ts reads them: per frame the time,
    then x, y (pixels) and visibility of each of JOINTS; the time alone when no
    person was found."""
    frames = []
    for f in video.frames:
        row: list[float] = [f.t_ms]
        if f.image is not None:
            for j in JOINTS:
                x, y, v = f.image[j]
                row += [round(float(x), 1), round(float(y), 1), round(float(v), 3)]
        frames.append(row)
    return {"exercise": exercise, "width": video.width, "height": video.height,
            "joints": JOINTS, "frames": frames}


def window(video: VideoPose, start_ms: float, end_ms: float) -> VideoPose:
    """The part of the video one live set records: from when its set-up check passed
    to when it ended. The landmarks are rounded as they were written out for the
    tracker, so both sides read the same numbers."""
    out = VideoPose(fps=video.fps, width=video.width, height=video.height)
    for f in video.frames:
        if not start_ms <= f.t_ms <= end_ms:
            continue
        image = f.image
        if image is not None:
            image = image.copy()
            image[:, :2] = np.round(image[:, :2], 1)
            image[:, 2] = np.round(image[:, 2], 3)
        out.frames.append(Frame(t_ms=f.t_ms, image=image, world=f.world))
    return out


def server_result(video: VideoPose, exercise: str = EXERCISE,
                  target_deg: float | None = None) -> dict:
    """What the service reports for these frames when the plan's target is
    `target_deg`, with the top and the end of each repetition (the end is the first
    sample back below its low line, else its last sample)."""
    a = analyze(video, exercise, target_deg=target_deg)
    peaks: list[float] = []
    ends: list[int] = []
    if a.side:
        series = smooth(side_series(video, a.side))
        tracked = np.flatnonzero(~np.isnan(series))
        for r in segment_reps(series, swing_for(target_deg)):
            peaks.append(round(float(series[tracked[r.peak]]), 2))
            ends.append(int(video.frames[tracked[r.last]].t_ms))
    return {
        "side": a.side, "view": a.camera_view, "reps": a.rep_count, "peak": a.peak_angle_deg,
        "quality_score": a.quality_score, "gate_pass": a.quality_score >= QUALITY_GATE,
        "rep_peaks": peaks, "rep_end_ms": ends,
        "checks": {c["check"]: c["status"] for c in a.movement_checks},
        "flagged": {c["check"]: c["reps"] for c in a.movement_checks if c["status"] == "flagged"},
    }


def match_reps(server_ends: list[int], live_ends: list[int],
               window_ms: float = MATCH_WINDOW_MS) -> list[tuple[int, int]]:
    """Pairs (server index, live index) of repetitions that ended within `window_ms`
    of each other; each repetition is used once, the nearest pair first."""
    pairs = sorted((abs(s - e), i, j) for i, s in enumerate(server_ends)
                   for j, e in enumerate(live_ends) if abs(s - e) <= window_ms)
    used_s: set[int] = set()
    used_l: set[int] = set()
    out = []
    for _, i, j in pairs:
        if i not in used_s and j not in used_l:
            used_s.add(i)
            used_l.add(j)
            out.append((i, j))
    return sorted(out)


def labelled_in(rep_starts_ms: list[float], start_ms: float, end_ms: float) -> int:
    """How many of the dataset's repetitions begin inside a set: the ones its
    recording holds."""
    return sum(start_ms <= t <= end_ms for t in rep_starts_ms)


def compare(meta: dict, live: dict, server: dict, labelled: int) -> dict:
    """One row of the report: one live set (frontend ReplaySet) against the service's
    analysis of the same frames. `labelled` = the dataset's repetitions in the set."""
    pairs = match_reps(server["rep_end_ms"], live["rep_end_ms"])
    reps = len(live["peaks_deg"])
    return meta | {
        "start_s": round(live["start_ms"] / 1000, 1), "end_s": round(live["end_ms"] / 1000, 1),
        "ended": live["ended"], "labelled_reps": labelled,
        "live_side": live["side"], "live_view": live["view"], "live_reps": reps,
        "live_peak": max(live["peaks_deg"]), "live_flagged": sorted(live["faults"]),
        "live_rep_peaks": live["peaks_deg"],
        "server_side": server["side"], "server_view": server["view"],
        "server_reps": server["reps"], "server_peak": server["peak"],
        "server_gate_pass": server["gate_pass"], "server_flagged": sorted(server["flagged"]),
        "server_checks": server["checks"], "server_rep_peaks": server["rep_peaks"],
        "side_agrees": live["side"] == server["side"],
        "view_agrees": live["view"] == server["view"],
        "rep_diff": reps - server["reps"],
        "live_rep_error": reps - labelled, "server_rep_error": server["reps"] - labelled,
        "peak_diff": (None if not server["rep_peaks"]
                      else round(max(live["peaks_deg"]) - max(server["rep_peaks"]), 2)),
        "matched_reps": len(pairs),
        "rep_peak_diffs": [round(live["peaks_deg"][j] - server["rep_peaks"][i], 2)
                           for i, j in pairs],
    }


def blocked_by(setup_frames: dict) -> str | None:
    """The set-up instruction a video spent most frames on, apart from holding still."""
    waiting = {k: v for k, v in setup_frames.items() if k != "hold_still"}
    return max(waiting, key=waiting.get) if waiting else None


# ---- aggregates ----------------------------------------------------------------

def summarize(videos: list[dict], sets: list[dict]) -> dict:
    """Counts and typical differences over a group of videos and their sets."""
    rep_diffs = [abs(r["rep_diff"]) for r in sets]
    peak_diffs = [abs(r["peak_diff"]) for r in sets if r["peak_diff"] is not None]
    per_rep = [abs(d) for r in sets for d in r["rep_peak_diffs"]]
    return {
        "videos": len(videos),
        "videos_started": sum(v["started"] for v in videos),
        "sets": len(sets),
        "side_agrees": sum(r["side_agrees"] for r in sets),
        "view_agrees": sum(r["view_agrees"] for r in sets),
        "gate_pass": sum(r["server_gate_pass"] for r in sets),
        "reps_exact": sum(d == 0 for d in rep_diffs),
        "reps_within_1": sum(d <= 1 for d in rep_diffs),
        "live_reps_as_labelled": sum(r["live_rep_error"] == 0 for r in sets),
        "server_reps_as_labelled": sum(r["server_rep_error"] == 0 for r in sets),
        "server_reps": sum(r["server_reps"] for r in sets),
        "live_reps": sum(r["live_reps"] for r in sets),
        "labelled_reps": sum(r["labelled_reps"] for r in sets),
        "matched_reps": sum(r["matched_reps"] for r in sets),
        "median_abs_peak_diff": round(statistics.median(peak_diffs), 2) if peak_diffs else None,
        "max_abs_peak_diff": round(max(peak_diffs), 2) if peak_diffs else None,
        "mean_abs_rep_peak_diff": round(statistics.fmean(per_rep), 2) if per_rep else None,
        "rep_peaks_within_1": sum(d <= 1 for d in per_rep),
    }


def check_table(sets: list[dict]) -> list[dict]:
    """Per movement check, over the sets: how often the two sides flag it together."""
    out = []
    for check in CHECKS:
        both = sum(check in r["live_flagged"] and check in r["server_flagged"] for r in sets)
        live_only = sum(check in r["live_flagged"] and check not in r["server_flagged"]
                        for r in sets)
        server_only = sum(check not in r["live_flagged"] and check in r["server_flagged"]
                          for r in sets)
        out.append({
            "check": check, "sets": len(sets), "both": both, "server_only": server_only,
            "live_only": live_only, "neither": len(sets) - both - live_only - server_only,
            "not_assessed_by_server": sum(r["server_checks"].get(check) == "not_assessed"
                                          for r in sets),
        })
    return out


# ---- report --------------------------------------------------------------------

def table(header: list[str], body: list[list]) -> str:
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join("–" if c is None else str(c) for c in r) + " |" for r in body]
    return "\n".join(lines)


def frac(n: int, of: int) -> str:
    return f"{n}/{of}" if of else "–"


def signed(x: float | None) -> str | None:
    return None if x is None else f"{x:+.1f}"


def _names(checks: list[str]) -> str:
    return ", ".join(CHECK_NAMES[c] for c in checks) or "none"


def summary_row(name: str, s: dict) -> list:
    n = s["sets"]
    return [name, s["videos"], frac(s["videos_started"], s["videos"]), n,
            frac(s["side_agrees"], n), frac(s["reps_exact"], n), frac(s["reps_within_1"], n),
            frac(s["live_reps_as_labelled"], n), frac(s["server_reps_as_labelled"], n),
            s["median_abs_peak_diff"], s["max_abs_peak_diff"],
            frac(s["matched_reps"], s["server_reps"]), s["mean_abs_rep_peak_diff"],
            frac(s["rep_peaks_within_1"], s["matched_reps"])]


def groups(videos: list[dict], sets: list[dict]) -> list[tuple[str, list[dict], list[dict]]]:
    """All videos, then one group per camera view the dataset labels."""
    out = [("all", videos, sets)]
    for view in rehab24.VIEWS:
        vs = [v for v in videos if v["dataset_view"] == view]
        if vs:
            out.append((view, vs, [r for r in sets if r["dataset_view"] == view]))
    return out


def report(videos: list[dict], sets: list[dict], prov: dict) -> str:
    not_started = [v for v in videos if not v["started"]]
    blocked = Counter(CUES.get(v["blocked_by"], v["blocked_by"] or "no frames") for v in not_started)
    out = [
        "# Live coaching against the CV service (REHAB24-6 arm abduction)",
        "",
        "Live coaching counts repetitions and judges the movement in the browser while the "
        "person moves (`frontend/src/live`). The report of a recording comes from the CV "
        "service (`services/cv-pipeline/app`). Both follow the same rules, and both count a "
        "repetition as a swing of the arm up and down again, which does not depend on what "
        "comes later (`docs/cv/README.md`, \"Counting repetitions\"). This report replays each "
        "video's landmarks through the live tracker. What live coaching records is a set, "
        "from the moment its set-up check passes until the set ends, so each set is compared "
        "with the service's analysis of the same frames: the two numbers a patient would see "
        "for one recording.",
        "",
        f"- Selection: REHAB24-6 exercise 1 (abduction), {prov['videos']} videos of "
        f"{prov['subjects']} subjects, cameras {prov['cameras']}; landmarks from the cache "
        f"of `eval/rehab24_poses.py`, model `{prov['model']}` (sha256 `{prov['model_sha256'][:12]}…`, "
        f"mediapipe {prov['mediapipe']}), {prov['target_fps']} frames per second",
        f"- Live tracker `{prov['live_version']}`, repetition rule `{prov['reps_version']}`, "
        f"movement checks `{prov['checks_version']}`, code git `{prov['git']}`",
        f"- Both sides count with a plan target of {prov['target_deg']:g}°: a repetition is a "
        f"swing of at least {prov['swing_deg']:g}°",
        "- The same landmarks go to both sides. The browser's own run of the pose model is "
        "not part of this comparison.",
        "- Written by `services/cv-pipeline/eval/live_agreement.py` (`make eval-live`); "
        "rows in `metrics/live_agreement.json`.",
        "",
        "## Headline",
        "",
        "*View* is the dataset's label for the camera. Patients are asked to film abduction "
        "facing the camera, and the live set-up check does not start on a side view. "
        "*Started* = videos in which the set-up check passed at some point (in the picture, "
        "joints visible, not side-on, arm at rest for 1.5 s). A *set* runs from there to a "
        "pause of 20 s or the end of the video, and has at least one repetition; the columns "
        "after it count sets. *Reps exact* and *within 1* compare the two counts with each "
        "other; *= labelled* compares each with the repetitions the dataset marks inside the "
        "set. *Peak* = the highest repetition. *Matched* = repetitions of the service that "
        f"the tracker ended within {MATCH_WINDOW_MS / 1000:g} s of.",
        "",
        table(["View", "Videos", "Started", "Sets", "Same arm", "Reps exact", "Reps within 1",
               "Live reps = labelled", "Service reps = labelled",
               "Median |peak diff| °", "Max |peak diff| °", "Matched reps",
               "Mean per-rep |peak diff| °", "Per-rep within 1°"],
              [summary_row(name, summarize(vs, rs)) for name, vs, rs in groups(videos, sets)]),
        "",
    ]
    if not_started:
        out += [
            f"Not started: {len(not_started)} of {len(videos)} videos "
            f"({', '.join(f'{n} {why}' for why, n in blocked.most_common())}). "
            "For those nothing would have been recorded; the patient would have been told "
            "what to change.",
            "",
        ]
    out += [
        "## Movement checks",
        "",
        "Per check, over the sets: flagged by both, by one side only, or by neither. The "
        "live list of a check holds the repetitions it showed in; here a check counts as "
        "flagged when it has any.",
        "",
        table(["Check", "Sets", "Both", "Service only", "Live only", "Neither", "Agree",
               "Not assessed by the service"],
              [[CHECK_NAMES[c["check"]], c["sets"], c["both"], c["server_only"], c["live_only"],
                c["neither"], frac(c["both"] + c["neither"], c["sets"]),
                c["not_assessed_by_server"]] for c in check_table(sets)]),
        "",
        "## Per set",
        "",
        "Reps: live / service / labelled in the set. Peak: live / service.",
        "",
        table(["Video", "Subject", "View", "Set", "From s", "To s", "Ended by", "Arm", "Reps",
               "Peak °", "Peak diff °", "Matched", "Flagged live", "Flagged service"],
              [[r["video"], r["subject"], r["dataset_view"], r["set"], r["start_s"], r["end_s"],
                "pause" if r["ended"] == "pause" else "end of video",
                f"{r['live_side']} / {r['server_side']}",
                f"{r['live_reps']} / {r['server_reps']} / {r['labelled_reps']}",
                f"{r['live_peak']:.0f} / {r['server_peak']:.0f}", signed(r["peak_diff"]),
                frac(r["matched_reps"], r["server_reps"]),
                _names(r["live_flagged"]), _names(r["server_flagged"])] for r in sets]),
        "",
    ]
    if not_started:
        out += [
            "Videos with no set: " + ", ".join(
                f"{v['video']} ({v['dataset_view']}: {CUES.get(v['blocked_by'], v['blocked_by'])})"
                for v in not_started) + ".",
            "",
        ]
    out += [
        "## What this shows, and what it does not",
        "",
        "- It shows how far the live numbers are from the report's numbers when both read "
        "the same landmarks: the cost of judging the movement while it happens.",
        "- It does not show how well either side measures the true angle; "
        "[eval_rehab24.md](eval_rehab24.md) does that for the service.",
        "- It does not include the browser's pose model, the camera or the frame rate of a "
        "real device. The end-to-end test `e2e/tests/live.spec.ts` covers that path when it "
        "is given a clip.",
        "- The videos are 36 to 165 s long with many repetitions. The app records a live set "
        "for at most 120 s; that cap is not applied here.",
        "",
    ]
    return "\n".join(out)


# ---- running it ----------------------------------------------------------------

def run_replay(folder: Path, frontend: Path = REPO / "frontend") -> None:
    """frontend/scripts/live-replay.mjs writes <name>.live.json for each <name>.json."""
    if not (frontend / "node_modules").is_dir():
        sys.exit(f"{frontend}/node_modules is missing: run npm ci in frontend first")
    subprocess.run(["node", "scripts/live-replay.mjs", str(folder)], cwd=frontend, check=True)


def git_rev() -> str:
    def git(*args: str) -> str:
        return subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True,
                              check=True).stdout.strip()
    try:
        return git("rev-parse", "--short", "HEAD") + ("-dirty" if git("status", "--porcelain") else "")
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def rows_of(meta: dict, video: VideoPose, live: dict,
            rep_starts_ms: list[float]) -> tuple[dict, list[dict]]:
    """The video's row and one row per live set."""
    sets = []
    for n, s in enumerate(live["sets"], 1):
        server = server_result(window(video, s["start_ms"], s["end_ms"]),
                               target_deg=live["target_deg"])
        sets.append(compare(meta | {"set": n}, s, server,
                            labelled_in(rep_starts_ms, s["start_ms"], s["end_ms"])))
    started = live["started_ms"] is not None
    row = meta | {
        "started": started,
        "started_s": round(live["started_ms"] / 1000, 1) if started else None,
        "blocked_by": blocked_by(live["setup_frames"]),
        "sets": len(sets), "labelled_reps": len(rep_starts_ms),
    }
    return row, sets


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--model", default="full", help="pose cache to read (the service runs full)")
    p.add_argument("--params", type=Path, default=REPO / "params.yaml")
    p.add_argument("--data", type=Path, default=REPO / "data/raw/rehab24-6")
    p.add_argument("--poses", type=Path, default=REPO / "data/processed/rehab24-6/poses")
    p.add_argument("--out", type=Path, default=REPO / "docs/cv/live_agreement.md")
    p.add_argument("--json", type=Path, default=REPO / "metrics/live_agreement.json")
    args = p.parse_args()

    prm = load_params(args.params)["rehab24"]
    seg_path = args.data / "Segmentation.csv"
    if not seg_path.is_file():
        sys.exit(f"{seg_path} is missing: run make data-pull (docs/DATA_VERSIONING.md)")
    seg = rehab24.read_segmentation(seg_path)
    clips = rehab24.clips(args.data, seg, prm["exercises"], prm["subjects"], prm["cameras"])
    folder = args.poses / args.model
    manifest = json.loads((folder / "manifest.json").read_text())

    loaded: dict[str, tuple[rehab24.Clip, VideoPose]] = {}
    for clip in clips:
        path = folder / f"{clip.video_id}_cam{clip.camera}.npz"
        if not path.is_file():
            sys.exit(f"{path} is missing: run make eval-rehab24 first (it caches the landmarks)")
        loaded[path.stem] = (clip, uco.video_pose(uco.load_pose(path)))

    videos, sets, live_version, target_deg = [], [], "unknown", None
    with tempfile.TemporaryDirectory(prefix="arctrac-live-agreement-") as tmp:
        work = Path(tmp)
        for name, (_, video) in loaded.items():
            (work / f"{name}.json").write_text(json.dumps(recording(video)))
        run_replay(work)
        for name, (clip, video) in loaded.items():
            live = json.loads((work / f"{name}.live.json").read_text())
            live_version, target_deg = live["version"], live["target_deg"]
            meta = {"video": name, "subject": clip.subject, "camera": clip.camera,
                    "dataset_view": clip.view}
            row, its_sets = rows_of(
                meta, video, live, [1000 * r.init_frame / video.fps for r in clip.rec.reps])
            videos.append(row)
            sets += its_sets

    prov = {
        "videos": len(videos), "subjects": len({v["subject"] for v in videos}),
        "cameras": ", ".join(str(c) for c in sorted({v["camera"] for v in videos})),
        "model": manifest["model"], "model_sha256": manifest["model_sha256"],
        "mediapipe": manifest["mediapipe"], "target_fps": manifest["target_fps"],
        "live_version": live_version, "reps_version": REPS_VERSION,
        "checks_version": CHECKS_VERSION, "target_deg": target_deg,
        "swing_deg": swing_for(target_deg), "git": git_rev(),
    }
    summary = {name: summarize(vs, rs) for name, vs, rs in groups(videos, sets)}
    args.out.write_text(report(videos, sets, prov))
    args.json.write_text(json.dumps(
        {"provenance": prov, "summary": summary, "checks": check_table(sets),
         "videos": videos, "sets": sets}, indent=1) + "\n")
    s = summary["all"]
    print(f"{args.out}: {s['videos_started']}/{s['videos']} videos started, {s['sets']} sets, "
          f"reps exact {s['reps_exact']}/{s['sets']}, "
          f"median |peak diff| {s['median_abs_peak_diff']}°")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
