#!/usr/bin/env python3
"""Generate and verify the shared assets of the ELF-MN1 Test Suite.

  python tools/generate_assets.py --all     regenerate WAV, reference PNG, fixtures, manifest
  python tools/generate_assets.py --check   verify catalog, manifest, files and fixtures

Outputs (all under shared/):
  assets/audio/*.wav          PCM16 LE, 48 kHz, 2ch (from specs/audio-signals.json)
  assets/patterns/*.png       RGB8 reference renders (D01, D08)
  assets/manifest.json        paths, hashes, generation parameters, measurements, licence
  fixtures/patterns.json      small-size pixel hashes shared by the Python/JS/C# renderers
  fixtures/audio.json         per-region expectations used by the PCM tests

Requires Python 3.10+ and NumPy (see tools/requirements.txt). jsonschema is optional.
"""

from __future__ import annotations

import argparse
import hashlib
import itertools
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from tsassets import GENERATOR_VERSION  # noqa: E402
from tsassets import audio, catalog, patterns  # noqa: E402
from tsassets.pngio import decode_png, encode_png  # noqa: E402
from tsassets.spec import ASSETS, SHARED, dump_json, load_json  # noqa: E402
from tsassets.wavio import decode_wav, encode_wav, quantize  # noqa: E402

LICENSE = "CC0-1.0"
GENERATOR = f"tools/generate_assets.py {GENERATOR_VERSION}"
SOURCE_SPECS = ["specs/audio-signals.json", "specs/monoscope.json", "specs/font5x7.json", "tests/catalog.json"]

REFERENCE_PNGS = [
    ("D01", "monoscope", {}, [(1280, 720), (1920, 1080), (1080, 1920)]),
    ("D08", "text", {"mode": "whiteOnBlack"}, [(1920, 1080)]),
    ("D08", "text", {"mode": "blackOnWhite"}, [(1920, 1080)]),
    ("D08", "text", {"mode": "color"}, [(1920, 1080)]),
]

FIXTURE_SIZES = [(64, 36), (65, 37), (36, 64)]
FIXTURE_EXTRA = [(320, 180), (180, 320), (257, 20)]


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def dbfs(x: float) -> float | None:
    return None if x <= 0 else round(20 * math.log10(x), 3)


# --------------------------------------------------------------------------
# audio


def render_signal(sig):
    x, regions = audio.synthesize(sig)
    return quantize(x), regions


def audio_entry(sig, pcm, data: bytes):
    fs = load_json("specs/audio-signals.json")["format"]["sampleRate"]
    f = pcm.astype(np.float64) / 32767.0
    peak = np.max(np.abs(f), axis=0) if len(f) else np.zeros(2)
    rms = np.sqrt(np.mean(f * f, axis=0)) if len(f) else np.zeros(2)
    return {
        "path": f"audio/{sig['id']}.wav",
        "kind": "audio",
        "testId": sig["testId"],
        "sha256": sha256(data),
        "bytes": len(data),
        "generator": GENERATOR,
        "params": sig,
        "audio": {
            "format": "wav-pcm16le",
            "sampleRate": fs,
            "channels": 2,
            "frames": int(len(pcm)),
            "durationSec": round(len(pcm) / fs, 6),
            "peakDbfs": [dbfs(float(v)) for v in peak],
            "rmsDbfs": [dbfs(float(v)) for v in rms],
        },
        "license": LICENSE,
    }


def audio_fixture(sig, regions):
    out = []
    for r in regions:
        seg = r["seg"]
        item = {"type": r["type"], "start": r["start"], "end": r["end"]}
        if r["route"]:
            item["route"] = r["route"]
        for k in ("freq", "f0", "f1", "pan", "clip", "peakDbfs", "rmsMatchPeakDbfs", "color", "seed"):
            if k in seg:
                item[k] = seg[k]
        out.append(item)
    return {"id": sig["id"], "testId": sig["testId"], "regions": out}


# --------------------------------------------------------------------------
# patterns


def png_name(test_id, params, w, h):
    suffix = "_" + params["mode"].lower() if "mode" in params else ""
    renderer = {"D01": "monoscope", "D08": "text"}[test_id]
    return f"patterns/{test_id.lower()}_{renderer}{suffix}_{w}x{h}.png"


def png_entry(test_id, renderer, params, img, data: bytes, path: str):
    h, w = img.shape[:2]
    return {
        "path": path,
        "kind": "pattern",
        "testId": test_id,
        "sha256": sha256(data),
        "bytes": len(data),
        "generator": GENERATOR,
        "renderer": renderer,
        "params": params,
        "image": {"format": "png-rgb8-srgb", "width": w, "height": h, "pixelSha256": sha256(img.tobytes())},
        "license": LICENSE,
    }


def fixture_cases():
    """Deterministic list of (testId, renderer, params, w, h)."""
    cat = load_json("tests/catalog.json")
    for t in cat["tests"]:
        if t["renderer"] not in catalog.STATIC_RENDERERS:
            continue
        defaults = dict(t.get("defaults", {}))
        if t["renderer"] == "monoscope":
            defaults["id"] = t["id"]
        sizes = FIXTURE_SIZES + (FIXTURE_EXTRA if t["renderer"] in ("monoscope", "text", "gammaCheck", "gradient") else [])
        if t["renderer"] == "monoscope":
            sizes += [(240, 180), (420, 180), (181, 323)]
        for w, h in sizes:
            yield t["id"], t["renderer"], defaults, w, h
        enums = {k: v for k, v in t.get("constraints", {}).items() if isinstance(v, list)}
        keys = sorted(enums)
        for combo in itertools.product(*(enums[k] for k in keys)):
            p = dict(defaults)
            p.update(dict(zip(keys, combo)))
            if p == defaults:
                continue
            for w, h in [(64, 36), (257, 20)] if t["renderer"] == "gradient" else [(64, 36)]:
                yield t["id"], t["renderer"], p, w, h


def render_fixture(renderer, params, w, h):
    try:
        img = patterns.render(renderer, params, w, h)
    except patterns.Unsupported:
        return {"unsupported": True}
    return {"sha256": sha256(img.tobytes())}


def build_fixtures():
    cases = []
    for tid, renderer, params, w, h in fixture_cases():
        cases.append({"testId": tid, "renderer": renderer, "params": params, "width": w, "height": h,
                      **render_fixture(renderer, params, w, h)})
    return {
        "schemaVersion": 1,
        "description": "RGB8 row-major pixel buffers hashed with SHA-256. Every 2D renderer implementation must reproduce these.",
        "generator": GENERATOR,
        "cases": cases,
    }


# --------------------------------------------------------------------------
# commands


def source_hashes():
    return {p: sha256((SHARED / p).read_bytes()) for p in SOURCE_SPECS}


def generate_all() -> int:
    spec = load_json("specs/audio-signals.json")
    entries, audio_fx = [], []
    (ASSETS / "audio").mkdir(parents=True, exist_ok=True)
    (ASSETS / "patterns").mkdir(parents=True, exist_ok=True)
    for sig in spec["signals"]:
        pcm, regions = render_signal(sig)
        data = encode_wav(pcm, spec["format"]["sampleRate"])
        path = ASSETS / f"audio/{sig['id']}.wav"
        path.write_bytes(data)
        entries.append(audio_entry(sig, pcm, data))
        audio_fx.append(audio_fixture(sig, regions))
        print(f"  {path.relative_to(SHARED)}  {len(pcm) / spec['format']['sampleRate']:.2f}s")
    for tid, renderer, params, sizes in REFERENCE_PNGS:
        for w, h in sizes:
            img = patterns.render(renderer, {**params, "id": tid}, w, h)
            data = encode_png(img)
            rel = png_name(tid, params, w, h)
            (ASSETS / rel).write_bytes(data)
            entries.append(png_entry(tid, renderer, params, img, data, rel))
            print(f"  assets/{rel}")
    known = {e["path"] for e in entries}
    for sub in ("audio", "patterns"):
        for f in sorted((ASSETS / sub).iterdir()):
            rel = f"{sub}/{f.name}"
            if rel not in known:
                f.unlink()
                print(f"  removed stale {rel}")
    dump_json({
        "schemaVersion": 1,
        "generator": GENERATOR,
        "sources": source_hashes(),
        "assets": entries,
    }, ASSETS / "manifest.json")
    dump_json({"schemaVersion": 1, "generator": GENERATOR, "signals": audio_fx}, SHARED / "fixtures/audio.json")
    fx = build_fixtures()
    dump_json(fx, SHARED / "fixtures/patterns.json")
    print(f"  manifest: {len(entries)} assets, fixtures: {len(fx['cases'])} pattern cases")
    errors = catalog.validate()
    for e in errors:
        print(f"  catalog: {e}")
    return 1 if errors else 0


def check() -> int:
    errors: list[str] = [f"catalog: {e}" for e in catalog.validate()]
    manifest = load_json("assets/manifest.json")
    if manifest.get("sources") != source_hashes():
        errors.append("manifest: source specs changed since generation; run --all")
    signals = {s["id"]: s for s in load_json("specs/audio-signals.json")["signals"]}
    listed = set()
    for e in manifest["assets"]:
        path = ASSETS / e["path"]
        listed.add(e["path"])
        if not path.is_file():
            errors.append(f"{e['path']}: missing")
            continue
        data = path.read_bytes()
        if sha256(data) != e["sha256"] or len(data) != e["bytes"]:
            errors.append(f"{e['path']}: sha256/size mismatch")
        if e["kind"] == "audio":
            pcm, rate, info = decode_wav(data)
            sig = signals.get(Path(e["path"]).stem)
            if sig is None or sig != e["params"]:
                errors.append(f"{e['path']}: signal spec changed or removed")
                continue
            fresh, _ = render_signal(sig)
            if rate != e["audio"]["sampleRate"] or info["channels"] != 2 or len(pcm) != e["audio"]["frames"]:
                errors.append(f"{e['path']}: format/frames mismatch")
            elif fresh.shape != pcm.shape or np.max(np.abs(fresh.astype(int) - pcm.astype(int)), initial=0) > 1:
                errors.append(f"{e['path']}: regenerated samples differ by more than 1 LSB")
        else:
            img = decode_png(data)
            fresh = patterns.render(e["renderer"], {**e["params"], "id": e["testId"]},
                                    e["image"]["width"], e["image"]["height"])
            if sha256(img.tobytes()) != e["image"]["pixelSha256"]:
                errors.append(f"{e['path']}: decoded pixels do not match manifest")
            if sha256(fresh.tobytes()) != e["image"]["pixelSha256"]:
                errors.append(f"{e['path']}: renderer output changed; run --all")
    for sub in ("audio", "patterns"):
        for f in sorted((ASSETS / sub).iterdir()):
            if f"{sub}/{f.name}" not in listed:
                errors.append(f"{sub}/{f.name}: not in manifest")
    stored = load_json("fixtures/patterns.json")
    if stored["cases"] != build_fixtures()["cases"]:
        errors.append("fixtures/patterns.json: out of date; run --all")
    for e in errors:
        print(f"ERROR {e}")
    print("check: " + ("OK" if not errors else f"{len(errors)} error(s)"))
    return 1 if errors else 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--all", action="store_true", help="regenerate every asset, fixture and the manifest")
    g.add_argument("--check", action="store_true", help="verify without writing")
    args = ap.parse_args(argv)
    return generate_all() if args.all else check()


if __name__ == "__main__":
    sys.exit(main())
