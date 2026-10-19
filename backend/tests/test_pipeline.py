"""Pure-function tests for the pipeline's recency annotation."""

from datetime import UTC, datetime, timedelta

from app.schemas import ProgressPoint
from app.services.pipeline import _annotate_recency, _utc

NOW = datetime(2026, 10, 16, 12, 0, tzinfo=UTC)


def point(days_ago: float, naive: bool = False) -> ProgressPoint:
    t = NOW - timedelta(days=days_ago)
    return ProgressPoint(session_id=1, exercise="flexion", peak_angle_deg=100,
                         recovery_score=None, recorded_at=t.replace(tzinfo=None) if naive else t)


def test_annotate_marks_age_and_window():
    history = [point(40), point(14), point(0.5)]
    _annotate_recency(history, now=NOW, window_days=14)
    assert [(p.days_ago, p.is_recent) for p in history] == [(40, False), (14, True), (0, True)]


def test_annotate_handles_naive_datetimes_and_clock_skew():
    history = [point(3, naive=True), point(-0.001)]  # SQLite naive; slightly in the future
    _annotate_recency(history, now=NOW, window_days=14)
    assert [(p.days_ago, p.is_recent) for p in history] == [(3, True), (0, True)]


def test_utc_normalizes_only_naive():
    aware = datetime(2026, 1, 1, tzinfo=UTC)
    assert _utc(aware) is aware
    assert _utc(aware.replace(tzinfo=None)) == aware
    assert _utc(None) is None


def test_future_sessions_cannot_be_marked_as_recent_history():
    history = [point(-1), point(-10), point(14.01)]
    _annotate_recency(history, now=NOW, window_days=14)
    assert all(p.is_recent is False for p in history)
