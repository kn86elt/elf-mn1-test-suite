"""Locations of the shared data and JSON loading."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SHARED = REPO / "shared"
ASSETS = SHARED / "assets"


@lru_cache(maxsize=None)
def _load(path: str):
    with open(SHARED / path, encoding="utf-8") as f:
        return json.load(f)


def load_json(path: str):
    """Load a JSON file relative to shared/. Cached; treat the result as read-only."""
    return _load(path)


def dump_json(obj, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = compact_json(obj)
    path.write_text(text, encoding="utf-8", newline="\n")


_NUM_ARRAY = None


def compact_json(obj) -> str:
    """indent=2 JSON with arrays of scalars kept on one line (stable, diff-friendly)."""
    import re

    global _NUM_ARRAY
    if _NUM_ARRAY is None:
        _NUM_ARRAY = re.compile(r"\[\s*((?:-?[\d.eE+-]+|true|false|null|\"[^\"\n]*\")(?:,\s*(?:-?[\d.eE+-]+|true|false|null|\"[^\"\n]*\"))*)\s*\]")
    text = json.dumps(obj, ensure_ascii=False, indent=2)
    return _NUM_ARRAY.sub(lambda m: "[" + ", ".join(s.strip() for s in m.group(1).split(",")) + "]", text) + "\n"
