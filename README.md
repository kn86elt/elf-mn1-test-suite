# ELF-MN1 Test Suite

ELF-MN1の機能テスト用Unityアプリケーションの雛形です。通常のディスプレイ/オーディオテストとして利用できます。

**ブラウザで使う: https://kn86elt.github.io/elf-mn1-test-suite/**

**Windows で使う（試用版）: [Releases](https://github.com/kn86elt/elf-mn1-test-suite/releases) から zip をダウンロード**

個人が作成している非公式のアプリです。Sony とは関係がなく、承認も受けていません。Unity版は、Windows 10 の PC につないだ ELF-MN1 で動作を確かめました（作者の手元の 1 台だけです）。Web版は ELF-MN1 では確かめていません。

| ホーム | D01 テストカード | Audio（A06 スイープ） | 3D デモ |
|---|---|---|---|
| <img src="docs/images/home.png" width="200" alt="ホーム画面"> | <img src="docs/images/d01.png" width="200" alt="D01 テストカード"> | <img src="docs/images/audio.jpg" width="200" alt="A06 スイープの再生中"> | <img src="docs/images/demo.png" width="200" alt="浅い部屋で弾むチェッカー柄のボール（ELF-MN1 の左目の絵）"> |

どれも ELF-MN1 の画面と同じ 1080×2160 です。3D デモは、Unity版が ELF-MN1 に描く左目の絵です（Sony の SDK の実機なしモードで撮影）。ほかの 3 枚は Web版の画面で、Audio は ELF-MN1 での表示に合わせて操作パネルを外しています。

## できること
| 分類 | 内容 |
|---|---|
| Display | テストカード、単色、カラーバー、階調、画素、テキスト、ガンマ目安、動体など 13 項目 |
| Audio | 左右、位相、定位、音量差、クリップ比較、スイープ、ノイズ、無音、映像と音のずれなど 11 項目。レベルメーター、スペクトル、スコープ付きで、外観を選べます |
| Demo | チェッカーボードの部屋で弾むボールの 3D デモ。ブラウン管風の表示もできます |
| 本体情報 | ELF-MN1 の本体の情報、温度、設定の値と、見ている人の位置（Unity版だけ） |

目で見て、耳で聴いて確かめるためのアプリです。測定器の代わりにはならず、製品の合否も判定しません。結果は記録せず、外部にも送信しません。

Windows 用の Unity版は、ELF-MN1 をつなぐと、3D デモを立体で、Audio の画面を奥行きのある層で表示します。本体情報のタブでは、見ている人の位置を ELF-MN1 の画面に出して、視点追跡を確かめられます。立体視のテストは、まだありません。

## 使い方
- ホームで項目を選ぶか、「最初から開始」を押します。Audio の「最初から(自動進行)」は、再生が終わるたびに次へ進みます。
- 次へ: クリック・タップ、`↓`　／　戻る: `↑`　／　終了: `Esc`
- 操作パネル: ダブルクリック、長押し、`I`
- そのほかの操作と各テストの見かたは、画面の「ヘルプ」にあります。

**音量は下げてから始めてください。** 色や明るさは、OS やブラウザの設定（HDR、カラープロファイル、ズーム）でも変わります。ブラウザのズームは 100% にしてください。

最近のブラウザで動きます。3D デモには WebGL2 が必要です。表示は日本語だけです（英語は今後対応する予定です）。

## 手元で動かす
Python 3.12 以上が必要です。

```bash
python tools/serve_web.py
```

http://127.0.0.1:8086/ を開きます。`index.html` を直接開いても動きません。

ほかの Web サーバーに置くときは、`python tools/sync_web.py` を実行してから `web/` の `index.html`・`styles.css`・`src/`・`shared/` を置きます。`.js` は `text/javascript` で配信してください。

## 開発
```text
shared/   テストの一覧、文言、画像と音声の素材（共通の原本）
tools/    素材の生成と検証、ローカル配信
web/      Web版（外部ライブラリなし）
docs/     模様と音声信号の実装仕様
```

検査には Node.js 20 以上も必要です。

```bash
python -m pip install -r tools/requirements.txt
```
```bash
python -m unittest discover -s tools/tests -t tools
```
```bash
python tools/generate_assets.py --check
```
```bash
cd web && node --test
```

このリポジトリは、開発用のリポジトリから区切りごとに書き出しています。Unity版は試用版の zip だけを公開していて、ソースはまだ含みません。

## ライセンス
- コードと文書: [MIT License](LICENSE)
- 生成した画像・音声（`shared/assets/`）と 5×7 フォント（`shared/specs/font5x7.json`）: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/deed.ja)

ELF-MN1 は Sony の製品です。製品名は、対象の機器を示すためだけに使っています。
