"""Catalog validation: JSON Schema plus the semantic rules the schema cannot express.

The same rules are implemented in web/src/core/catalog.js; an invalid catalog
must stop the app in a safe idle state rather than run a partially-known test.
"""

from __future__ import annotations

from .spec import ASSETS, load_json

# Renderers the 2D reference implementation can draw (Python + Web).
STATIC_RENDERERS = {
    "monoscope", "solid", "colorBars", "gradient", "nearLevels", "pixelPattern", "text",
    "gammaCheck", "colorDifference", "uniformGrid", "stripeBands",
}
RUNTIME_RENDERERS = {"motion", "pcm", "avSync", "stereoScene", "tracking", "checkerDemo"}
KNOWN_RENDERERS = STATIC_RENDERERS | RUNTIME_RENDERERS


class CatalogError(ValueError):
    pass


def _in_constraint(value, constraint) -> bool:
    if isinstance(constraint, list):
        return value in constraint
    lo, hi = constraint["min"], constraint["max"]
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not lo <= value <= hi:
        return False
    step = constraint.get("step")
    if step:
        k = (value - lo) / step
        return abs(k - round(k)) < 1e-9
    return True


def validate(catalog: dict | None = None, i18n: dict | None = None, check_assets: bool = True) -> list[str]:
    """Return a list of error strings (empty when valid)."""
    catalog = catalog if catalog is not None else load_json("tests/catalog.json")
    i18n = i18n if i18n is not None else load_json("i18n/ja.json")
    errors: list[str] = []
    try:
        import jsonschema

        schema = load_json("schema/test-catalog.schema.json")
        for e in jsonschema.Draft202012Validator(schema).iter_errors(catalog):
            errors.append(f"schema: {'/'.join(map(str, e.absolute_path))}: {e.message}")
    except ImportError:  # the semantic checks below still run
        pass
    if not isinstance(catalog, dict) or not isinstance(catalog.get("tests"), list):
        return errors + ["catalog.tests must be a list"]
    seen = set()
    for t in catalog["tests"]:
        tid = t.get("id", "?")
        if tid in seen:
            errors.append(f"{tid}: duplicate id")
        seen.add(tid)
        if t.get("renderer") not in KNOWN_RENDERERS:
            errors.append(f"{tid}: unknown renderer {t.get('renderer')!r}")
        prefix = {"display": "D", "audio": "A", "stereo": "S", "tracking": "T", "demo": "M"}.get(t.get("category"))
        if prefix and not str(tid).startswith(prefix):
            errors.append(f"{tid}: id prefix does not match category {t.get('category')}")
        defaults = t.get("defaults", {})
        for name, c in t.get("constraints", {}).items():
            if name not in defaults:
                errors.append(f"{tid}: constraint {name} has no default")
            elif not _in_constraint(defaults[name], c):
                errors.append(f"{tid}: default {name}={defaults[name]!r} violates constraint")
        for k, step in enumerate(t.get("sequence", [])):
            try:
                check_params(t, step.get("params", {}))
            except CatalogError as e:
                errors.append(f"{tid}: sequence[{k}]: {e}")
            if "asset" in step and step["asset"] not in t.get("assets", []):
                errors.append(f"{tid}: sequence[{k}]: asset {step['asset']} is not one of the test's assets")
        if t.get("category") == "audio" and not t.get("assets"):
            errors.append(f"{tid}: audio test without assets")
        if check_assets:
            for a in t.get("assets", []):
                if not (ASSETS / a).is_file():
                    errors.append(f"{tid}: missing asset {a}")
        text = i18n.get("tests", {}).get(tid)
        if not text:
            errors.append(f"{tid}: no i18n text")
        else:
            for k in ("name", "guide", "watch"):
                if not text.get(k):
                    errors.append(f"{tid}: i18n missing {k}")
    return errors


def check_params(test: dict, params: dict) -> dict:
    """Merge params over defaults; raise CatalogError on unknown or out-of-range values."""
    merged = dict(test.get("defaults", {}))
    constraints = test.get("constraints", {})
    for k, v in params.items():
        if k not in merged:
            raise CatalogError(f"{test['id']}: unknown parameter {k}")
        if k in constraints and not _in_constraint(v, constraints[k]):
            raise CatalogError(f"{test['id']}: {k}={v!r} out of range")
        merged[k] = v
    return merged
