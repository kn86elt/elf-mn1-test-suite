"""PCM16 little-endian WAV writer/reader with fixed quantisation."""

from __future__ import annotations

import struct

import numpy as np

FULL_SCALE = 32767  # +1.0 -> +32767, -1.0 -> -32767 (symmetric)


def quantize(x: np.ndarray) -> np.ndarray:
    """float64 -> int16: scale by 32767, round half to even, saturate."""
    q = np.rint(np.asarray(x, dtype=np.float64) * FULL_SCALE)
    return np.clip(q, -32768, 32767).astype("<i2")


def encode_wav(pcm: np.ndarray, sample_rate: int) -> bytes:
    """pcm: (n, channels) int16."""
    pcm = np.ascontiguousarray(pcm, dtype="<i2")
    n, ch = pcm.shape
    data = pcm.tobytes()
    block = ch * 2
    fmt = struct.pack("<HHIIHH", 1, ch, sample_rate, sample_rate * block, block, 16)
    return b"".join([
        b"RIFF", struct.pack("<I", 4 + 8 + len(fmt) + 8 + len(data)), b"WAVE",
        b"fmt ", struct.pack("<I", len(fmt)), fmt,
        b"data", struct.pack("<I", len(data)), data,
    ])


def decode_wav(data: bytes):
    """Returns (pcm int16 (n, ch), sample_rate, info dict). Strict PCM16 only."""
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE", "not a WAVE file"
    (riff_size,) = struct.unpack("<I", data[4:8])
    assert riff_size == len(data) - 8, "RIFF size mismatch"
    pos, fmt, pcm = 12, None, None
    while pos < len(data):
        kind = data[pos:pos + 4]
        (n,) = struct.unpack("<I", data[pos + 4:pos + 8])
        body = data[pos + 8:pos + 8 + n]
        pos += 8 + n + (n & 1)
        if kind == b"fmt ":
            fmt = struct.unpack("<HHIIHH", body[:16])
        elif kind == b"data":
            pcm = body
    assert fmt is not None and pcm is not None, "missing fmt/data chunk"
    tag, ch, rate, byte_rate, block, bits = fmt
    assert tag == 1 and bits == 16 and block == 2 * ch and byte_rate == rate * block, f"unsupported fmt {fmt}"
    arr = np.frombuffer(pcm, dtype="<i2").reshape(-1, ch)
    return arr, rate, {"channels": ch, "sampleRate": rate, "bitsPerSample": bits}
