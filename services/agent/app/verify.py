"""Verifier pass for LLM drafts (proposal success criterion):

  * every number in the draft matches the patient's metrics/plan/history, or
    appears in a literature chunk that the same sentence cites;
  * every citation points at a chunk we actually retrieved;
  * at least one claim is cited when literature was available;
  * the most important flagged movement check (every moderate one, else the
    first) is described, and its movement card is cited when one was retrieved.

Returns a list of human-readable problems; empty means the draft passes. The
problems are fed back to the LLM for a redraft."""

import re
from typing import Any

# Inline citations: "[12]", or several ids in one bracket, "[12, 34]" or "[12; 34]"
# (Gemini often groups them; before, a grouped citation read as two invented numbers).
CITE_RE = re.compile(r"\[(\d+(?:\s*[,;]\s*\d+)*)\]")


def inline_citations(text: str) -> list[int]:
    """Every chunk id cited in `text`, in order: "[3] ... [4, 5]" -> [3, 4, 5]."""
    return [int(n) for group in CITE_RE.findall(text) for n in re.findall(r"\d+", group)]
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
# Words showing that a draft describes a movement check (services/cv-pipeline/app/
# movement.py). Deliberately broad: they only confirm the check was addressed.
CHECK_MENTION_RE = {
    "trunk_lean": re.compile(r"\b(lean\w*|trunk|torso|upper body)\b", re.IGNORECASE),
    "shoulder_hiking": re.compile(
        r"\b(shrug\w*|hik\w*|hitch\w*|toward (your|the) ear|shoulder (rose|rising|lifted|went up))",
        re.IGNORECASE),
    "bent_elbow": re.compile(r"\belbow", re.IGNORECASE),
    "uneven_reps": re.compile(r"\b(uneven|inconsistent|var(ied|y|ies)|later rep\w*|fad\w*|"
                              r"tired|fatigue|lower than)", re.IGNORECASE),
    "fast_lowering": re.compile(r"\b(lower\w*|drop\w*|came down|coming down)", re.IGNORECASE),
}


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


def movement_problems(text: str, patient_data: dict, chunks: dict[int, dict],
                      cited: set[int]) -> list[str]:
    """The most important flagged movement check must be described, citing its
    card if one was retrieved. Not every flag is required: five sentences
    cannot always cover all of them."""
    movement = (patient_data.get("current") or {}).get("movement") or {}
    flagged = [c for c in movement.get("checks", []) if c.get("status") == "flagged"]
    required = [c for c in flagged if c.get("severity") == "moderate"] or flagged[:1]
    problems = []
    for c in required:
        name = c.get("check", "")
        rx = CHECK_MENTION_RE.get(name)
        if rx and not rx.search(text):
            problems.append(f"describe the flagged movement check {name} from current.movement "
                            "as a plain observation")
        cards = sorted(cid for cid, ch in chunks.items() if ch.get("source_id") == f"card_{name}")
        if cards and not set(cards) & cited:
            problems.append(f"give the coaching cue from movement card [{cards[0]}] for {name} "
                            "and cite it")
    return problems


def verify(
    summary: str, body: str, cited_ids: list[int], patient_data: dict, chunks: dict[int, dict]
) -> list[str]:
    problems: list[str] = []
    patient_nums = numbers_in(patient_data) | derived_numbers(patient_data) | ALWAYS_ALLOWED

    # --- citations point at retrieved chunks ---
    inline = set(inline_citations(summary + " " + body))
    for cid in sorted(inline | set(cited_ids)):
        if cid not in chunks:
            problems.append(f"citation [{cid}] is not one of the provided sources")
    if chunks and not inline:
        problems.append("no claim cites a source; add [id] markers after guideline-based claims")
    problems += movement_problems(summary + " " + body, patient_data, chunks, inline)

    # --- every number is grounded ---
    for sentence in SENTENCE_RE.split(summary) + SENTENCE_RE.split(body):
        cited_here = set(inline_citations(sentence))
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
