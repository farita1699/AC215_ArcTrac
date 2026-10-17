"""Verifier pass for LLM drafts (proposal success criterion):

  * every number in the draft matches the patient's metrics/plan/history, or
    appears in a literature chunk that the same sentence cites;
  * every citation points at a chunk we actually retrieved;
  * at least one claim is cited when literature was available.

Returns a list of human-readable problems; empty means the draft passes. The
problems are fed back to the LLM for a redraft."""

import re
from typing import Any

CITE_RE = re.compile(r"\[(\d+)\]")
# Numbers as written in prose: not part of a word/identifier ("phase_2" is skipped
# here but its 2 still lands in the allowed set via the looser ALLOWED_NUM_RE).
DRAFT_NUM_RE = re.compile(r"(?<![\w.])\d+(?:\.\d+)?")
ALLOWED_NUM_RE = re.compile(r"\d+(?:\.\d+)?")
SENTENCE_RE = re.compile(r"(?<=[.!?])\s+")
# Scale denominators ("4/10", "/100") are always fine.
ALWAYS_ALLOWED = {10.0, 100.0}
# Fields whose numbers are not clinical facts the draft may repeat.
SKIP_KEYS = {"id", "session_id", "angle_series", "quality_score", "quality_passed"}
TOLERANCE = 0.5  # 112.3° may be written as 112°


def numbers_in(value: Any, key: str = "") -> set[float]:
    """All numbers in a nested request structure, skipping ids and timestamps."""
    if key in SKIP_KEYS or key.endswith("_at"):
        return set()
    if isinstance(value, bool) or value is None:
        return set()
    if isinstance(value, int | float):
        return {float(value)}
    if isinstance(value, str):
        return {float(n) for n in ALLOWED_NUM_RE.findall(value)}
    if isinstance(value, dict):
        return set().union(*(numbers_in(v, k) for k, v in value.items()))
    if isinstance(value, list):
        return set().union(*(numbers_in(v, key) for v in value))
    return set()


def derived_numbers(patient_data: dict) -> set[float]:
    """Simple differences the draft may legitimately state ("8° more than last
    time", "22° below your target", "1 rep short of your goal")."""
    cur = patient_data.get("current") or {}
    plan = patient_data.get("plan") or {}
    history = patient_data.get("history") or []
    peak = cur.get("peak_angle_deg")
    reps = cur.get("rep_count")
    out: set[float] = set()
    # "The previous session" is the latest in-window one (is_recent is set by the
    # backend; absent on old payloads, where every point counts). With no recent
    # history there is no legitimate trend delta, so none is allowed.
    recent = [p for p in history if p.get("is_recent") is not False]
    if peak is not None and recent:
        out.add(round(abs(peak - recent[-1]["peak_angle_deg"])))
    if peak is not None and plan.get("target_rom_deg"):
        out.add(round(abs(plan["target_rom_deg"] - peak)))
    if reps is not None and plan.get("target_reps"):
        out.add(abs(plan["target_reps"] - reps))
    return {float(x) for x in out}


def _matches(x: float, allowed: set[float]) -> bool:
    return any(abs(x - a) <= TOLERANCE for a in allowed)


def verify(
    summary: str, body: str, cited_ids: list[int], patient_data: dict, chunks: dict[int, dict]
) -> list[str]:
    problems: list[str] = []
    patient_nums = numbers_in(patient_data) | derived_numbers(patient_data) | ALWAYS_ALLOWED

    # --- citations point at retrieved chunks ---
    inline = {int(i) for i in CITE_RE.findall(summary + " " + body)}
    for cid in sorted(inline | set(cited_ids)):
        if cid not in chunks:
            problems.append(f"citation [{cid}] is not one of the provided sources")
    if chunks and not inline:
        problems.append("no claim cites a source; add [id] markers after guideline-based claims")

    # --- every number is grounded ---
    for sentence in SENTENCE_RE.split(summary) + SENTENCE_RE.split(body):
        cited_here = {int(i) for i in CITE_RE.findall(sentence)}
        source_nums = set().union(
            *(numbers_in(chunks[c]["text"]) for c in cited_here if c in chunks)
        )
        for raw in DRAFT_NUM_RE.findall(CITE_RE.sub("", sentence)):
            x = float(raw)
            if _matches(x, patient_nums) or _matches(x, source_nums):
                continue
            problems.append(
                f"number {raw} in \"{sentence.strip()[:120]}\" does not match the patient's "
                "data or a source cited in that sentence"
            )
    return problems
