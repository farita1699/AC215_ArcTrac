from app.services.scoring import compute_recovery_score


def test_full_target_scores_100():
    r = compute_recovery_score(
        peak_angle_deg=120, rep_count=10, target_rom_deg=120, target_reps=10,
        max_rom_deg=140, recent_peaks=[],
    )
    assert r.recovery_score == 100.0
    assert r.red_flags == []


def test_partial_rom_weighted_70_30():
    r = compute_recovery_score(
        peak_angle_deg=60, rep_count=10, target_rom_deg=120, target_reps=10,
        max_rom_deg=None, recent_peaks=[],
    )
    assert r.recovery_score == 65.0  # 0.7*0.5 + 0.3*1.0


def test_protocol_ceiling_is_red_flag():
    r = compute_recovery_score(
        peak_angle_deg=150, rep_count=10, target_rom_deg=120, target_reps=10,
        max_rom_deg=140, recent_peaks=[],
    )
    assert any("ceiling" in f for f in r.red_flags)


def test_sharp_decline_is_red_flag():
    r = compute_recovery_score(
        peak_angle_deg=80, rep_count=10, target_rom_deg=120, target_reps=10,
        max_rom_deg=140, recent_peaks=[110, 115, 112],
    )
    assert any("dropped" in f for f in r.red_flags)
