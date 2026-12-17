# 10 パターン・信号アルゴリズム（実装仕様）

2Dパターンと共通PCMの**ビット単位で一致させる**ための仕様。参照実装は `tools/tsassets/patterns.py` と `tools/tsassets/audio.py`、Web実装は `web/src/display/patterns.js`。Unity(C#)版もこの仕様と `shared/fixtures/patterns.json` で検証する。3実装の差分は許容しない（fixtureのSHA-256一致が条件）。

## 共通規約
- 画像はW×H、原点は左上、xは右、yは下。色は8bit sRGBコード値 `[r,g,b]`（0～255の整数）。
- 除算はすべて整数の切り捨て（`floor`）。被除数・除数は非負になるよう式を組む。剰余は数学的剰余（負数でも0以上）。
- fixtureのハッシュは行優先RGB 3バイト/画素（アルファなし）のSHA-256。
- 描画できないサイズ（段数より狭い等）は `Unsupported`。fixtureには `"unsupported": true` として記録し、各実装は同じ条件で非対応にする。
- テキストは `shared/specs/font5x7.json`（自作5×7、CC0）。字送り6、行高8、整数倍に拡大。小文字は大文字化、未定義文字は `?`。文字列幅 = `(n*6 - 1) * scale`。

## レンダラ
| renderer | 定義 |
|---|---|
| solid | 全面 `color` |
| colorBars | `i = floor(x*8/W)`。順に白・黄・シアン・緑・マゼンタ・赤・青・黒、各成分は `level` か0 |
| gradient | 段数N>0: `k = floor(x*N/W)`、`v = floor((2*k*255 + N-1) / (2*(N-1)))`（四捨五入）、W<NはUnsupported。N=0（連続）: `v = floor((2*x*255 + W-1) / (2*(W-1)))`。`channel=all` は `floor(y*4/H)` 行目を gray/red/green/blue |
| nearLevels | 33パッチ `v = start + floor(x*33/W)`、start=0（black）/223（white）。both は上半分 `y < floor(H/2)` がblack。W<33はUnsupported |
| pixelPattern | 縞幅 `n = periodPx/2`。vertical `floor(x/n)%2`、horizontal `floor(y/n)%2`、checker `(floor(x/n)+floor(y/n))%2`、diagonal `floor((x+y)/n)%2`。0→colors[0]、1→colors[1]。原点(0,0)はcolors[0] |
| text | 全画面に敷き詰める（下記「テキスト」） |
| gammaCheck | 奇数行 `y%2==1` を白の1px横縞。パッチkは `x ∈ [floor((2k+1)W/(2n+1)), floor((2k+2)W/(2n+1)))`、`y ∈ [floor(2H/5), floor(3H/5))`、下に黒地ラベル |
| colorDifference | 背景 `base`、GRAY/R/G/B に `delta` を加えた4パッチ（配置はgammaCheckと同式、`y ∈ [floor(3H/10), floor(7H/10))`） |
| stripeBands | 帯iは `y ∈ [floor(i*H/n), floor((i+1)*H/n))` に pixelPattern を局所座標で描画 |
| uniformGrid | 背景の上に間隔 `max(4, spacingPx)` の格子。中心 `cx=floor(W/2)` を通る |
| monoscope | `shared/specs/monoscope.json`（v2）に従う独自テストカード（下記） |

`geometry`（旧D09）は 2026-12-09 に廃止した（D01 に統合）。

### テキスト（D08、2026-12-09 改訂）
全画面に見本文を敷き詰める。余白 `M = 4`。

| mode | 背景 | 文字色（行ごとに順に） | 倍率（行ごとに順に） | 区切り線 |
|---|---|---|---|---|
| whiteOnBlack | 黒 | 白 | 1,1,2,3,4,6,8 | 白 |
| blackOnWhite | 白 | 黒 | 1,1,2,3,4,6,8 | 黒 |
| color | 黒 | 赤,緑,青,シアン,マゼンタ,黄 | 1,1,2,3 | 白 |

- `unit = sample + "  "`（sample は `params.text`、無ければ既定の見本文）。`y = M`、行番号 `i = 0` から、倍率 `s` と色を行ごとに順に取る。
- `y + 7s > H − M` なら終了。文字数 `n = floor((W − 2M + s)/(6s))`（幅が `W − 2M` 以下の最大）。`n > 0` なら j 文字目が `unit[j mod len]` の文字列を `(M, y)` に描く（各行とも見本文の先頭から）。`y += 8s + M`、`i += 1`。
- 倍率を一巡するごと（`i mod 倍率の数 == 0`）に、行 `y, y+2, y+4` のうち `< H − M` のものの `x ∈ [M, W − M)` に区切り線を引き、`y += 8`。
- どの大きさでも描ける（Unsupported なし）。

### モノスコープ（D01 テストカード、v2、2026-12-09 改訂）
数値は `shared/specs/monoscope.json`（`schemaVersion: 2`。v1 の ops 方式は廃止）。記号: `S = min(W,H)`、`g = floor(S/cellDivisor)`（`g < 1` は Unsupported）、`cx = floor(W/2)`、`cy = floor(H/2)`、`R = circleCells`、`Rp = R·g`。円は画素の端 `(cx, cy)` を中心とし、2倍座標 `X = 2(x − cx) + 1`、`Y = 2(y − cy) + 1` で判定する。画像の外は描かない。描く順:

1. 全面 `background`。
2. 格子: `(x − cx) mod g == 0` の列と `(y − cy) mod g == 0` の行を `grid`。
3. 縁の目盛り: `t = max(2, floor(g/4))`。上下端の t 行は `floor((x − cx)/g)` の偶奇で白/黒、続けて左右端の t 列は `floor((y − cy)/g)` の偶奇で白/黒。
4. 四隅の円: `nx = floor(cx/g)`、`ny = floor(cy/g)`、中心 `(cx ± (nx−1)g, cy ± (ny−1)g)`、半径 `rc = floor(7g/10)` の輪 `(2rc−1)² ≤ X'² + Y'² < (2rc+1)²`（X'・Y' はその中心からの2倍座標）と、`d = floor(7rc/10)` の斜め十字 `(px ± i, py + i)`、`i = −d…d`。すべて白。
5. 長辺側のブロック: 長辺のセル数 `n`、短辺 `m`（`W ≥ H` なら `n = nx`、`m = ny`）。列 `c = 0,1,…` を `n − 3 − 2c ≥ R` の間、距離 `k = n − 2 − 2c` セルに、長辺の両側に置く。内容は `blockSets[c mod 数]`。短辺方向に `b = −bmax…bmax`（`bmax = floor((m−3)/2)`、キー `"b"` のあるものだけ）、ブロックの中心の格子点は横長 `(cx ± k g, cy + 2b g)`、縦長 `(cx + 2b g, cy ± k g)`。2×2セルを画面の向きで左上・右上・左下・右下の順に内容の 0〜3 番。セルの中身は格子線を除く `(g−1)` 四方（左上 = 格子点 + (1,1)）で、色なら塗り、`{periodPx, orientation}` なら黒白の pixelPattern を局所座標で貼る。
6. 円の中身: 2Rp 四方の作業画像に `bands` を描き（行 `[(r0+R)g, (r1+R)g)`）、`X² + Y² < (2Rp)²` の画素だけ写す。帯の種類: `fill`、`renderer`（colorBars・gradient を帯の大きさで描いて貼る）、`burst`（N 区間 `[floor(i·w/N), floor((i+1)w/N))`、局所座標 lx で `2(lx mod p) < p` を白、他は黒）、`levels`（区間ごとの灰）、`stripes`（区間ごとに lx 偶数を色、奇数を黒）、`split`（左半分 `x < Rp` を colors[0]、右を colors[1]）。`text` は `sc = floor(S/textScaleDivisor) ≥ 1` のときだけ白で、帯の中央 `(Rp − floor(tw/2), floor((y0+y1)/2) − floor(7sc/2))` に描く（`{W}`・`{H}`・`{ID}` を置換、ID の既定は D01）。
7. 中心: 行 cy の `[cx−g, cx)` を黒、`[cx, cx+g]` を白。列 cx の `[cy−g, cy+g]` を白。小円 `(2g−1)² ≤ X²+Y² < (2g+1)²` は `x < cx` で黒、他は白。
8. 大円 `(2Rp−1)² ≤ X²+Y² < (2Rp+1)²` を白。
9. 外周1pxを白。

検算用の SHA-256 は `shared/fixtures/patterns.json` と `web/tests/patterns.test.mjs`。

## PCM信号
`shared/specs/audio-signals.json` が原本。48kHz・2ch・PCM16LE。
- 量子化: `rint(x*32767)`（偶数丸め）、`[-32768, 32767]` に飽和。読み戻しは `/32767`。
- サンプル数: `round(dur*fs)`。各セグメントの位相は0から開始。
- tone: `A sin(2πfn/fs)`、`A = 10^(peakDbfs/20)`。clip指定時は `clip(sin, ±c)/c` を `rmsMatchPeakDbfs` のクリーン正弦波とRMS一致させる。
- sweep: `φ(t) = 2π f0 (e^{kt}-1)/k`、`k = ln(f1/f0)/T`。
- noise: SplitMix64（seed指定、上位53bitで[0,1)）→ `2u-1` → rFFTで帯域外を0、pinkは `1/√f` → 逆FFT → 最大絶対値で正規化してピーク合わせ。
- burst: 対称Hann窓 `0.5-0.5cos(2πi/(N-1))`、`N = round(cycles/f*fs)`。追加フェードなし。
- フェード: tone/sweep/noise の両端に `fadeMs` の半Hann（`0.5-0.5cos(π(i+0.5)/n)`）。
- ルーティング: L / R / LR（同値）/ L-R（Rは符号反転）/ pan（等電力 `θ=(pan+1)π/4`、`L=cosθ`、`R=sinθ`）。
- 先頭 `leadInSec`・末尾 `tailSec` は無音。区間の開始・終了サンプルは `shared/fixtures/audio.json`。
- 生成時に全体ピークが `safety.maxPeakDbfs`（-6dBFS）を超えるとエラー。
- 再生成の比較は±1LSBまで許容（FFTの浮動小数点差）。

## U03 測定用音源
値の原本は `shared/specs/signals.json` です。出力の fs で倍精度計算し、最後に float32 にします。A = 10^(−18/20)、R = A/√2。top = min(20000, fs/2 − 1000)。
サイン波は N = 2fs、x[n] = A sin(2πfn/fs)。デュアルトーンも N = 2fs で、振幅比 r:1 のとき a2 = A/√(r²+1)、a1 = r a2 とし、両正弦波を加算します。
スイープは N = 10fs、t = n/fs、k = ln(top/20)/10 として x = A sin(2π·20·(exp(kt)−1)/k)。両端 30 ms に 0.5−0.5 cos(π(i+0.5)/fadeN) の窓を掛けます。
ノイズは N = 2^(19 + max(0, round(log2(fs/48000))))。ceil(20N/fs) から floor(top N/fs) の各 k に、白は m=1、ピンクは m=1/√k を置きます。U02 と同じ乱数を初期値 1 から引き、位相を 2πu とします。逆 FFT で cos 成分を合成し、g = R/√(Σm²/2) で正規化します。
両版の検査値は `shared/fixtures/signals.json` にあります。ピーク上限は −6 dBFS。スイープ以外の実効値を R に揃えます。
