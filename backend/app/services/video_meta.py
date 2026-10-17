"""Recording timestamp of an uploaded video.

MP4/QuickTime files (every phone recording) carry the recording time in the
`mvhd` box inside `moov`, as seconds since 1904-01-01 UTC. It is parsed here
directly so the backend needs no ffmpeg. If broader container support
(mkv/webm/avi) is ever needed, swap `extract_recorded_at` for an ffprobe
subprocess behind the same signature (`ffprobe -print_format json
-show_format`, field `format.tags.creation_time`).

The embedded time is advisory — cameras with unset clocks write 0 or 1904,
re-encoders write the Unix epoch, and a client can write anything — so
`resolve_recorded_at` applies a trust policy and otherwise falls back to the
upload time. `Session.created_at` (upload time) is never touched and remains
the audit record."""

import struct
from datetime import UTC, datetime, timedelta
from pathlib import Path

_MP4_EPOCH = datetime(1904, 1, 1, tzinfo=UTC)

# Trust policy: accept an embedded time only within these bounds of the upload.
MAX_FUTURE_SKEW = timedelta(minutes=10)
MAX_AGE = timedelta(days=5 * 365)

SOURCE_METADATA = "metadata"  # time came from the video file
SOURCE_UPLOAD = "upload"  # fallback: server time of the upload


def _find_box(f, want: bytes, end: int) -> tuple[int, int] | None:
    """Scan sibling boxes from the current position up to `end`; return the
    payload (start, end) offsets of the first box of type `want`."""
    while f.tell() + 8 <= end:
        pos = f.tell()
        size, box_type = struct.unpack(">I4s", f.read(8))
        header_len = 8
        if size == 1:  # 64-bit largesize follows
            (size,) = struct.unpack(">Q", f.read(8))
            header_len = 16
        elif size == 0:  # box extends to end of file
            size = end - pos
        if size < header_len or pos + size > end:
            return None  # corrupt or truncated
        if box_type == want:
            return pos + header_len, pos + size
        f.seek(pos + size)
    return None


def extract_recorded_at(path: Path) -> datetime | None:
    """mvhd creation time of an MP4/QuickTime file, or None when the file is
    not ISO BMFF, has no moov/mvhd, or records no time (creation_time == 0)."""
    try:
        with Path(path).open("rb") as f:
            file_end = f.seek(0, 2)
            f.seek(0)
            moov = _find_box(f, b"moov", file_end)
            if moov is None:
                return None
            f.seek(moov[0])
            mvhd = _find_box(f, b"mvhd", moov[1])
            if mvhd is None:
                return None
            f.seek(mvhd[0])
            version = f.read(4)[0]  # 1 byte version + 3 bytes flags
            if version == 0:
                (creation,) = struct.unpack(">I", f.read(4))
            elif version == 1:
                (creation,) = struct.unpack(">Q", f.read(8))
            else:
                return None
            if creation == 0:
                return None
            return _MP4_EPOCH + timedelta(seconds=creation)
    except (OSError, IndexError, struct.error, ValueError, OverflowError):
        return None


def resolve_recorded_at(path: Path, upload_time: datetime) -> tuple[datetime, str]:
    """Recording time to store for a new session, with its provenance.

    The embedded time wins only when plausible: after 1970 (unset camera
    clocks yield 1904/1970), at most MAX_FUTURE_SKEW ahead of the upload, and
    at most MAX_AGE before it. Anything else falls back to the upload time."""
    meta = extract_recorded_at(path)
    if (
        meta is not None
        and meta.year >= 1971
        and upload_time - MAX_AGE <= meta <= upload_time + MAX_FUTURE_SKEW
    ):
        return meta, SOURCE_METADATA
    return upload_time, SOURCE_UPLOAD
