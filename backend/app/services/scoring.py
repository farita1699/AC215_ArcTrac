"""Deterministic recovery score (proposal objective 5).

Pure function so it is trivially unit-tested and the agent never has to
"compute" numbers — it only explains numbers we hand it.

Score = 0-100, combining range-of-motion attainment against the plan target and
rep completion. Red flags (ROM above the protocol ceiling, sharp decline vs.
recent sessions) are returned separately so the orchestrator can force an
escalation regardless of what the LLM says."""

from dataclasses import dataclass, field

SCORING_VERSION = "recovery-1.0"


@dataclass
class ScoreResult:
    recovery_score: float
    red_flags: list[str] = field(default_factory=list)


def compute_recovery_score(
    *,
    peak_angle_deg: float,
    rep_count: int,
    target_rom_deg: int | None,
    target_reps: int | None,
    max_rom_deg: int | None,
    recent_peaks: list[float],
    decline_threshold_deg: float = 15.0,
) -> ScoreResult:
    red_flags: list[str] = []

    rom_component = 1.0
    if target_rom_deg:
        rom_component = min(peak_angle_deg / target_rom_deg, 1.0)

    rep_component = 1.0
    if target_reps:
        rep_component = min(rep_count / target_reps, 1.0)

    score = round(100 * (0.7 * rom_component + 0.3 * rep_component), 1)

    if max_rom_deg is not None and peak_angle_deg > max_rom_deg:
        red_flags.append(
            f"peak ROM {peak_angle_deg:.0f}° exceeds protocol ceiling {max_rom_deg}°"
        )
    if recent_peaks:
        baseline = sum(recent_peaks) / len(recent_peaks)
        if baseline - peak_angle_deg >= decline_threshold_deg:
            red_flags.append(
                f"peak ROM dropped {baseline - peak_angle_deg:.0f}° vs recent average"
            )

    return ScoreResult(recovery_score=score, red_flags=red_flags)
