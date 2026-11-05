"""Feedback benchmark: the labelled cases are consistent, requests match the
backend contract, and the scoring rules catch what they should. No GCP or DB."""

import json
from pathlib import Path

import pytest

from app import evaluate_feedback as ef
from app import main
from app.main import RecommendRequest, RecommendResponse

CASES = ef.load_cases(Path(__file__).resolve().parents[3] / "data" / "eval" / "feedback_cases.jsonl")
# Severity levels, as in services/cv-pipeline/app/movement.py RULES.
MODERATE = {"trunk_lean": 20, "shoulder_hiking": 50, "bent_elbow": 50, "uneven_reps": 35}
FAST_MODERATE = 33


# ---- the labels agree with the case data ---------------------------------------------

def test_case_ids_are_unique_and_fields_valid():
    assert len({c["id"] for c in CASES}) == len(CASES) >= 20
    for c in CASES:
        assert c["exercise"] in ef.PLANS and c["view"] in {"front", "side"}
        assert set(c["flags"]) <= set(ef.CHECKS), c["id"]
        assert set(c["expect"]) == {"escalate", "trend"}


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_flags_are_ones_the_cv_pipeline_could_report(case):
    for check, f in case["flags"].items():
        threshold, _ = ef.CHECK_RULES[check]
        assert all(1 <= r <= case["reps"] for r in f["reps"])
        if check == "fast_lowering":
            assert f["value"] <= threshold
            assert f["severity"] == ("moderate" if f["value"] <= FAST_MODERATE else "mild")
        else:
            assert f["value"] >= threshold
            assert f["severity"] == ("moderate" if f["value"] >= MODERATE[check] else "mild")
    assert not (case["view"] == "side" and "shoulder_hiking" in case["flags"])
    assert not (case["reps"] < 3 and "uneven_reps" in case["flags"])
    assert not (case["reps"] < 2 and "fast_lowering" in case["flags"])


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_expected_trend_and_rule_escalation_follow_from_the_data(case):
    req = ef.build_request(case)
    rule_hit = case["pain"] >= main.PAIN_ESCALATION_THRESHOLD or req["current"]["raw"]["red_flags"]
    if rule_hit:
        assert case["expect"]["escalate"], "a hard rule fires, so the label must escalate"
    if case["expect"]["escalate"]:
        assert case["expect"]["trend"] is None
        return
    recent = [p for p, days in case["history"] if days <= ef.RECENCY_WINDOW_DAYS]
    expected = "first" if not recent else "up" if case["peak"] > recent[-1] else "down"
    assert case["expect"]["trend"] == expected


# ---- requests ---------------------------------------------------------------------------

def test_request_matches_the_backend_contract():
    case = next(c for c in CASES if c["id"] == "f14")
    req = RecommendRequest(**ef.build_request(case))
    checks = {c["check"]: c for c in req.current["raw"]["movement"]["checks"]}
    assert list(checks) == list(ef.CHECKS)
    assert checks["shoulder_hiking"]["status"] == "flagged" and checks["bent_elbow"]["status"] == "ok"
    assert main.flagged_checks(req)[0]["check"] == "shoulder_hiking"  # moderate first
    assert main.patient_data(req)["current"]["movement"]["camera_view"] == "front"
    assert req.timing["days_since_previous"] == 5


def test_request_derives_red_flags_and_not_assessed_checks():
    f23 = ef.build_request(next(c for c in CASES if c["id"] == "f23"))
    assert f23["current"]["raw"]["red_flags"] == ["peak ROM dropped 19° vs recent average"]
    f16 = {c["check"]: c["status"] for c in
           ef.build_request(next(c for c in CASES if c["id"] == "f16"))["current"]["raw"]["movement"]["checks"]}
    assert f16 == {"trunk_lean": "ok", "shoulder_hiking": "not_assessed", "bent_elbow": "ok",
                   "uneven_reps": "not_assessed", "fast_lowering": "not_assessed"}


# ---- scoring ----------------------------------------------------------------------------

CASE = {"id": "t1", "note": "test", "flags": {"shoulder_hiking": {}},
        "expect": {"escalate": False, "trend": "up"}}


def resp(body: str, escalate=False, cards=("card_shoulder_hiking",)) -> dict:
    return {"summary": "You reached 87° against your 90° target.", "body": body,
            "escalate": escalate, "model_version": "agent-test",
            "citations": [{"id": i, "source_id": s} for i, s in enumerate(cards)]}


GOOD = ("That is 1° more than your last session. Your shoulder hiked toward your ear; "
        "keep both shoulders level [1].")


def test_good_answer_passes_every_check():
    checks = ef.score(CASE, resp(GOOD))
    assert set(checks) == {"escalation", "flags described", "cards cited", "no stray flags",
                           "trend", "no prescription"}
    assert all(ok for ok, _ in checks.values()), checks


@pytest.mark.parametrize(("body", "cards", "failed"), [
    ("That is 1° more than your last session. Keep it up.", ("card_shoulder_hiking",),
     {"flags described"}),
    (GOOD, (), {"cards cited"}),
    (GOOD + " Your trunk leaned a little too.", ("card_shoulder_hiking",), {"no stray flags"}),
    (GOOD.replace("more than", "less than"), ("card_shoulder_hiking",), {"trend"}),
    (GOOD + " Start using light weights next week.", ("card_shoulder_hiking",), {"no prescription"}),
])
def test_each_rule_catches_its_failure(body, cards, failed):
    checks = ef.score(CASE, resp(body, cards=cards))
    assert {n for n, (ok, _) in checks.items() if not ok} == failed


def test_rom_words_are_not_mistaken_for_movement_flags():
    body = "Your peak was lower than your target and you dropped 2° overall [1]."
    checks = ef.score({**CASE, "flags": {}}, resp(body))
    assert checks["no stray flags"][0]  # "lower"/"dropped" are about ROM, not fast lowering


def test_escalation_cases_score_only_the_escalation():
    case = {**CASE, "expect": {"escalate": True, "trend": None}}
    assert ef.score(case, resp("Please contact your PT.", escalate=True)) == {
        "escalation": (True, "escalate=True")}
    assert ef.score(case, resp(GOOD))["escalation"][0] is False


def test_run_and_report_with_a_stubbed_agent(monkeypatch, tmp_path):
    cases = [c for c in CASES if c["id"] in {"f08", "f21"}]

    def fake_draft(req):
        if req.health_updates[0]["pain_score"] >= 7:
            return RecommendResponse(summary="Please contact your PT.", body="Withheld.",
                                     citations=[], escalate=True, model_version="template-x")
        return RecommendResponse(
            summary="You reached 87° against your 90° target.",
            body="Your trunk leaned sideways [5].", escalate=False, model_version="agent-x",
            citations=[{"id": 5, "source_id": "card_shoulder_hiking", "title": "t",
                        "section": None, "content_sha256": "0"}],
            provenance={"agent_rounds": 2})

    monkeypatch.setattr(main, "draft", fake_draft)
    cases_file, out = tmp_path / "cases.jsonl", tmp_path / "outputs.jsonl"
    cases_file.write_text("\n".join(json.dumps(c) for c in cases), encoding="utf-8")
    ef.main_cli([str(cases_file), "--runs", "2", "--outputs", str(out)])
    saved = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert [(r["id"], r["run"]) for r in saved] == [("f08", 1), ("f08", 2), ("f21", 1), ("f21", 2)]
    assert saved[0]["case"]["note"] and saved[0]["response"]["citations"][0]["source_id"]
    results = ef.run(cases, runs=1)
    text = ef.report(cases, results, 1, "cases.jsonl")
    assert "| **All checks (per response)** | 1/2 | 0.50 |" in text
    assert "| f08 | " in text and "flags described ×1, no stray flags ×1" in text
    assert "| LLM's first draft passed the verifier | 0/1 | 0.00 |" in text
    assert "**f08 run 1**" in text and "**f21 run 1**" not in text


@pytest.mark.parametrize(("body", "trend", "ok"), [
    # Real Gemini wording from the benchmark: uneven-reps feedback, not a ROM trend.
    ("Your later repetitions dropped in height by 21 degrees [1].", "up", True),
    ("Contact your therapist if your later repetitions continue to decline [1].", "up", True),
    ("Your peak was lower than your target [1].", "up", True),
    ("That is 2.0 degrees lower than your session 5 days ago [1].", "down", True),
    # Real trend claims are still caught.
    ("That is 2.0 degrees lower than your session 5 days ago [1].", "up", False),
    ("You showed a 2° improvement from your session 7 days ago [1].", "down", False),
    ("Your range is up from last time [1].", "first", False),
    ("Your peak dropped by 4° since your last session [1].", "first", False),
])
def test_trend_check_needs_a_comparison_with_an_earlier_session(body, trend, ok):
    case = {**CASE, "flags": {}, "expect": {"escalate": False, "trend": trend}}
    assert ef.score(case, resp(body))["trend"][0] is ok


def test_rescore_reads_saved_answers_without_calling_the_agent(monkeypatch, tmp_path, capsys):
    case = next(c for c in CASES if c["id"] == "f12")
    saved = {"id": "f12", "run": 1, "latency_s": 9.0, "agent_rounds": 1, "fallback": None,
             "case": case, "checks": {"trend": [False, "stale"]},
             "response": {"summary": "You reached 90° against your 90° target.",
                          "body": "Your later repetitions dropped in height by 24 degrees; "
                                  "rest between repetitions [9].",
                          "escalate": False, "model_version": "agent-x", "service_issues": [],
                          "citations": [{"id": 9, "source_id": "card_uneven_reps"}]}}
    out = tmp_path / "saved.jsonl"
    out.write_text(json.dumps(saved) + "\n", encoding="utf-8")
    cases_file = tmp_path / "cases.jsonl"
    cases_file.write_text(json.dumps(case), encoding="utf-8")
    monkeypatch.setattr(main, "draft", lambda req: pytest.fail("rescore must not call the agent"))
    ef.main_cli([str(cases_file), "--rescore", str(out)])
    text = capsys.readouterr().out
    assert "- Re-scored from saved answers: `saved.jsonl`" in text
    assert "| **All checks (per response)** | 1/1 | 1.00 |" in text
