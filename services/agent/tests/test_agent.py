"""Agent loop + verifier tests. No GCP or database needed: retrieval and the
Gemini call are monkeypatched."""

from pathlib import Path

import pytest

from app import ingest, llm, main, rag, sync
from app.main import Draft, RecommendRequest
from app.verify import verify

CHUNK = {
    "id": 7,
    "source_id": "thigpen2016",
    "title": "ASSET consensus",
    "section": "Phase 2",
    "text": "Typical goals by week 12 are forward flexion to 140 degrees, with pain below 4 out of 10.",
}


def request(pain=2, notes=None, red_flags=None, history=None, timing=None,
            movement=None) -> RecommendRequest:
    raw = {"red_flags": red_flags or [], "angle_series": [1.0, 55.5, 99.9]}
    if movement is not None:
        raw["movement"] = movement
    return RecommendRequest(
        patient={"id": 1, "display_name": "Demo", "medical_history": "8 weeks post-op"},
        plan={"id": 1, "exercise": "flexion", "phase": "phase_2", "target_rom_deg": 120,
              "target_reps": 10, "max_rom_deg": 140},
        current={"peak_angle_deg": 112.4, "mean_angle_deg": 60.0, "rep_count": 9,
                 "quality_score": 0.95, "quality_passed": True, "recovery_score": 92.6,
                 "raw": raw},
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


@pytest.fixture(autouse=True)
def no_cards(monkeypatch):
    """No database in tests: movement-card lookup finds nothing unless a test says so."""
    monkeypatch.setattr(rag, "cards", lambda checks: [])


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
        escalation_category="new_neurological_symptom",
        escalation_evidence="new numbness in my hand",
    )])
    res = main.draft(request(notes="new numbness in my hand"))
    assert res.escalate and "new numbness in my hand" in res.escalation_reason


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


@pytest.mark.parametrize("notes", [
    "Mild soreness after exercise, unchanged.",
    "No numbness or swelling.",
    "The swelling from last week has resolved.",
    None,
])
def test_ungrounded_llm_escalation_is_rejected_and_redrafted(gcp, monkeypatch, notes):
    prompts = script(monkeypatch, [good_draft(
        escalate=True, escalation_reason="below target could indicate a problem",
        escalation_category="severe_or_worsening_pain",
        escalation_evidence="severe pain",  # not actually reported
    ), good_draft()])
    result = main.draft(request(notes=notes))
    assert not result.escalate
    assert len(prompts) == 2
    assert "exact quote" in prompts[1]


def test_old_symptoms_are_not_presented_as_current(gcp, monkeypatch):
    req = request(notes="Doing better, no symptoms now")
    req.health_updates.append({"pain_score": 8, "notes": "new numbness last week"})
    script(monkeypatch, [good_draft()])
    result = main.draft(req)
    assert not result.escalate
    patient = main.patient_data(req)
    assert patient["latest_health_update"]["pain_score"] == 2
    assert "new numbness" not in str(patient)
    assert patient["previous_health_updates_for_trend_only"][0]["pain_score"] == 8


def test_escalation_cannot_be_grounded_in_literature_or_medical_history(gcp, monkeypatch):
    req = request(notes="Mild stiffness")
    req.patient["medical_history"] = "new numbness before surgery"
    script(monkeypatch, [good_draft(
        escalate=True, escalation_reason="numbness", escalation_category="new_neurological_symptom",
        escalation_evidence="new numbness before surgery",
    ), good_draft()])
    assert not main.draft(req).escalate


def test_escalation_withholds_model_exercise_advice(gcp, monkeypatch):
    script(monkeypatch, [good_draft(
        escalate=True, escalation_reason="new numbness", escalation_category="new_neurological_symptom",
        escalation_evidence="new numbness", body="Continue exercising [7].",
    )])
    result = main.draft(request(notes="new numbness in my hand"))
    assert result.escalate
    assert "Continue exercising" not in result.body
    assert result.provenance["escalation_evidence"] == "new numbness"


def test_grounded_symptom_does_not_require_a_literature_citation(gcp, monkeypatch):
    script(monkeypatch, [good_draft(
        escalate=True, escalation_reason="new numbness", escalation_category="new_neurological_symptom",
        escalation_evidence="new numbness", cited_chunk_ids=[], body="Call your PT.",
    )])
    assert main.draft(request(notes="new numbness in my hand")).escalate


def test_report_keeps_the_actual_retrieved_evidence(gcp, monkeypatch):
    script(monkeypatch, [good_draft()])
    result = main.draft(request())
    assert result.provenance["retrieved_chunks"][0]["text"] == CHUNK["text"]
    assert len(result.provenance["evidence_sha256"]) == 64
    assert len(result.citations[0]["content_sha256"]) == 64


def test_hard_threshold_does_not_wait_for_retrieval(gcp, monkeypatch):
    def unavailable(*args, **kwargs):
        raise AssertionError("Must not retrieve when hard threshold is hit")
    monkeypatch.setattr(main, "safe_retrieve", unavailable)
    assert main.draft(request(pain=7)).escalate


def test_prompt_distinguishes_negated_resolved_and_mild_symptoms():
    for requirement in ("negated/resolved", "mild stable soreness", "not a red flag",
                        "Do not invent", "latest_health_update"):
        assert requirement in main.SYSTEM_PROMPT


# ---- movement checks (services/cv-pipeline/app/movement.py) --------------------

MOVEMENT = {"side": "right", "camera_view": "side", "checks": [
    {"check": "trunk_lean", "status": "flagged", "value": 14, "threshold": 10, "unit": "deg",
     "severity": "mild", "reps": [2, 3], "detail": "backward"},
    {"check": "shoulder_hiking", "status": "not_assessed",
     "reason": "needs a recording facing the camera"},
    {"check": "bent_elbow", "status": "flagged", "value": 55, "threshold": 30, "unit": "deg",
     "severity": "moderate", "reps": list(range(1, 10))},
    {"check": "uneven_reps", "status": "ok", "value": 6, "threshold": 20, "unit": "deg"},
]}


def test_movement_checks_reach_the_llm():
    req = request(movement=MOVEMENT)
    assert data(req)["current"]["movement"] == MOVEMENT
    assert '"trunk_lean"' in main.build_prompt(data(req), {7: CHUNK}, [])
    assert "current.movement" in main.SYSTEM_PROMPT
    assert "never escalate because of them" in main.SYSTEM_PROMPT
    # Each value's meaning is spelled out (Gemini once wrote "elbow bent to 55°" for a 55° bend).
    for check in main.CHECK_QUERIES:
        assert f"{check} = " in main.SYSTEM_PROMPT


def test_sessions_without_movement_checks_are_unchanged():
    assert "movement" not in data(request())["current"]
    assert "movement" not in data(request(movement={"checks": []}))["current"]
    assert main.movement_queries(request()) == []


def test_verifier_accepts_numbers_from_movement_checks():
    req = request(movement=MOVEMENT)
    body = ("You reached 112° against your 120° target with 9 reps. Your elbow was bent by "
            "about 55° and your trunk leaned backward by up to 14° on repetitions 2 and 3. "
            "Guidelines aim for 140 degrees of flexion by week 12 [7].")
    assert verify("Peak flexion 112° of 120°.", body, [7], data(req), {7: CHUNK}) == []
    invented = body.replace("14°", "19°")
    assert verify("Peak flexion 112° of 120°.", invented, [7], data(req), {7: CHUNK})


def test_flagged_checks_get_their_own_search_most_severe_first():
    queries = main.movement_queries(request(movement=MOVEMENT))
    assert len(queries) == 2
    assert "elbow straight" in queries[0]  # moderate before mild
    assert "leaning the trunk" in queries[1]
    assert all(q.startswith("flexion exercise") for q in queries)


def test_draft_retrieves_for_flagged_checks(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    seen: list[tuple[str, int]] = []

    def retrieve(q, phase, k=3):
        seen.append((q, k))
        return [dict(CHUNK, id=len(seen))]  # a new chunk per search

    monkeypatch.setattr(main, "safe_retrieve", retrieve)
    result = main.draft(request(movement=MOVEMENT))
    assert len(seen) == 3  # situation query + one per flagged check
    assert [k for _, k in seen[1:]] == [main.MOVEMENT_K] * 2
    assert len(result.provenance["retrieved_chunks"]) == 3


def test_template_states_flagged_checks_only(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    monkeypatch.setattr(main, "safe_retrieve", lambda q, phase, k=3: [])
    body = main.draft(request(movement=MOVEMENT)).body
    assert "your elbow was bent by about 55° at the top of the movement on every repetition" in body
    assert "your trunk leaned backward on repetitions 2 and 3 (up to 14°" in body
    assert body.index("elbow") < body.index("trunk")  # most severe first
    assert "shoulder rose" not in body and "uneven" not in body
    assert "Follow your PT's prescribed limits" in body


def test_single_rep_session_does_not_name_the_rep():
    check = {"check": "bent_elbow", "status": "flagged", "value": 55, "reps": [1]}
    assert main.describe_check(check, rep_count=1) == (
        "your elbow was bent by about 55° at the top of the movement")
    assert main.describe_check(check, rep_count=4).endswith("on repetition 1")


def test_movement_checks_never_escalate_on_their_own(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    monkeypatch.setattr(main, "safe_retrieve", lambda q, phase, k=3: [])
    assert not main.draft(request(movement=MOVEMENT)).escalate


# ---- movement cards (data/literature/movement_cards) ---------------------------

CARDS_DIR = Path(__file__).resolve().parents[3] / "data" / "literature" / "movement_cards"


def card_chunk(check: str, cid: int) -> dict:
    return {"id": cid, "source_id": rag.card_id(check), "chunk_index": 0, "section": check,
            "title": f"ArcTrac movement card: {check} (team draft, pending PT review)",
            "text": f"What it is: {check}. Coaching cue (ArcTrac team): cue for {check}. "
                    "Tell your PT if: it hurts."}


def fake_cards(checks):
    return [card_chunk(c, 100 + i) for i, c in enumerate(checks)]


def test_every_movement_check_has_a_valid_one_chunk_card():
    for check in main.CHECK_QUERIES:
        meta, body = ingest.parse_markdown(CARDS_DIR / f"{check}.md")
        tags, errors = sync.validate(meta)
        assert errors == [], (check, errors)
        assert meta["source_id"] == rag.card_id(check) and meta["check"] == check
        assert meta["title"].startswith("ArcTrac movement card:")
        assert tags["intervention_type"] == rag.CARD_TYPE
        assert tags["evidence_level"] == "team_guidance"
        chunks = ingest.chunk_markdown(meta["source_id"], meta["title"], body)
        assert len(chunks) == 1  # one lookup returns the whole card
        assert main.card_cue({"text": chunks[0].text})


def test_similarity_search_never_returns_cards():
    where, params = rag.search_filter("phase_2")
    assert "intervention_type IS DISTINCT FROM :card_type" in where
    assert params == {"card_type": rag.CARD_TYPE, "phase": "phase_2"}
    where, _ = rag.search_filter(None)
    assert ":card_type" in where and "nonsurgical" in where


def test_cards_follow_the_order_of_the_checks():
    rows = [{"source_id": "card_trunk_lean", "chunk_index": 0},
            {"source_id": "card_bent_elbow", "chunk_index": 0}]
    ordered = rag.order_cards(rows, ["bent_elbow", "trunk_lean"])
    assert [r["source_id"] for r in ordered] == ["card_bent_elbow", "card_trunk_lean"]


CARD_BODY = ("You reached 112° against your 120° target with 9 reps. Your elbow was bent at the "
             "top; use the arm position your PT showed you [100]. Guidelines aim for 140 degrees "
             "of flexion by week 12 [7].")


def test_flagged_checks_bring_their_cards_first(gcp, monkeypatch):
    asked = []

    def cards(checks):
        asked.append(checks)
        return fake_cards(checks)

    monkeypatch.setattr(rag, "cards", cards)
    prompts = script(monkeypatch, [good_draft(body=CARD_BODY, cited_chunk_ids=[100, 7])])
    result = main.draft(request(movement=MOVEMENT))
    assert asked == [["bent_elbow", "trunk_lean"]]  # moderate first
    assert prompts[0].index("[100] ArcTrac movement card") < prompts[0].index("[7] ASSET")
    assert result.model_version.startswith(main.AGENT_VERSION)
    assert "card_bent_elbow" in [c["source_id"] for c in result.citations]


def test_no_flags_no_card_lookup(gcp, monkeypatch):
    asked = []
    monkeypatch.setattr(rag, "cards", lambda checks: asked.append(checks) or [])
    script(monkeypatch, [good_draft()])
    main.draft(request())
    assert asked == []


def test_verifier_requires_the_top_check_and_its_card():
    req = request(movement=MOVEMENT)
    chunks = {7: CHUNK, 100: card_chunk("bent_elbow", 100)}
    summary = "Peak flexion 112° of 120°."
    assert verify(summary, CARD_BODY, [7, 100], data(req), chunks) == []
    no_card = verify(summary, CARD_BODY.replace(" [100]", ""), [7], data(req), chunks)
    assert any("movement card [100]" in p for p in no_card)
    silent = "You reached 112° against your 120° target with 9 reps. Keep going [7]."
    assert any("bent_elbow" in p for p in verify(summary, silent, [7], data(req), {7: CHUNK}))
    # Only mild flags: the first one is required.
    mild = request(movement={"checks": [MOVEMENT["checks"][0]]})
    assert any("trunk_lean" in p for p in verify(summary, silent, [7], data(mild), {7: CHUNK}))
    assert verify(summary, silent, [7], data(request()), {7: CHUNK}) == []


def test_prompt_takes_cues_only_from_cards():
    for rule in ("ArcTrac movement card", "cite the card", "Give no technique cue that is not on a card",
                 "never call them a study"):
        assert rule in main.SYSTEM_PROMPT


def test_template_gives_the_top_cards_cue(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    monkeypatch.setattr(main, "safe_retrieve", lambda q, phase, k=3: [])
    monkeypatch.setattr(rag, "cards", fake_cards)
    result = main.draft(request(movement=MOVEMENT))
    assert "Tip from your care team: Cue for bent_elbow." in result.body
    assert "cue for trunk_lean" not in result.body.lower()  # only the most severe
    assert [c["source_id"] for c in result.citations] == ["card_bent_elbow", "card_trunk_lean"]


def test_card_cue_reads_real_card_text():
    meta, body = ingest.parse_markdown(CARDS_DIR / "shoulder_hiking.md")
    text_ = ingest.chunk_markdown(meta["source_id"], meta["title"], body)[0].text
    assert main.card_cue({"text": text_}) == (
        "keep both shoulders level and relaxed, and lift only as high as you can without "
        "the shoulder rising.")


# ---- service issues: tell the patient when a cloud service failed ----------------

def test_llm_failure_is_reported_as_a_service_issue(gcp, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("429 RESOURCE_EXHAUSTED")

    monkeypatch.setattr(llm, "generate_json", boom)
    result = main.draft(request())
    assert result.model_version == main.TEMPLATE_VERSION
    assert result.service_issues == [{"service": "llm", "detail": "429 RESOURCE_EXHAUSTED"}]


def test_search_and_ranking_failures_are_reported_once(monkeypatch):
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)
    calls = []

    def retrieve(query, k=5, protocol_phase=None):
        calls.append(query)
        if len(calls) == 1:
            raise RuntimeError("embedding service down")
        return [dict(CHUNK)]  # no rerank_score: ranking fell back

    monkeypatch.setattr(rag, "retrieve", retrieve)
    monkeypatch.setattr(rag, "reranker_id", lambda: "vertex:test")
    result = main.draft(request(movement=MOVEMENT))  # 1 situation + 2 movement searches
    assert [i["service"] for i in result.service_issues] == ["literature_search", "reranking"]


def test_no_service_issues_when_everything_works_or_offline(gcp, monkeypatch):
    script(monkeypatch, [good_draft()])
    assert main.draft(request()).service_issues == []
    monkeypatch.delenv("GOOGLE_CLOUD_PROJECT", raising=False)  # offline template mode
    assert main.draft(request()).service_issues == []


def test_service_issues_do_not_leak_between_requests(gcp, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("down")

    monkeypatch.setattr(llm, "generate_json", boom)
    assert main.draft(request()).service_issues
    script(monkeypatch, [good_draft()])
    assert main.draft(request()).service_issues == []
    main.note_issue("llm", "outside a request")  # no collector active: ignored, no error


@pytest.mark.parametrize(("raw", "short"), [
    ("404 NOT_FOUND. {'error': {'code': 404, 'message': 'Publisher model `projects/arctrac/...`'}}",
     "404 NOT_FOUND."),
    ("429 RESOURCE_EXHAUSTED. {'error': {'code': 429}}", "429 RESOURCE_EXHAUSTED."),
    ("403 Client Error: Forbidden for url: https://discoveryengine.googleapis.com/v1/projects/arctrac/x",
     "403 Client Error: Forbidden"),
])
def test_service_issue_detail_is_short_and_hides_the_project(raw, short):
    assert main.short_detail(raw) == short


# ---- grouped citations: "[7, 8]" is two citations, not two invented numbers ---------

CHUNK_8 = {"id": 8, "source_id": "norberg2023", "title": "Norberg protocol", "section": "p. 1",
           "text": "Wear the sling for 6 weeks, including while sleeping."}


def test_inline_citations_split_grouped_ids_in_order():
    from app.verify import inline_citations
    assert inline_citations("a [3] b [4, 5] c [6;7] d [8 ,9]") == [3, 4, 5, 6, 7, 8, 9]
    assert inline_citations("no [a] or [1-3] or [ ] here") == []


@pytest.mark.parametrize("group", ["[7, 8]", "[7,8]", "[7; 8]", "[7] [8]"])
def test_verifier_accepts_grouped_citations(group):
    body = (f"You reached 112° against your 120° target with 9 reps. Guidelines aim for "
            f"140 degrees of flexion by week 12 and a sling for 6 weeks {group}.")
    assert verify("Peak flexion 112° of 120°.", body, [], data(request()), {7: CHUNK, 8: CHUNK_8}) == []


def test_verifier_still_flags_unknown_ids_inside_a_group():
    body = "You reached 112° against your 120° target. Guidelines aim for 140 degrees [7, 99]."
    problems = verify("Peak 112° of 120°.", body, [], data(request()), {7: CHUNK})
    assert problems == ["citation [99] is not one of the provided sources"]


def test_grouped_citations_reach_the_citation_list(gcp, monkeypatch):
    monkeypatch.setattr(main, "safe_retrieve", lambda q, phase, k=3: [CHUNK, CHUNK_8])
    script(monkeypatch, [good_draft(
        body="You reached 112° against your 120° target with 9 reps. Aim for 140 degrees "
             "by week 12 and wear the sling for 6 weeks [7, 8].",
        cited_chunk_ids=[])])
    result = main.draft(request())
    assert result.model_version.startswith(main.AGENT_VERSION)
    assert result.provenance["agent_rounds"] == 1  # passed on the first draft
    assert [c["id"] for c in result.citations] == [7, 8]
