"""Agent loop + verifier tests. No GCP or database needed: retrieval and the
Gemini call are monkeypatched."""

import pytest
from app.verify import verify

from app import llm, main
from app.main import Draft, RecommendRequest

CHUNK = {
    "id": 7,
    "source_id": "thigpen2016",
    "title": "ASSET consensus",
    "section": "Phase 2",
    "text": "Typical goals by week 12 are forward flexion to 140 degrees, with pain below 4 out of 10.",
}


def request(pain=2, notes=None, red_flags=None, history=None, timing=None) -> RecommendRequest:
    return RecommendRequest(
        patient={"id": 1, "display_name": "Demo", "medical_history": "8 weeks post-op"},
        plan={"id": 1, "exercise": "flexion", "phase": "phase_2", "target_rom_deg": 120,
              "target_reps": 10, "max_rom_deg": 140},
        current={"peak_angle_deg": 112.4, "mean_angle_deg": 60.0, "rep_count": 9,
                 "quality_score": 0.95, "quality_passed": True, "recovery_score": 92.6,
                 "raw": {"red_flags": red_flags or [], "angle_series": [1.0, 55.5, 99.9]}},
        history=history if history is not None else [
            {"session_id": 3, "exercise": "flexion", "recorded_at": "2026-10-01T10:00:00Z",
             "peak_angle_deg": 104.0, "recovery_score": 88.0}],
        health_updates=[{"id": 1, "pain_score": pain, "notes": notes,
                         "recorded_at": "2026-10-10T09:00:00Z"}],
        timing=timing,
    )


OLD_POINT = {"session_id": 2, "exercise": "flexion", "recorded_at": "2026-08-01T10:00:00Z",
             "peak_angle_deg": 104.0, "recovery_score": 80.0, "days_ago": 70, "is_recent": False}
RECENT_POINT = {"session_id": 3, "exercise": "flexion", "recorded_at": "2026-10-11T10:00:00Z",
                "peak_angle_deg": 104.0, "recovery_score": 88.0, "days_ago": 5, "is_recent": True}
TIMING = {"recorded_at": "2026-10-16T09:00:00Z", "recorded_at_source": "metadata",
          "recency_window_days": 14, "days_since_previous": 5}


def good_draft(**kw) -> Draft:
    base = {
        "summary": "Peak flexion 112°, up 8° from last time.",
        "body": "You reached 112° against your 120° target with 9 reps. "
             "Guidelines aim for 140 degrees of flexion by week 12 [7].",
        "cited_chunk_ids": [7], "escalate": False, "escalation_reason": "", "additional_queries": [],
    }
    return Draft(**(base | kw))


@pytest.fixture
def gcp(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLOUD_PROJECT", "test-project")
    monkeypatch.setattr(main, "safe_retrieve", lambda q, phase, k=3: [CHUNK])


def script(monkeypatch, drafts: list[Draft]) -> list[str]:
    """Make llm.generate_json return `drafts` in order; return the prompts it saw."""
    prompts: list[str] = []

    def fake(system, prompt, schema):
        prompts.append(prompt)
        return drafts[len(prompts) - 1]

    monkeypatch.setattr(llm, "generate_json", fake)
    return prompts


# ---- verifier -----------------------------------------------------------------

def data(req):
    return main.patient_data(req)


def test_verifier_accepts_grounded_draft():
    d = good_draft()
    assert verify(d.summary, d.body, d.cited_chunk_ids, data(request()), {7: CHUNK}) == []


def test_verifier_rejects_invented_number():
    d = good_draft(body="You reached 131° this time [7].")
    problems = verify(d.summary, d.body, d.cited_chunk_ids, data(request()), {7: CHUNK})
    assert any("131" in p for p in problems)


def test_verifier_requires_source_number_to_be_cited_in_same_sentence():
    d = good_draft(body="Guidelines aim for 140 degrees by week 12. See the protocol [7].")
    problems = verify(d.summary, d.body, d.cited_chunk_ids, data(request()), {7: CHUNK})
    assert any("140" in p for p in problems)


def test_verifier_rejects_unknown_citation_and_missing_citations():
    d = good_draft(body="Keep going [99].", cited_chunk_ids=[99])
    assert any("[99]" in p for p in verify(d.summary, d.body, [99], data(request()), {7: CHUNK}))
    d = good_draft(body="Keep going.", cited_chunk_ids=[])
    assert any("no claim cites" in p for p in verify(d.summary, d.body, [], data(request()), {7: CHUNK}))


def test_verifier_ignores_angle_series_numbers():
    d = good_draft(body="You hit 55.5° at one point [7].")
    problems = verify(d.summary, d.body, d.cited_chunk_ids, data(request()), {7: CHUNK})
    assert any("55.5" in p for p in problems)


# ---- agent loop ---------------------------------------------------------------

def test_agent_returns_verified_draft(gcp, monkeypatch):
    script(monkeypatch, [good_draft()])
    res = main.draft(request())
    assert res.model_version.startswith("agent-")
    assert not res.escalate
    assert [c["id"] for c in res.citations] == [7]


def test_agent_redrafts_with_verifier_feedback(gcp, monkeypatch):
    prompts = script(monkeypatch, [good_draft(body="You reached 131° [7]."), good_draft()])
    res = main.draft(request())
    assert res.model_version.startswith("agent-")
    assert len(prompts) == 2 and "131" in prompts[1] and "rejected" in prompts[1]


def test_agent_falls_back_to_template_when_never_verified(gcp, monkeypatch):
    script(monkeypatch, [good_draft(body="You reached 131° [7].")] * main.MAX_ROUNDS)
    res = main.draft(request())
    assert res.model_version == main.TEMPLATE_VERSION


def test_agent_can_request_more_evidence(gcp, monkeypatch):
    extra = dict(CHUNK, id=8, text="Scaption guidance.")
    calls = []

    def retrieve(q, phase, k=3):
        calls.append((q, phase))
        return [CHUNK] if len(calls) == 1 else [extra]

    monkeypatch.setattr(main, "safe_retrieve", retrieve)
    prompts = script(monkeypatch, [good_draft(additional_queries=["scaption"]), good_draft()])
    main.draft(request())
    assert calls[1] == ("flexion scaption", "phase_2")  # extra searches keep the phase filter
    assert "[8]" in prompts[1]


def test_agent_can_escalate_from_patient_notes(gcp, monkeypatch):
    script(monkeypatch, [good_draft(
        summary="Please contact your PT before your next session.",
        body="You mentioned new numbness in your hand, so please call your PT first [7].",
        escalate=True, escalation_reason="new numbness reported",
    )])
    res = main.draft(request(notes="new numbness in my hand"))
    assert res.escalate and res.escalation_reason == "new numbness reported"


@pytest.mark.parametrize("kw", [{"pain": 8}, {"red_flags": ["peak ROM dropped 20° vs recent average"]}])
def test_rule_escalation_never_calls_llm(gcp, monkeypatch, kw):
    def boom(*a, **k):
        raise AssertionError("LLM must not be called when a clinical threshold is hit")

    monkeypatch.setattr(llm, "generate_json", boom)
    res = main.draft(request(**kw))
    assert res.escalate


def test_llm_error_falls_back_to_template(gcp, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("quota exceeded")

    monkeypatch.setattr(llm, "generate_json", boom)
    assert main.draft(request()).model_version == main.TEMPLATE_VERSION


def test_query_reflects_patient_situation():
    q = main.build_query(request(pain=5, notes="stiff in the morning"))
    assert "flexion" in q and "phase 2" in q and "8 weeks after surgery" in q
    assert "below target" in q and "improving" in q
    assert "moderate pain" in q and "stiff in the morning" in q


def test_without_gcp_uses_template(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    monkeypatch.setattr(main, "safe_retrieve", lambda q, phase, k=3: [])
    assert main.draft(request()).model_version == main.TEMPLATE_VERSION


def test_verifier_allows_rep_and_target_differences():
    d = good_draft(summary="Peak flexion 112° vs your 120° target, 8° short.",
                   body="You did 9 reps, 1 rep short of your goal of 10. "
                        "Guidelines aim for 140 degrees of flexion by week 12 [7].")
    assert verify(d.summary, d.body, d.cited_chunk_ids, data(request()), {7: CHUNK}) == []


def test_prompt_asks_to_lead_with_rom_against_target():
    assert "peak angle against the target angle" in main.SYSTEM_PROMPT


# ---- recording time / recency ---------------------------------------------------

def test_timing_reaches_the_llm():
    d = data(request(timing=TIMING))
    assert d["timing"]["days_since_previous"] == 5
    assert d["timing"]["recorded_at_source"] == "metadata"


def test_verifier_accepts_given_day_count_and_rejects_invented_one():
    req = request(history=[RECENT_POINT], timing=TIMING)
    d = good_draft(body="You reached 112° against your 120° target, 5 days after your last "
                        "session. Guidelines aim for 140 degrees of flexion by week 12 [7].")
    assert verify(d.summary, d.body, d.cited_chunk_ids, data(req), {7: CHUNK}) == []
    d = good_draft(body="You reached 112° against your 120° target, 3 days after your last "
                        "session. Guidelines aim for 140 degrees of flexion by week 12 [7].")
    problems = verify(d.summary, d.body, d.cited_chunk_ids, data(req), {7: CHUNK})
    assert any('number 3 in' in p for p in problems)


def test_verifier_disallows_trend_delta_against_stale_history():
    # 112.4 - 100 = 12 is a legitimate difference only vs a RECENT previous session.
    stale = dict(OLD_POINT, peak_angle_deg=100.0)
    d = good_draft(summary="Peak flexion 112°, up 12° from last time.")
    req = request(history=[stale], timing=dict(TIMING, days_since_previous=None))
    problems = verify(d.summary, d.body, d.cited_chunk_ids, data(req), {7: CHUNK})
    assert any("number 12 in" in p for p in problems)
    # ...and is allowed again once that same session is recent.
    req = request(history=[dict(stale, is_recent=True, days_ago=5)], timing=TIMING)
    assert verify(d.summary, d.body, d.cited_chunk_ids, data(req), {7: CHUNK}) == []


def test_template_and_query_ignore_stale_history():
    req = request(history=[OLD_POINT])
    assert "since last session" not in main.build_query(req)
    res = main.template_draft(req, [])
    assert "first recent recording" in res.body and "less than your last session" not in res.body
    req = request(history=[OLD_POINT, RECENT_POINT])
    assert "improving" in main.build_query(req)  # 112.4 vs recent 104
    assert "more than your last session" in main.template_draft(req, []).body


def test_prompt_has_recency_rule():
    assert "is_recent=false" in main.SYSTEM_PROMPT
    assert "days_since_previous" in main.SYSTEM_PROMPT
