/** 使用ライブラリ 1 件。 */
export interface LibraryInfo {
  /** npm のパッケージ名。`package.json` の `dependencies` のキーと一致させる。 */
  readonly name: string;
  readonly license: string;
}

/**
 * 画面に出す使用ライブラリの一覧（FR-UI-05）。実行時に使う依存（`dependencies`）だけを手で書く。
 *
 * 依存を足したら、ここにも足す。`libraries.test.ts` が `package.json` との一致を確かめる（D-25）。
 */
export const LIBRARIES: readonly LibraryInfo[] = [
  { name: '@deck.gl/core', license: 'MIT' },
  { name: '@deck.gl/extensions', license: 'MIT' },
  { name: '@deck.gl/layers', license: 'MIT' },
  { name: '@deck.gl/mapbox', license: 'MIT' },
  { name: 'bidi-js', license: 'MIT' },
  { name: 'comlink', license: 'Apache-2.0' },
  { name: 'd3-geo', license: 'ISC' },
  { name: 'graphology', license: 'MIT' },
  { name: 'graphology-communities-louvain', license: 'MIT' },
  { name: 'graphology-metrics', license: 'MIT' },
  { name: 'graphology-layout-forceatlas2', license: 'MIT' },
  { name: 'harfbuzzjs', license: 'MIT' },
  { name: 'maplibre-gl', license: 'BSD-3-Clause' },
  { name: 'react', license: 'MIT' },
  { name: 'react-dom', license: 'MIT' },
  { name: 'xlsx', license: 'Apache-2.0' },
  { name: 'zustand', license: 'MIT' },
];

/** 使用フォント 1 件（このサイトから配信する。外部には接続しない。NFR-02）。 */
export interface FontInfo {
  readonly name: string;
  readonly license: string;
  /**
   * 使う場所。`screen` は画面の文字（`src/app/fonts.css`、D-88）、`pdf` は PDF の書き出し（D-43）。
   *
   * 【なぜ】同じ書体を両方で使うことがある（Noto Naskh Arabic）。1 行にまとめて見せるため、配列で持つ。
   */
  readonly usedIn: readonly ('screen' | 'pdf')[];
  /** PDF の書き出しが読み込むファイル（`public/fonts/` 以下）。画面だけの書体には無い。 */
  readonly pdfFile?: string;
  /** ライセンス全文のファイル名（`public/fonts/` 以下）。 */
  readonly licenseFile: string;
  /** 著作権表示。 */
  readonly copyright: string;
}

/**
 * 画面に出す使用フォントの一覧（FR-UI-05、D-43、D-88）。
 *
 * PDF 用のファイルは `public/fonts/`、画面用のファイルは `src/app/fonts/` にある。ライセンス全文（SIL Open Font
 * License 1.1）は、どちらも `public/fonts/` に置く。`libraries.test.ts` が、書体の過不足と、ライセンス全文の中の著作権表示との一致を確かめる。
 */
export const FONTS: readonly FontInfo[] = [
  {
    name: 'Inter',
    license: 'OFL-1.1',
    usedIn: ['screen'],
    licenseFile: 'OFL-Inter.txt',
    copyright: 'Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)',
  },
  {
    name: 'Noto Sans',
    license: 'OFL-1.1',
    usedIn: ['pdf'],
    pdfFile: 'NotoSans-Regular.ttf',
    licenseFile: 'OFL-NotoSans.txt',
    copyright:
      'Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)',
  },
  {
    name: 'Noto Sans JP',
    license: 'OFL-1.1',
    usedIn: ['pdf'],
    pdfFile: 'NotoSansJP-Regular.ttf',
    licenseFile: 'OFL-NotoSansJP.txt',
    copyright: 'Copyright 2014-2021 Adobe (http://www.adobe.com/)',
  },
  {
    name: 'Noto Naskh Arabic',
    license: 'OFL-1.1',
    usedIn: ['screen', 'pdf'],
    pdfFile: 'NotoNaskhArabic-Regular.ttf',
    licenseFile: 'OFL-NotoNaskhArabic.txt',
    copyright: 'Copyright 2022 The Noto Project Authors (https://github.com/notofonts/arabic)',
  },
];
