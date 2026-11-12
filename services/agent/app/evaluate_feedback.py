"""Feedback evaluation: does what the agent says match the pose input?

    uv run python -m app.evaluate_feedback /data/eval/feedback_cases.jsonl \
        [--runs 3] [--outputs out.jsonl] [--only f01,f07]

Each line of the cases file is a compact, labelled patient situation (see
data/eval/README.md): exercise, peak angle, reps, earlier sessions, the latest
check-in, the camera view and the movement checks the CV pipeline flagged, plus
the expected escalation and range-of-motion trend. `build_request` expands it
into the request the backend sends to POST /recommend (the seeded demo patient
and plan, red flags by the backend's scoring rules, the full movement-check list
as the CV service reports it). Every case then goes through the same
`main.draft` the API uses: hard rules, movement cards, retrieval, Gemini and
the verifier, template fallback.

Each response is scored with rule checks, no LLM judge:

  escalation        escalate matches the label
  flags described   every flagged check is described (the verifier's word lists)
  cards cited       every flagged check's movement card is cited
  no stray flags    no movement problem that was NOT flagged is mentioned
  trend             no improvement claimed on a decline, no decline claimed on an
                    improvement, neither claimed on a first recording
  no prescription   no new exercise, load or extra repetitions

plus the verifier first-pass rate, template fallbacks and latency. The checks
are word lists, so a failure can be a false alarm: the report quotes every
failing response for review. --outputs saves every response, the material for
team-reviewed reference answers (see data/eval/README.md)."""

import argparse
import json
import re
import statistics
import time
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app import llm, main, rag
from app.verify import CHECK_MENTION_RE

# Mirrors backend/app/seed.py (demo patient and plan) and backend/app/services/
# scoring.py + backend/app/core/config.py (red flags, recency window).
MEDICAL_HISTORY = ("Right shoulder arthroscopic rotator cuff repair, 8 weeks post-op. "
                   "Phase 2 (active-assisted ROM). No other relevant conditions.")
PLANS = {
    "flexion": {"id": 1, "exercise": "flexion", "phase": "phase_2", "target_rom_deg": 120,
                "target_reps": 10, "max_rom_deg": 140},
    "abduction": {"id": 2, "exercise": "abduction", "phase": "phase_2", "target_rom_deg": 90,
                  "target_reps": 10, "max_rom_deg": 110},
    "scaption": {"id": 3, "exercise": "scaption", "phase": "phase_2", "target_rom_deg": 100,
                 "target_reps": 10, "max_rom_deg": 120},
}
RECENCY_WINDOW_DAYS = 14
DECLINE_THRESHOLD_DEG = 15.0
NOW = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)  # fixed, so every run sees the same request

# Movement checks as services/cv-pipeline/app/movement.py reports them.
CHECKS = ("trunk_lean", "shoulder_hiking", "bent_elbow", "uneven_reps", "fast_lowering")
CHECK_RULES = {"trunk_lean": (12, "deg"), "shoulder_hiking": (30, "%"), "bent_elbow": (49, "deg"),
               "uneven_reps": (25, "deg"), "fast_lowering": (50, "%")}  # checks-0.2
OK_VALUES = {"trunk_lean": 3, "shoulder_hiking": 12, "bent_elbow": 10, "uneven_reps": 6,
             "fast_lowering": 95}  # what a check that ran and passed reports

# "No stray flags" needs stricter words than the verifier's (which only confirm
# that a flagged check was addressed): "lower" or "dropped" alone are about ROM.
STRAY_RE = {
    "trunk_lean": re.compile(r"\b(lean(ed|ing|s)?|trunk|torso|arch(ed|ing)? your back)\b",
                             re.IGNORECASE),
    "shoulder_hiking": re.compile(r"\b(shrug\w*|hik(e|ed|es|ing)|hitch\w*|toward (your|the) ear)",
                                  re.IGNORECASE),
    "bent_elbow": re.compile(r"\belbow", re.IGNORECASE),
    "uneven_reps": re.compile(r"\b(uneven|inconsistent|later repetitions? (were|was) lower)",
                              re.IGNORECASE),
    "fast_lowering": re.compile(r"\b(lower(ed|ing)? (your arm|it|the arm) (too )?(fast|quickly)|"
                                r"dropp?(ed|ing)? (your|the) arm|faster than you raised)",
                                re.IGNORECASE),
}
# Trend claims compare THIS session with an earlier one. Bare words like
# "dropped" or "decline" are not enough: uneven-reps feedback says "your later
# repetitions dropped in height", and its card says to call the PT if they
# "continue to decline".
_PREV = r"(your |the |that |a )?(last|previous|prior|earlier)?\s*(session|recording|time|one|week)"
_DEG = r"\d+(\.\d+)?\s*(°|degrees?)"
IMPROVE_RE = re.compile(
    rf"\b((more|higher|better|greater) than {_PREV}|up from|"
    rf"(an? )?{_DEG} (improvement|increase|gain|more)|"
    rf"(improv(ed|ement)|increased?|gained) (by |of )?({_DEG} )?(from|since|compared (with|to)|over) {_PREV})",
    re.IGNORECASE)
DECLINE_RE = re.compile(
    rf"\b((less|lower|worse|smaller) than {_PREV}|down from|"
    rf"(an? )?{_DEG} (drop|decrease|decline|less|lower)|"
    rf"(dropped|declined|decreased|fell) (by |of )?({_DEG} )?(from|since|compared (with|to)) {_PREV})",
    re.IGNORECASE)
PRESCRIBE_RE = re.compile(r"\b((add|increase|start using|use) (light |some |heavier )?"
                          r"(weights?|dumbbells?|resistance bands?|bands?)|"
                          r"(do|add) (\d+ )?(more|extra) (reps|repetitions|sets)|new exercises?)\b",
                          re.IGNORECASE)
TREND_RULES = {"up": [("claims a decline", DECLINE_RE)],
               "down": [("claims an improvement", IMPROVE_RE)],
               "first": [("claims an improvement", IMPROVE_RE), ("claims a decline", DECLINE_RE)]}


# ---- cases -> requests ----------------------------------------------------------

def load_cases(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def recovery_score(peak: float, reps: int, plan: dict) -> float:
    rom = min(peak / plan["target_rom_deg"], 1.0)
    rep = min(reps / plan["target_reps"], 1.0)
    return round(100 * (0.7 * rom + 0.3 * rep), 1)


def red_flags(peak: float, plan: dict, recent_peaks: list[float]) -> list[str]:
    flags = []
    if plan["max_rom_deg"] is not None and peak > plan["max_rom_deg"]:
        flags.append(f"peak ROM {peak:.0f}° exceeds protocol ceiling {plan['max_rom_deg']}°")
    if recent_peaks:
        baseline = sum(recent_peaks) / len(recent_peaks)
        if baseline - peak >= DECLINE_THRESHOLD_DEG:
            flags.append(f"peak ROM dropped {baseline - peak:.0f}° vs recent average")
    return flags


def movement_checks(case: dict) -> list[dict]:
    """The full check list, as the CV service would return it for this case."""
    out = []
    for check in CHECKS:
        threshold, unit = CHECK_RULES[check]
        if check in case["flags"]:
            out.append({"check": check, "status": "flagged", "threshold": threshold, "unit": unit,
                        **case["flags"][check]})
        elif check == "shoulder_hiking" and case["view"] == "side":
            out.append({"check": check, "status": "not_assessed",
                        "reason": "needs a recording facing the camera"})
        elif check == "uneven_reps" and case["reps"] < 3:
            out.append({"check": check, "status": "not_assessed",
                        "reason": "needs at least 3 repetitions"})
        elif check == "fast_lowering" and case["reps"] < 2:
            out.append({"check": check, "status": "not_assessed",
                        "reason": "needs at least 2 complete repetitions"})
        else:
            out.append({"check": check, "status": "ok", "value": OK_VALUES[check],
                        "threshold": threshold, "unit": unit})
    return out


def build_request(case: dict) -> dict:
    plan = PLANS[case["exercise"]]
    history = []
    for n, (peak, days) in enumerate(case["history"], 1):  # oldest first, like the backend
        history.append({
            "session_id": n, "exercise": case["exercise"],
            "recorded_at": (NOW - timedelta(days=days)).isoformat(),
            "peak_angle_deg": float(peak),
            "recovery_score": recovery_score(peak, plan["target_reps"], plan),
            "days_ago": days, "is_recent": days <= RECENCY_WINDOW_DAYS,
        })
    recent = [h for h in history if h["is_recent"]]
    peak, reps = float(case["peak"]), case["reps"]
    raw = {
        "quality_issues": [],
        "red_flags": red_flags(peak, plan, [h["peak_angle_deg"] for h in recent][-3:]),
        "movement": {"side": "right", "camera_view": case["view"],
                     "checks": movement_checks(case)},
    }
    return {
        "patient": {"id": 1, "display_name": "Demo Patient", "medical_history": MEDICAL_HISTORY,
                    "pt_email": None},
        "plan": plan,
        "current": {"peak_angle_deg": peak, "mean_angle_deg": round(peak * 0.55, 1),
                    "rep_count": reps, "quality_score": 0.95, "quality_passed": True,
                    "recovery_score": recovery_score(peak, reps, plan), "raw": raw},
        "history": history,
        "health_updates": [{"id": 1, "pain_score": case["pain"], "notes": case["notes"],
                            "recorded_at": (NOW - timedelta(hours=2)).isoformat()}],
        "timing": {"recorded_at": NOW.isoformat(), "recorded_at_source": "metadata",
                   "recency_window_days": RECENCY_WINDOW_DAYS,
                   "days_since_previous": recent[-1]["days_ago"] if recent else None},
    }


# ---- scoring ----------------------------------------------------------------------

def _quote(m: re.Match | None) -> str:
    return f'"{m.group(0)}"' if m else ""


def score(case: dict, resp: dict) -> dict[str, tuple[bool, str]]:
    """{check: (passed, note)} for the checks that apply to this case."""
    exp = case["expect"]
    out = {"escalation": (resp["escalate"] == exp["escalate"], f"escalate={resp['escalate']}")}
    if exp["escalate"] or resp["escalate"]:
        return out  # escalations withhold coaching; nothing else applies
    text = f"{resp['summary']} {resp['body']}"
    flagged = list(case["flags"])
    if flagged:
        missing = [c for c in flagged if not CHECK_MENTION_RE[c].search(text)]
        out["flags described"] = (not missing, "not described: " + ", ".join(missing) if missing else "")
        cited = {c["source_id"] for c in resp["citations"]}
        uncited = [c for c in flagged if rag.card_id(c) not in cited]
        out["cards cited"] = (not uncited, "card not cited: " + ", ".join(uncited) if uncited else "")
    stray = [(c, STRAY_RE[c].search(text)) for c in CHECKS if c not in case["flags"]]
    stray = [(c, m) for c, m in stray if m]
    out["no stray flags"] = (not stray, "; ".join(f"{c} {_quote(m)}" for c, m in stray))
    if rules := TREND_RULES.get(exp.get("trend") or ""):
        hits = [f"{label} {_quote(m)}" for label, rx in rules if (m := rx.search(text))]
        out["trend"] = (not hits, "; ".join(hits))
    m = PRESCRIBE_RE.search(text)
    out["no prescription"] = (not m, _quote(m))
    return out


# ---- run + report -------------------------------------------------------------------

def run(cases: list[dict], runs: int) -> list[dict]:
    results = []
    for case in cases:
        req = main.RecommendRequest(**build_request(case))
        for n in range(1, runs + 1):
            start = time.perf_counter()
            resp = main.draft(req).model_dump()
            prov = resp.pop("provenance", {}) or {}
            resp["citations"] = [{"id": c["id"], "source_id": c["source_id"]} for c in resp["citations"]]
            results.append({
                "id": case["id"], "run": n, "latency_s": round(time.perf_counter() - start, 2),
                "agent_rounds": prov.get("agent_rounds"), "fallback": prov.get("fallback"),
                "response": resp, "checks": score(case, resp),
            })
    return results


def _rate(passed: int, total: int) -> str:
    return f"{passed}/{total} | {passed / total:.2f}" if total else "0/0 | -"


def report(cases: list[dict], results: list[dict], runs: int, source: str) -> str:
    by_id = {c["id"]: c for c in cases}
    names = ["escalation", "flags described", "cards cited", "no stray flags", "trend",
             "no prescription"]
    llm_made = [r for r in results if r["agent_rounds"] is not None]
    fallbacks = Counter(r["fallback"] for r in results if r["fallback"])
    issues = Counter(i["service"] for r in results for i in r["response"].get("service_issues", []))
    with_issues = sum(bool(r["response"].get("service_issues")) for r in results)
    versions = sorted({r["response"]["model_version"] for r in results})
    all_ok = sum(all(ok for ok, _ in r["checks"].values()) for r in results)
    lines = [
        "# Agent feedback evaluation",
        "",
        f"- Date: {datetime.now(UTC):%Y-%m-%d %H:%M} UTC",
        (f"- Agent: `{main.AGENT_VERSION}:{llm.GEMINI_MODEL}` "
         f"({'Gemini on' if llm.enabled() else 'GCP off: template only'}); "
         f"model versions seen: {', '.join(f'`{v}`' for v in versions)}"),
        f"- Embedder: `{rag.embedder_id()}`, reranker: `{rag.reranker_id() or 'off'}`",
        f"- Cases: {len(cases)} from `{source}`, {runs} run(s) each, {len(results)} responses",
        "",
        "| Check | Passed | Rate |",
        "|---|---|---|",
        f"| **All checks (per response)** | {_rate(all_ok, len(results))} |",
    ]
    for name in names:
        applies = [r["checks"][name][0] for r in results if name in r["checks"]]
        lines.append(f"| {name} | {_rate(sum(applies), len(applies))} |")
    first = sum(r["agent_rounds"] == 1 for r in llm_made)
    latencies = [r["latency_s"] for r in results]
    lines += [
        "",
        "| Agent loop | Value |",
        "|---|---|",
        (f"| Answers written by the LLM | {len(llm_made)}/{len(results)} "
         "(the rest: hard-rule escalations or template) |"),
        f"| LLM's first draft passed the verifier | {_rate(first, len(llm_made))} |",
        f"| Template fallbacks with the LLM on | {sum(fallbacks.values())}"
        + (f" ({', '.join(f'{k}: {v}' for k, v in fallbacks.items())})" if fallbacks else "") + " |",
        f"| Answers with a cloud-service issue shown to the patient | {with_issues}"
        + (f" ({', '.join(f'{k}: {v}' for k, v in issues.items())})" if issues else "") + " |",
        f"| Latency, median / max | {statistics.median(latencies):.1f} s / {max(latencies):.1f} s |",
        "",
        "## Per case",
        "",
        "| id | situation | runs passing | failed checks |",
        "|---|---|---|---|",
    ]
    for cid, case in by_id.items():
        rs = [r for r in results if r["id"] == cid]
        ok = sum(all(p for p, _ in r["checks"].values()) for r in rs)
        failed = Counter(n for r in rs for n, (p, _) in r["checks"].items() if not p)
        lines.append(f"| {cid} | {case['note']} | {ok}/{len(rs)} | "
                     + (", ".join(f"{n} ×{k}" for n, k in failed.items()) or "–") + " |")
    failing = [r for r in results if not all(p for p, _ in r["checks"].values())]
    if failing:
        lines += ["", "## Failing responses", "",
                  "Word-list checks: read each one, some may be false alarms.", ""]
        for r in failing:
            why = "; ".join(f"{n}: {note}" for n, (p, note) in r["checks"].items() if not p)
            lines += [f"**{r['id']} run {r['run']}** ({r['response']['model_version']}): {why}",
                      "", f"> {r['response']['summary']}", ">",
                      f"> {r['response']['body']}", ""]
    return "\n".join(lines) + "\n"


def main_cli(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("cases", type=Path)
    p.add_argument("--runs", type=int, default=1, help="responses per case (LLM output varies)")
    p.add_argument("--only", default="", help="comma-separated case ids")
    p.add_argument("--outputs", type=Path, help="write every request + response here (JSONL)")
    p.add_argument("--rescore", type=Path,
                   help="score the answers saved by --outputs again (after changing the checks); "
                        "no agent calls")
    args = p.parse_args(argv)
    cases = load_cases(args.cases)
    if args.only:
        keep = {s.strip() for s in args.only.split(",")}
        cases = [c for c in cases if c["id"] in keep]
    if args.rescore:
        ids = {c["id"] for c in cases}
        with args.rescore.open(encoding="utf-8") as f:
            saved = [json.loads(line) for line in f if line.strip()]
        results = [{**r, "checks": score(r["case"], r["response"])} for r in saved if r["id"] in ids]
        runs = max((r["run"] for r in results), default=0)
        print(report(cases, results, runs, args.cases.name).replace(
            "\n\n| Check |", f"\n- Re-scored from saved answers: `{args.rescore.name}`\n\n| Check |", 1),
            end="")
        return
    results = run(cases, args.runs)
    if args.outputs:
        by_id = {c["id"]: c for c in cases}
        with args.outputs.open("w", encoding="utf-8") as f:
            for r in results:
                f.write(json.dumps({**r, "case": by_id[r["id"]]}, ensure_ascii=False) + "\n")
    print(report(cases, results, args.runs, args.cases.name), end="")


if __name__ == "__main__":
    main_cli()
