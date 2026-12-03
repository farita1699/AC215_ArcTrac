"""pose.py helpers that need no model or video."""

import math

import pytest

from app import pose


@pytest.mark.parametrize(("reported", "used"), [
    (30.0, 30.0), (29.97, 29.97), (24.0, 24.0), (60.0, 60.0), (5.0, 5.0), (120.0, 120.0),
    (0.0, 30.0),      # no frame rate in the file
    (1000.0, 30.0),   # a browser WebM: OpenCV reports the container's time base
    (90000.0, 30.0),
    (-1.0, 30.0),
    (math.nan, 30.0),
    (math.inf, 30.0),
])
def test_frame_rate_falls_back_when_the_file_reports_nonsense(reported, used):
    assert pose.frame_rate(reported) == used
