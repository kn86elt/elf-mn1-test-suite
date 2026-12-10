"""Minimal deterministic PNG writer/reader (RGB8, opaque, sRGB chunk).

Pillow is deliberately not required. The file bytes depend on the zlib build,
so the manifest records a hash of the decoded pixels in addition to the file
hash; --check compares pixels against a fresh render.
"""

from __future__ import annotations

import struct
import zlib

import numpy as np

SIG = b"\x89PNG\r\n\x1a\n"


def _chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def encode_png(img: np.ndarray) -> bytes:
    h, w, c = img.shape
    assert c == 3 and img.dtype == np.uint8
    raw = np.empty((h, 1 + w * 3), dtype=np.uint8)
    raw[:, 0] = 0  # filter: None
    raw[:, 1:] = img.reshape(h, w * 3)
    return b"".join([
        SIG,
        _chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)),
        _chunk(b"sRGB", b"\x00"),  # perceptual rendering intent
        _chunk(b"IDAT", zlib.compress(raw.tobytes(), 9)),
        _chunk(b"IEND", b""),
    ])


def decode_png(data: bytes) -> np.ndarray:
    """Decode PNGs written by encode_png (RGB8, filter 0 only)."""
    assert data[:8] == SIG, "not a PNG"
    pos, idat = 8, b""
    w = h = None
    while pos < len(data):
        (n,) = struct.unpack(">I", data[pos:pos + 4])
        kind = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + n]
        pos += 12 + n
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert (depth, ctype, interlace) == (8, 2, 0), "unsupported PNG format"
        elif kind == b"IDAT":
            idat += body
    raw = np.frombuffer(zlib.decompress(idat), dtype=np.uint8).reshape(h, 1 + w * 3)
    assert (raw[:, 0] == 0).all(), "unsupported PNG filter"
    return raw[:, 1:].reshape(h, w, 3).copy()
