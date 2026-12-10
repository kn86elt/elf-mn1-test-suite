"""Automated checks for the public PCM assets."""

import math
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tsassets.spec import ASSETS, load_json  # noqa: E402
from tsassets.wavio import decode_wav, encode_wav, quantize  # noqa: E402

FS = 48000


def load(name):
    pcm, rate, info = decode_wav((ASSETS / f"audio/{name}.wav").read_bytes())
    return pcm.astype(np.int64), rate, info


def regions(name):
    sig = next(s for s in load_json("fixtures/audio.json")["signals"] if s["id"] == name)
    return sig["regions"]


def sounding(name):
    return [r for r in regions(name) if r["type"] not in ("gap", "silence")]


def steady(r, fade=int(0.03 * FS)):
    return slice(r["start"] + fade, r["end"] - fade)


def rms_db(x):
    x = np.asarray(x, dtype=np.float64) / 32767.0
    return 20 * math.log10(math.sqrt(np.mean(x * x)))


def peak_freq(x):
    x = np.asarray(x, dtype=np.float64)
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    return np.fft.rfftfreq(len(x), 1 / FS)[np.argmax(spec)]


class TestFormat(unittest.TestCase):
    def test_every_file_is_pcm16_stereo_48k(self):
        for e in load_json("assets/manifest.json")["assets"]:
            if e["kind"] != "audio":
                continue
            pcm, rate, info = decode_wav((ASSETS / e["path"]).read_bytes())
            self.assertEqual((rate, info["channels"], info["bitsPerSample"]), (48000, 2, 16), e["path"])
            self.assertEqual(len(pcm), e["audio"]["frames"], e["path"])
            regions_end = max([r["end"] for r in regions(Path(e["path"]).stem)], default=0)
            self.assertGreaterEqual(len(pcm), regions_end)

    def test_peaks_within_safety_limit(self):
        limit = 32767 * 10 ** (load_json("specs/audio-signals.json")["safety"]["maxPeakDbfs"] / 20)
        for e in load_json("assets/manifest.json")["assets"]:
            if e["kind"] == "audio":
                pcm, _, _ = decode_wav((ASSETS / e["path"]).read_bytes())
                self.assertLessEqual(int(np.abs(pcm.astype(np.int64)).max(initial=0)), math.ceil(limit), e["path"])

    def test_wav_roundtrip_and_quantisation(self):
        x = np.array([[0.0, 1.0], [-1.0, 2.0], [0.5 / 32767, -2.0]])
        q = quantize(x)
        self.assertEqual(q.tolist(), [[0, 32767], [-32767, 32767], [0, -32768]])
        pcm, rate, _ = decode_wav(encode_wav(q, FS))
        self.assertEqual(pcm.tolist(), q.tolist())
        self.assertEqual(rate, FS)

    def test_starts_and_ends_silent(self):
        for name in ("a01_lr_440hz", "a04_levels_1khz", "a08_pink_noise"):
            pcm, _, _ = load(name)
            self.assertEqual(int(np.abs(pcm[: int(0.3 * FS)]).max()), 0, name)
            self.assertEqual(int(np.abs(pcm[-int(0.3 * FS):]).max()), 0, name)


class TestChannels(unittest.TestCase):
    def test_a01_left_right_both(self):
        for name, f in (("a01_lr_440hz", 440), ("a01_lr_1khz", 1000)):
            pcm, _, _ = load(name)
            l_only, r_only, both = sounding(name)
            self.assertEqual(int(np.abs(pcm[l_only["start"]:l_only["end"], 1]).max()), 0)
            self.assertGreater(int(np.abs(pcm[l_only["start"]:l_only["end"], 0]).max()), 0)
            self.assertEqual(int(np.abs(pcm[r_only["start"]:r_only["end"], 0]).max()), 0)
            self.assertGreater(int(np.abs(pcm[r_only["start"]:r_only["end"], 1]).max()), 0)
            self.assertTrue(np.array_equal(pcm[both["start"]:both["end"], 0], pcm[both["start"]:both["end"], 1]))
            self.assertAlmostEqual(peak_freq(pcm[steady(l_only), 0]), f, delta=2)

    def test_gaps_are_digital_silence(self):
        for sig in load_json("fixtures/audio.json")["signals"]:
            pcm, _, _ = load(sig["id"])
            for r in sig["regions"]:
                if r["type"] in ("gap", "silence"):
                    self.assertEqual(int(np.abs(pcm[r["start"]:r["end"]]).max(initial=0)), 0, sig["id"])

    def test_a02_in_phase_and_anti_phase(self):
        for name in ("a02_phase_500hz", "a02_phase_noise"):
            pcm, _, _ = load(name)
            same, anti = sounding(name)
            s, a = pcm[same["start"]:same["end"]], pcm[anti["start"]:anti["end"]]
            self.assertTrue(np.array_equal(s[:, 0], s[:, 1]), name)
            # L + R cancels to within 1 LSB (quantisation tolerance)
            self.assertLessEqual(int(np.abs(a[:, 0] + a[:, 1]).max()), 1, name)
            self.assertGreater(int(np.abs(a[:, 0]).max()), 1000, name)

    def test_a03_equal_power_pan(self):
        pcm, _, _ = load("a03_pan_steps")
        steps = sounding("a03_pan_steps")
        self.assertEqual([r["pan"] for r in steps], [-1.0, -0.5, 0.0, 0.5, 1.0])
        powers = []
        for r in steps:
            x = pcm[steady(r)].astype(np.float64)
            powers.append(np.mean(x[:, 0] ** 2) + np.mean(x[:, 1] ** 2))
            theta = (r["pan"] + 1) * math.pi / 4
            lr = np.sqrt(np.mean(x ** 2, axis=0))
            if r["pan"] == -1.0:
                self.assertLessEqual(lr[1], 1.0)
            elif r["pan"] == 1.0:
                self.assertLessEqual(lr[0], 1.0)
            else:
                self.assertAlmostEqual(lr[1] / lr[0], math.tan(theta), delta=0.01)
        self.assertLess(max(powers) / min(powers) - 1, 0.01)

    def test_a08_pink_noise_same_in_each_channel(self):
        pcm, _, _ = load("a08_pink_noise")
        l_only, r_only, both = sounding("a08_pink_noise")
        lseg = pcm[l_only["start"]:l_only["end"], 0]
        rseg = pcm[r_only["start"]:r_only["end"], 1]
        self.assertTrue(np.array_equal(lseg, rseg))
        self.assertEqual(int(np.abs(pcm[l_only["start"]:l_only["end"], 1]).max()), 0)


class TestLevels(unittest.TestCase):
    def test_a04_peak_levels(self):
        pcm, _, _ = load("a04_levels_1khz")
        for r in sounding("a04_levels_1khz"):
            peak = np.abs(pcm[r["start"]:r["end"], 0]).max() / 32767
            self.assertAlmostEqual(20 * math.log10(peak), r["peakDbfs"], delta=0.01)
            # a sine's RMS is 3.01 dB below its peak
            self.assertAlmostEqual(rms_db(pcm[steady(r), 0]), r["peakDbfs"] - 3.0103, delta=0.05)
            self.assertAlmostEqual(peak_freq(pcm[steady(r), 0]), 1000, delta=2)

    def test_a05_clip_rms_matches_clean_within_0_2_db(self):
        pcm, _, _ = load("a05_clip_compare")
        clean, clipped = sounding("a05_clip_compare")
        diff = rms_db(pcm[steady(clean), 0]) - rms_db(pcm[steady(clipped), 0])
        self.assertLess(abs(diff), 0.2)
        # the clipped waveform has a flat top: many samples sit at its peak
        c = pcm[steady(clipped), 0]
        self.assertGreater(np.mean(np.abs(c) >= np.abs(c).max() - 1), 0.3)
        self.assertLessEqual(np.abs(c).max(), np.abs(pcm[steady(clean), 0]).max())

    def test_fades(self):
        pcm, _, _ = load("a01_lr_1khz")
        r = sounding("a01_lr_1khz")[0]
        head = np.abs(pcm[r["start"]:r["start"] + 48, 0]).max()
        body = np.abs(pcm[steady(r), 0]).max()
        self.assertLess(head, body * 0.05)
        self.assertLessEqual(abs(int(pcm[r["start"], 0])), 2)
        self.assertLessEqual(abs(int(pcm[r["end"] - 1, 0])), 2)

    def test_a07_frequencies(self):
        pcm, _, _ = load("a07_freq_steps")
        for r in sounding("a07_freq_steps"):
            self.assertAlmostEqual(peak_freq(pcm[steady(r), 0]), r["freq"], delta=2)

    def test_a06_sweep_rises(self):
        pcm, _, _ = load("a06_sweep_100_12k")
        (r,) = sounding("a06_sweep_100_12k")
        x = pcm[r["start"]:r["end"], 0]
        n = len(x)
        early = peak_freq(x[int(0.05 * n):int(0.1 * n)])
        late = peak_freq(x[int(0.9 * n):int(0.95 * n)])
        self.assertLess(early, 200)
        self.assertGreater(late, 7000)

    def test_a10_is_all_zero(self):
        pcm, _, _ = load("a10_silence")
        self.assertEqual(int(np.abs(pcm).max()), 0)
        self.assertEqual(len(pcm), 5 * FS)


if __name__ == "__main__":
    unittest.main()
