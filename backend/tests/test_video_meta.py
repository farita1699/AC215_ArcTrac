"""video_meta: mvhd parsing and the trust policy, on synthetic MP4 bytes."""

import struct
from datetime import UTC, datetime, timedelta

from app.services.video_meta import (
    MAX_FUTURE_SKEW,
    SOURCE_METADATA,
    SOURCE_UPLOAD,
    extract_recorded_at,
    resolve_recorded_at,
)

MP4_EPOCH = datetime(1904, 1, 1, tzinfo=UTC)
UPLOAD = datetime(2026, 10, 16, 12, 0, tzinfo=UTC)


def box(box_type: bytes, payload: bytes, *, largesize: bool = False) -> bytes:
    if largesize:
        return struct.pack(">I4sQ", 1, box_type, 16 + len(payload)) + payload
    return struct.pack(">I4s", 8 + len(payload), box_type) + payload


def mvhd_v0(creation: int) -> bytes:
    # version 0: creation, modification, timescale, duration as uint32
    return box(b"mvhd", b"\x00\x00\x00\x00" + struct.pack(">IIII", creation, creation, 600, 0))


def mvhd_v1(creation: int) -> bytes:
    # version 1: creation and modification as uint64
    return box(b"mvhd", b"\x01\x00\x00\x00" + struct.pack(">QQIQ", creation, creation, 600, 0))


def mp4(recorded: datetime | None, *, version: int = 0, mdat_first: bool = False) -> bytes:
    secs = int((recorded - MP4_EPOCH).total_seconds()) if recorded else 0
    mvhd = mvhd_v1(secs) if version == 1 else mvhd_v0(secs)
    parts = [box(b"ftyp", b"isom\x00\x00\x02\x00isomiso2"), box(b"moov", mvhd)]
    mdat = box(b"mdat", b"\x00" * 32)
    parts.insert(1, mdat) if mdat_first else parts.append(mdat)
    return b"".join(parts)


def write(tmp_path, data: bytes):
    p = tmp_path / "clip.mp4"
    p.write_bytes(data)
    return p


def test_extracts_v0_creation_time(tmp_path):
    rec = datetime(2026, 10, 12, 9, 30, tzinfo=UTC)
    assert extract_recorded_at(write(tmp_path, mp4(rec))) == rec


def test_extracts_v1_and_largesize_moov(tmp_path):
    rec = datetime(2026, 10, 12, 9, 30, tzinfo=UTC)
    assert extract_recorded_at(write(tmp_path, mp4(rec, version=1))) == rec
    data = box(b"ftyp", b"isom") + box(b"moov", mvhd_v0(int((rec - MP4_EPOCH).total_seconds())), largesize=True)
    assert extract_recorded_at(write(tmp_path, data)) == rec


def test_mdat_before_moov(tmp_path):
    rec = datetime(2026, 10, 12, 9, 30, tzinfo=UTC)
    assert extract_recorded_at(write(tmp_path, mp4(rec, mdat_first=True))) == rec


def test_creation_time_zero_is_absent(tmp_path):
    assert extract_recorded_at(write(tmp_path, mp4(None))) is None


def test_junk_truncated_and_missing_files(tmp_path):
    assert extract_recorded_at(write(tmp_path, b"x")) is None
    assert extract_recorded_at(write(tmp_path, mp4(UPLOAD)[:20])) is None
    assert extract_recorded_at(tmp_path / "nope.mp4") is None


def test_resolve_accepts_plausible_metadata(tmp_path):
    rec = UPLOAD - timedelta(days=3)
    assert resolve_recorded_at(write(tmp_path, mp4(rec)), UPLOAD) == (rec, SOURCE_METADATA)


def test_resolve_falls_back_on_junk_future_and_ancient(tmp_path):
    assert resolve_recorded_at(write(tmp_path, b"x"), UPLOAD) == (UPLOAD, SOURCE_UPLOAD)
    future = UPLOAD + MAX_FUTURE_SKEW + timedelta(hours=1)
    assert resolve_recorded_at(write(tmp_path, mp4(future)), UPLOAD) == (UPLOAD, SOURCE_UPLOAD)
    ancient = datetime(1999, 1, 1, tzinfo=UTC)
    assert resolve_recorded_at(write(tmp_path, mp4(ancient)), UPLOAD) == (UPLOAD, SOURCE_UPLOAD)


def test_resolve_tolerates_small_clock_skew(tmp_path):
    rec = UPLOAD + timedelta(minutes=5)
    assert resolve_recorded_at(write(tmp_path, mp4(rec)), UPLOAD) == (rec, SOURCE_METADATA)
