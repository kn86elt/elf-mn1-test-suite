"""Automated checks for the public pattern assets."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tsassets import catalog, patterns  # noqa: E402
from tsassets.pngio import decode_png, encode_png  # noqa: E402
from tsassets.spec import load_json  # noqa: E402

SIZES = [(64, 36), (65, 37), (36, 64), (1920, 1080), (1080, 1920), (1281, 721)]


def runs(row):
    """Lengths of runs of equal values along a 1D array of pixels."""
    change = np.any(row[1:] != row[:-1], axis=-1)
    idx = np.flatnonzero(change)
    edges = np.concatenate([[0], idx + 1, [len(row)]])
    return np.diff(edges)


class TestPatterns(unittest.TestCase):
    def test_solid_endpoints(self):
        for c in ([0, 0, 0], [255, 255, 255], [255, 0, 0]):
            img = patterns.render("solid", {"color": c}, 7, 5)
            self.assertTrue((img == c).all())

    def test_pixel_stripes_period(self):
        for w, h in SIZES:
            for period in (2, 4, 8, 16):
                img = patterns.render("pixelPattern", {"periodPx": period, "orientation": "vertical"}, w, h)
                r = runs(img[0])
                self.assertTrue((r[:-1] == period // 2).all(), (w, h, period))
                self.assertLessEqual(r[-1], period // 2)
                self.assertTrue((img[0, 0] == 0).all())  # origin starts with colors[0]
                self.assertTrue((img == img[:1]).all())
                hz = patterns.render("pixelPattern", {"periodPx": period, "orientation": "horizontal"}, w, h)
                self.assertTrue((runs(hz[:, 0])[:-1] == period // 2).all())

    def test_checker_and_diagonal(self):
        img = patterns.render("pixelPattern", {"periodPx": 2, "orientation": "checker"}, 6, 4)
        self.assertEqual(img[:, :, 0].tolist(), [[0, 255] * 3, [255, 0] * 3] * 2)
        d = patterns.render("pixelPattern", {"periodPx": 2, "orientation": "diagonal"}, 4, 3)
        self.assertEqual(d[:, :, 0].tolist(), [[0, 255, 0, 255], [255, 0, 255, 0], [0, 255, 0, 255]])

    def test_gray_step_counts(self):
        for steps in (16, 32, 256):
            for w in (steps, 257, 1920, 1081):
                if w < steps:
                    continue
                img = patterns.render("gradient", {"steps": steps, "channel": "gray"}, w, 4)
                vals = np.unique(img[0, :, 0])
                self.assertEqual(len(vals), steps, (steps, w))
                self.assertEqual((vals[0], vals[-1]), (0, 255))
                self.assertTrue((np.diff(img[0, :, 0].astype(int)) >= 0).all())
        with self.assertRaises(patterns.Unsupported):
            patterns.render("gradient", {"steps": 256}, 255, 4)

    def test_continuous_ramp_includes_endpoints(self):
        for w in (2, 64, 255, 256, 1920):
            v = patterns.render("gradient", {"steps": 0}, w, 1)[0, :, 0]
            self.assertEqual((v[0], v[-1]), (0, 255))
        v = patterns.render("gradient", {"steps": 0}, 256, 1)[0, :, 0]
        self.assertEqual(v.tolist(), list(range(256)))

    def test_rgb_ramps(self):
        img = patterns.render("gradient", {"steps": 16, "channel": "all"}, 64, 8)
        self.assertTrue((img[0, :, 0] == img[0, :, 1]).all())
        self.assertTrue((img[2:4, :, 1:] == 0).all())
        self.assertTrue((img[4:6, :, [0, 2]] == 0).all())
        self.assertTrue((img[6:8, :, :2] == 0).all())

    def test_color_bars(self):
        img = patterns.render("colorBars", {"level": 191}, 80, 2)
        order = [tuple(img[0, 10 * i + 5]) for i in range(8)]
        L = 191
        self.assertEqual(order, [(L, L, L), (L, L, 0), (0, L, L), (0, L, 0), (L, 0, L), (L, 0, 0), (0, 0, L), (0, 0, 0)])

    def test_near_levels(self):
        img = patterns.render("nearLevels", {"range": "both"}, 66, 4)
        self.assertEqual(sorted(set(img[0, :, 0].tolist())), list(range(0, 33)))
        self.assertEqual(sorted(set(img[3, :, 0].tolist())), list(range(223, 256)))

    def test_monoscope_circle_frame_and_aspect_layout(self):
        layout = load_json("specs/monoscope.json")
        for w, h in ((64, 36), (65, 37), (36, 64), (320, 180), (181, 323)):
            img = patterns.render("monoscope", {"id": "D01"}, w, h)
            self.assertEqual(img.shape, (h, w, 3))
            g = min(w, h) // layout["cellDivisor"]
            rp = layout["circleCells"] * g
            cx, cy = w // 2, h // 2
            X = (2 * np.arange(w) - 2 * cx + 1)[None, :]
            Y = (2 * np.arange(h) - 2 * cy + 1)[:, None]
            d2 = X * X + Y * Y
            ring = (d2 >= (2 * rp - 1) ** 2) & (d2 < (2 * rp + 1) ** 2)
            ys, xs = np.nonzero(ring)
            self.assertEqual(xs.max() - xs.min(), ys.max() - ys.min(), (w, h))
            self.assertTrue((img[ring] == 255).all())
            self.assertTrue((img[cy, cx] == 255).all())
            for edge in (img[0], img[-1], img[:, 0], img[:, -1]):
                self.assertTrue((edge == 255).all())

        wide = patterns.render("monoscope", {"id": "D01"}, 1920, 1080)
        for point, color in [((1691, 347), (255, 0, 0)), ((1768, 347), (0, 255, 0)),
                             ((1691, 424), (0, 0, 255)), ((1768, 424), (255, 255, 255))]:
            self.assertTrue(np.array_equal(wide[point[1], point[0]], color), point)
        tall = patterns.render("monoscope", {"id": "D01"}, 1080, 1920)
        self.assertTrue(np.array_equal(tall[152, 348], (255, 0, 0)))
        self.assertTrue(np.array_equal(tall[1614, 732], (255, 255, 255)))
        four_three = patterns.render("monoscope", {"id": "D01"}, 1440, 1080)
        self.assertTrue(np.array_equal(four_three[348, 1201], (255, 0, 0)))
        self.assertTrue(np.array_equal(four_three[348, 1376], (88, 88, 88)))
        square = patterns.render("monoscope", {"id": "D01"}, 1080, 1080)
        g = 1080 // layout["cellDivisor"]
        rp = layout["circleCells"] * g
        X = 2 * np.arange(1080)[None, :] - 2 * 540 + 1
        Y = 2 * np.arange(1080)[:, None] - 2 * 540 + 1
        outside = X * X + Y * Y >= (2 * rp + 1) ** 2
        colors = np.unique(square[outside].reshape(-1, 3), axis=0)
        allowed = np.array([(88, 88, 88), (224, 224, 224), (255, 255, 255), (0, 0, 0)])
        self.assertTrue(all(any(np.array_equal(color, value) for value in allowed) for color in colors))
        with self.assertRaises(ValueError):
            with patch.object(patterns, "load_json", return_value={"schemaVersion": 1}):
                patterns.render("monoscope", {}, 64, 36)

    def test_reference_sha256_tables(self):
        import hashlib

        monoscope = {
            (64, 36): "ff6ade1f4c257b3c928549e331fa270d86456ab00b27d143cb5236c7496d1f51",
            (65, 37): "322ebb4f69d464c5bdb87d74465d99453632a415d68e836dc08a6842038ffb54",
            (36, 64): "4880794f69f5b26c05a1e19eb5664518ef521780fa4851b6c09068d43cf89ed9",
            (320, 180): "2efe708a80c04f2e85fa4feb6fe58407c199703d587984f0ccbc92c659e2a5dc",
            (180, 320): "6c7d21fbdca9109e9077fe43fa7b91647c6bf7b9ece6c5e1e9f245f53b1f3ecd",
            (257, 20): "56aa8bc9324b484abf8f93f60d20aabc87bbae7fd1cc7cee2c9a24dc268a7267",
            (240, 180): "3e7a1a4378b7706f427d04d58b147efe9d7c595b202556be63d6241b270d5ad7",
            (420, 180): "7a6ec37450f8ddc5911a6f7c0dbea4181ad67a10807e4dc76af7bd7bc54f4782",
            (181, 323): "3d37817c6b385b6b9a19c80debd7f0d86a86b3ca0062be32a54984caaf3ac2de",
            (1280, 720): "96969ccc8056945d71911d773a34823003ebb232c50f6cac77ce397fa6b6bfd8",
            (1920, 1080): "0f3b446486edfe503e5ab60dedf7333b96ba7c1be37ee7107799245480dc6bcc",
            (1080, 1920): "30b1f6a22599f0149992cbe33f03957b31d38e5b7dabeed042bad069f9379932",
        }
        for size, expected in monoscope.items():
            got = hashlib.sha256(patterns.render("monoscope", {"id": "D01"}, *size).tobytes()).hexdigest()
            self.assertEqual(got, expected, ("monoscope", size))

        text_hashes = {
            "whiteOnBlack": {
                (64, 36): "9aab3f90694c1837d14a194c8ad05f63677846c3a7b94475327791faa8aa2e25",
                (1920, 1080): "8550d7183640fba2b17846ce82fcf0d14fc34f3f55f3ad8a7e90f2003e5ed974",
                (1080, 1920): "3c751552dbfd56b9ba6cdfd2ab4f6acd6022cb980883c4853623708cfdbbb38b",
            },
            "blackOnWhite": {
                (64, 36): "465509f5e3bbd54e6b4f2729c13b359801dabda29612ce0b2752c63cf5f67588",
                (1920, 1080): "d86145fd865ab8a94aa570a6298239e03abf330821ea5c2b1f4d78afbcc9214c",
                (1080, 1920): "5b7237f5cea319e4cda8e9da0314e5c7884f6f4f99b0fbaf1046813659b49775",
            },
            "color": {
                (64, 36): "73f225364e47970279a5bc89b78c8fd268a0136aff821908f9cb3123eb0e33bb",
                (1920, 1080): "68e14611696a8e90d5b89cbce11fabf47d04ad211cddbec03e3420339a1dd2f2",
                (1080, 1920): "a52e70c295e08736e1a352256c0d12af74f24496b9bbf03793b89dda9767bb68",
            },
        }
        for mode, sizes in text_hashes.items():
            for size, expected in sizes.items():
                got = hashlib.sha256(patterns.render("text", {"mode": mode}, *size).tobytes()).hexdigest()
                self.assertEqual(got, expected, ("text", mode, size))

    def test_text_fills_rows_and_repeats_custom_sample(self):
        img = patterns.render("text", {"mode": "whiteOnBlack"}, 1920, 1080)
        has_white = np.any(np.all(img[:1080 - 4] == 255, axis=2), axis=1)
        blank_runs = np.diff(np.concatenate(([-1], np.flatnonzero(has_white), [len(has_white)]))) - 1
        self.assertLess(max(blank_runs), 40)
        repeated = patterns.render("text", {"mode": "whiteOnBlack", "text": "AB"}, 64, 36)
        expected = patterns._canvas(64, 7, (0, 0, 0))
        patterns.draw_text(expected, 4, 0, "AB  AB  A", 1, (255, 255, 255))
        self.assertTrue(np.array_equal(repeated[4:11], expected))

    def test_text_glyphs(self):
        img = patterns._canvas(12, 7)
        patterns.draw_text(img, 0, 0, "i1", 1, (255, 255, 255))
        font = load_json("specs/font5x7.json")
        expected = np.array([[c == "#" for c in row] for row in font["glyphs"]["I"]])
        self.assertTrue(((img[:, :5, 0] == 255) == expected).all())
        self.assertEqual(patterns.text_width("ABC", 2), (3 * 6 - 1) * 2)

    def test_png_roundtrip(self):
        img = patterns.render("monoscope", {"id": "D01"}, 65, 37)
        self.assertTrue((decode_png(encode_png(img)) == img).all())

    def test_fixtures_match(self):
        import hashlib

        for case in load_json("fixtures/patterns.json")["cases"]:
            try:
                img = patterns.render(case["renderer"], case["params"], case["width"], case["height"])
                got = {"sha256": hashlib.sha256(img.tobytes()).hexdigest()}
            except patterns.Unsupported:
                got = {"unsupported": True}
            exp = {k: case[k] for k in ("sha256", "unsupported") if k in case}
            self.assertEqual(got, exp, case)


class TestCatalog(unittest.TestCase):
    def test_shipped_catalog_is_valid(self):
        self.assertEqual(catalog.validate(), [])

    def _broken(self, mutate):
        import copy

        cat = copy.deepcopy(load_json("tests/catalog.json"))
        mutate(cat["tests"])
        return catalog.validate(cat, check_assets=False)

    def test_duplicate_id(self):
        self.assertTrue(any("duplicate" in e for e in self._broken(lambda t: t.append(dict(t[0])))))

    def test_unknown_renderer(self):
        self.assertTrue(any("unknown renderer" in e for e in self._broken(lambda t: t[0].update(renderer="nope"))))

    def test_default_out_of_range(self):
        def m(t):
            next(x for x in t if x["id"] == "D07")["defaults"]["periodPx"] = 3
        self.assertTrue(any("violates" in e for e in self._broken(m)))

    def test_sequence_steps_are_checked(self):
        def m(t):
            next(x for x in t if x["id"] == "D07")["sequence"].append({"params": {"periodPx": 3}})
            next(x for x in t if x["id"] == "A01")["sequence"].append({"asset": "audio/a02_phase_500hz.wav"})
        errors = "\n".join(self._broken(m))
        self.assertIn("D07: sequence[7]", errors)
        self.assertIn("A01: sequence[2]: asset audio/a02_phase_500hz.wav", errors)

    def test_check_params(self):
        ranged = {"id": "RANGE", "defaults": {"level": 4}, "constraints": {"level": {"min": 0, "max": 8, "step": 2}}}
        d07 = next(t for t in load_json("tests/catalog.json")["tests"] if t["id"] == "D07")
        self.assertEqual(catalog.check_params(d07, {"periodPx": 8})["periodPx"], 8)
        with self.assertRaises(catalog.CatalogError):
            catalog.check_params(d07, {"periodPx": 6})
        with self.assertRaises(catalog.CatalogError):
            catalog.check_params(d07, {"bogus": 1})
        self.assertEqual(catalog.check_params(ranged, {"level": 6})["level"], 6)
        with self.assertRaises(catalog.CatalogError):
            catalog.check_params(ranged, {"level": 3})
        with self.assertRaises(catalog.CatalogError):
            catalog.check_params(ranged, {"level": 10})
        constraint = ranged["constraints"]["level"]
        options = list(range(constraint["min"], constraint["max"] + 1, constraint["step"]))
        self.assertEqual(options, [0, 2, 4, 6, 8])
        for value in options:
            self.assertEqual(catalog.check_params(ranged, {"level": value})["level"], value)


if __name__ == "__main__":
    unittest.main()
