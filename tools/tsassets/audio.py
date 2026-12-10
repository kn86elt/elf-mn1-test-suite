"""PCM signal synthesis from shared/specs/audio-signals.json.

All computation is float64; quantisation happens once in wavio.quantize.
Algorithms (see docs/wiki/10-Pattern-Algorithms.md):
  tone   x[n] = A sin(2 pi f n / fs), phase 0 at segment start
  sweep  phase(t) = 2 pi f0 (exp(k t) - 1) / k, k = ln(f1/f0) / T
  noise  SplitMix64 uniform white -> FFT band mask (flat or 1/sqrt(f)) -> peak normalised
  burst  sine * symmetric Hann window, no extra fade
  pan    equal power: theta = (pan + 1) pi / 4, L = cos(theta) x, R = sin(theta) x
Fades are half-Hann ramps of fadeMs at both ends of every tone/noise/sweep.
"""

from __future__ import annotations

import math

import numpy as np

from .spec import load_json

MASK64 = (1 << 64) - 1


def db_to_amp(db: float) -> float:
    return 10.0 ** (db / 20.0)


def splitmix64_uniform(seed: int, n: int) -> np.ndarray:
    """n uniform doubles in [0, 1) from SplitMix64 (top 53 bits)."""
    out = np.empty(n, dtype=np.float64)
    state = seed & MASK64
    for i in range(n):
        state = (state + 0x9E3779B97F4A7C15) & MASK64
        z = state
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK64
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK64
        z ^= z >> 31
        out[i] = (z >> 11) * (1.0 / (1 << 53))
    return out


def _n(dur: float, fs: int) -> int:
    return int(round(dur * fs))


def _fade(x: np.ndarray, fade_n: int) -> np.ndarray:
    if fade_n <= 0:
        return x
    fade_n = min(fade_n, len(x) // 2)
    ramp = 0.5 - 0.5 * np.cos(np.pi * (np.arange(fade_n) + 0.5) / fade_n)
    y = x.copy()
    y[:fade_n] *= ramp
    y[len(y) - fade_n:] *= ramp[::-1]
    return y


def _band_noise(seed: int, n: int, fs: int, band, color: str) -> np.ndarray:
    white = 2.0 * splitmix64_uniform(seed, n) - 1.0
    spec = np.fft.rfft(white)
    f = np.fft.rfftfreq(n, 1.0 / fs)
    mask = (f >= band[0]) & (f <= band[1])
    gain = np.zeros_like(f)
    if color == "pink":
        gain[mask] = 1.0 / np.sqrt(f[mask])
    elif color == "white":
        gain[mask] = 1.0
    else:
        raise ValueError(f"unknown noise color {color}")
    y = np.fft.irfft(spec * gain, n)
    return y / np.max(np.abs(y))


def _mono(seg: dict, fs: int, defaults: dict) -> np.ndarray:
    kind = seg["type"]
    peak = db_to_amp(seg.get("peakDbfs", defaults["peakDbfs"]))
    fade_n = _n(seg.get("fadeMs", defaults["fadeMs"]) / 1000.0, fs)
    if kind == "tone":
        n = _n(seg["dur"], fs)
        s = np.sin(2.0 * np.pi * seg["freq"] * np.arange(n) / fs)
        if "clip" in seg:
            c = float(seg["clip"])
            shaped = np.clip(s, -c, c) / c
            target_rms = db_to_amp(seg["rmsMatchPeakDbfs"]) * math.sqrt(np.mean(s * s))
            x = shaped * (target_rms / math.sqrt(np.mean(shaped * shaped)))
        else:
            x = peak * s
        return _fade(x, fade_n)
    if kind == "sweep":
        n = _n(seg["dur"], fs)
        t = np.arange(n) / fs
        k = math.log(seg["f1"] / seg["f0"]) / seg["dur"]
        phase = 2.0 * np.pi * seg["f0"] * (np.exp(k * t) - 1.0) / k
        return _fade(peak * np.sin(phase), fade_n)
    if kind == "noise":
        n = _n(seg["dur"], fs)
        return _fade(peak * _band_noise(seg["seed"], n, fs, seg["band"], seg["color"]), fade_n)
    if kind == "burst":
        n = _n(seg["cycles"] / seg["freq"], fs)
        i = np.arange(n)
        w = 0.5 - 0.5 * np.cos(2.0 * np.pi * i / (n - 1))
        return peak * w * np.sin(2.0 * np.pi * seg["freq"] * i / fs)
    raise ValueError(f"unknown segment type {kind}")


def _route(x: np.ndarray, seg: dict) -> np.ndarray:
    route = seg.get("route", "LR")
    out = np.zeros((len(x), 2), dtype=np.float64)
    if route == "L":
        out[:, 0] = x
    elif route == "R":
        out[:, 1] = x
    elif route == "LR":
        out[:, 0] = x
        out[:, 1] = x
    elif route == "L-R":
        out[:, 0] = x
        out[:, 1] = -x
    elif route == "pan":
        theta = (float(seg["pan"]) + 1.0) * np.pi / 4.0
        out[:, 0] = math.cos(theta) * x
        out[:, 1] = math.sin(theta) * x
    else:
        raise ValueError(f"unknown route {route}")
    return out


def _expand(segments):
    for seg in segments:
        if seg["type"] == "repeat":
            for _ in range(seg["count"]):
                yield from _expand(seg["segments"])
        else:
            yield seg


def synthesize(signal: dict, spec: dict | None = None):
    """Returns (float64 stereo array, list of segment dicts with sample ranges)."""
    spec = spec or load_json("specs/audio-signals.json")
    fs = spec["format"]["sampleRate"]
    defaults = dict(spec["defaults"])
    for key in ("fadeMs", "leadInSec", "tailSec", "gapSec", "peakDbfs"):
        if key in signal:
            defaults[key] = signal[key]
    parts = [np.zeros((_n(defaults["leadInSec"], fs), 2))]
    regions = []
    pos = len(parts[0])
    for seg in _expand(signal["segments"]):
        if seg["type"] in ("gap", "silence"):
            dur = seg.get("dur", defaults["gapSec"])
            block = np.zeros((_n(dur, fs), 2))
        else:
            block = _route(_mono(seg, fs, defaults), seg)
        regions.append({"type": seg["type"], "route": seg.get("route"), "start": pos, "end": pos + len(block),
                        "seg": seg})
        parts.append(block)
        pos += len(block)
    parts.append(np.zeros((_n(defaults["tailSec"], fs), 2)))
    out = np.concatenate(parts)
    limit = db_to_amp(spec["safety"]["maxPeakDbfs"])
    peak = float(np.max(np.abs(out))) if len(out) else 0.0
    if peak > limit * (1 + 1e-12):
        raise ValueError(f"{signal['id']}: peak {20 * math.log10(peak):.2f} dBFS exceeds safety limit")
    return out, regions
