/**
 * GEXF と GraphML の読み込みの型（FR-IN-10、D-74）。
 *
 * XML のファイルを、ノードの表とエッジの表（文字列の表）と、列ごとの用途の提案に直して、
 * 既存の読み込みウィザードに渡す。ここの型は画面に依存しない。
 */
import type { CalendarId, GraphMode, ValueType } from '../../core/model';
import type { TextTable } from '../table';

/** 読み込める形式。 */
export type GraphFileFormat = 'gexf' | 'graphml';

/** 列の用途の提案。ウィザードの用途（`ColumnRole`）と同じ名前のうち、ここで使うものだけ。 */
// 【TS】文字列リテラルの合併型。決まった文字列だけを許し、綴りの誤りを型検査で見つけられる。
export type GraphFileColumnRole =
  | 'ignore'
  | 'attr'
  | 'id'
  | 'label'
  | 'type'
  | 'source'
  | 'target'
  | 'directed'
  | 'relation'
  | 'weight'
  | 'lat'
  | 'lon'
  | 'start'
  | 'end'
  | 'certainty';

/** 1 列の提案。省略した項目は、ウィザードの既定（見出しと中身からの推定）に任せる。 */
export interface GraphFileColumnHint {
  readonly role: GraphFileColumnRole;
  /** 値の型。ファイルの属性の宣言（`attr.type`、`type`）から決める */
  readonly type?: ValueType;
  /** 日付の列の暦。元の表記（`time_label`）から日付を戻した列だけに付ける */
  readonly calendar?: CalendarId;
}

/** ウィザードに渡す 1 つの表と、列ごとの提案。 */
export interface GraphFileTable {
  /** 表の名前（ファイル名の代わりに画面に出す） */
  readonly name: string;
  /** 文字列の表。`hints` と列の順が同じ */
  readonly table: TextTable;
  readonly hints: readonly GraphFileColumnHint[];
}

/**
 * 読み込まなかったもの・読み替えたもの。画面で一覧にして示す（D-74「扱わず、警告に出す」）。
 *
 * - `nested-graph`: 入れ子のグラフ（GraphML のノードやエッジの中の `graph`、GEXF の入れ子の `nodes`・`pid`）
 * - `hyperedge`: GraphML のハイパーエッジ
 * - `port`: GraphML の port（エッジの端点の `sourceport`・`targetport` を含む）
 * - `extra-graph`: 2 つ目以降のグラフ。最初のグラフだけを読む
 * - `dynamic-value`: 時間で変わる属性の値（GEXF の `attvalue` の期間）。最初の値だけを読む
 * - `spells`: 複数の期間（GEXF の `spells`）。最も広い 1 つの期間にまとめた
 * - `numeric-time`: 数値の時刻（GEXF の `timeformat` が `double`・`integer`）。`asYear` なら年として読む
 * - `visual`: 図の見た目（色、大きさ、形、線の太さ）
 * - `graph-data`: グラフ全体の属性（GraphML の `graph` の `data`）
 * - `mutual`: GEXF の `mutual`（相互）のエッジ。無向として読んだ
 * - `invalid-edge`: 端点の無いエッジ。読まない
 * - `time-label`: 元の表記（`time_label`）から日付を戻せなかった。ISO 8601 の日付（西暦）で読む
 * - `open-start`: 始まりの無い期間（その向きに果てが無い）。Relata では表せないので、その要素の期間を読まない
 * - `open-end`: 終わりの無い期間。終わりを欠損（記載なし）として読む
 * - `open-approx`: 開区間の境界を日単位に直せなかった（時刻つき、数値の時刻）。閉区間として読む
 * - `time-unreadable`: 書式の読めない時刻の記述（GEXF 1.3 の `timestamps`・`intervals`）。読まない
 * - `invalid-directed`: GraphML のエッジの `directed` が真偽値でない。グラフの既定の向きで読む
 * - `position-attrs`: 座標として使ったので「使わない」にした属性（GraphML の `x`・`y`）
 * - `edge-id`: ID の無い、または重なるエッジに、他と重ならない ID を付けた
 */
// 【TS】判別共用体。`kind` の値で、どの項目を持つかが決まる。switch で分けると型が絞り込まれる。
export type GraphFileSkipped =
  | { readonly kind: 'nested-graph'; readonly count: number }
  | { readonly kind: 'hyperedge'; readonly count: number }
  | { readonly kind: 'port'; readonly count: number }
  | { readonly kind: 'extra-graph'; readonly count: number }
  | { readonly kind: 'dynamic-value'; readonly name: string; readonly count: number }
  | { readonly kind: 'spells'; readonly count: number }
  | { readonly kind: 'numeric-time'; readonly asYear: boolean }
  | { readonly kind: 'visual' }
  | { readonly kind: 'graph-data'; readonly name: string }
  | { readonly kind: 'mutual'; readonly count: number }
  | { readonly kind: 'invalid-edge'; readonly count: number }
  | { readonly kind: 'time-label'; readonly table: 'node' | 'edge' }
  | { readonly kind: 'open-start'; readonly count: number }
  | { readonly kind: 'open-end'; readonly count: number }
  | { readonly kind: 'open-approx'; readonly count: number }
  | { readonly kind: 'time-unreadable'; readonly count: number }
  | { readonly kind: 'invalid-directed'; readonly count: number }
  | { readonly kind: 'position-attrs'; readonly names: readonly string[] }
  | { readonly kind: 'edge-id'; readonly count: number };

/** ファイルにあったノードの座標（GEXF の `viz:position`、GraphML の `x`・`y`、yFiles の `Geometry`）。 */
export interface GraphFilePosition {
  /** 図の座標。y は下向き（SVG と同じ。ファイルが y 上向きなら符号を反転してある） */
  readonly x: number;
  readonly y: number;
}

/** 変換の結果。いつもノードの表とエッジの表の 2 表で読む。 */
export interface GraphFileImport {
  readonly format: GraphFileFormat;
  /** ファイルにある題名（GEXF の `meta` の `description`、GraphML の `graph` の `id` は使わない）。無ければ空 */
  readonly title: string;
  readonly nodes: GraphFileTable;
  readonly edges: GraphFileTable;
  /** エッジの向き。すべて有向なら `directed`、すべて無向なら `undirected`、混在なら `mixed` */
  readonly graphMode: GraphMode;
  /** ファイルのノードの ID → 座標。座標を持つノードだけ */
  readonly positions: ReadonlyMap<string, GraphFilePosition>;
  /** 元の表記から日付を戻した表と、その暦（Relata で書き出したファイルを読み直したとき） */
  readonly restoredTime: Readonly<Partial<Record<'node' | 'edge', CalendarId>>>;
  readonly skipped: readonly GraphFileSkipped[];
}
