# 画面の書体（D-88、T45-1）

画面の文字に使う書体。`../fonts.css` が読み込む。外部のサーバーには接続しない（NFR-02）。
PDF の書き出しに使う書体は `public/fonts/` にある。

| ファイル                                     | 大きさ | 使う文字                       |
| -------------------------------------------- | ------ | ------------------------------ |
| `inter-latin-wght-normal.woff2`              | 48 KB  | 基本のラテン文字、数字（必ず） |
| `inter-latin-ext-wght-normal.woff2`          | 85 KB  | 転写の文字、トルコ語など       |
| `inter-vietnamese-wght-normal.woff2`         | 10 KB  | 下の点（U+0323）などの結合記号 |
| `noto-naskh-arabic-arabic-wght-normal.woff2` | 94 KB  | アラビア文字                   |

- 1 行目のほかは、その文字が画面に出たときだけブラウザが読み込む。
- 入手元: npm パッケージ `@fontsource-variable/inter` 5.3.2、`@fontsource-variable/noto-naskh-arabic` 5.3.1 が配布する
  Google Fonts の可変フォント（文字の範囲で分けたもの）。配布されたファイルのまま置き、手を加えていない。
- ライセンスは SIL Open Font License 1.1。全文は `public/fonts/OFL-Inter.txt` と `public/fonts/OFL-NotoNaskhArabic.txt`。
- 更新するときは、パッケージの `index.css` の `unicode-range` も `fonts.css` に写す。
