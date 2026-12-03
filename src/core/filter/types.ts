/**
 * フィルタの型（FR-FL-01〜06、設計書 §6.1、D-21）。
 *
 * フィルタは関数ではなく「データ」として持つ。そのため、保存（FR-PJ-01）、
 * 元に戻す（FR-FL-10）、一覧表示（FR-FL-08）が、値の複製と比較だけで済む。
 */
import type { GeoBBox, GeoSource } from '../geo';
import type { Certainty, DayNumber, MissingReason, NodeId, NodeTypeId } from '../model';

// 【TS】「ブランド型」。ふつうの文字列を FilterId として渡す取り違えを、コンパイル時に防ぐ
//       （仕組みは model/ids.ts の NodeId と同じ。実行時にはただの文字列）。
/** フィルタの識別子。個別の解除（FR-FL-08）と置き換えで、どのフィルタかを指すのに使う。 */
export type FilterId = string & { readonly __brand: 'FilterId' };

/**
 * 文字列を FilterId にする。
 *
 * @param s - ID の文字列（空文字は不可）
 * @returns FilterId
 * @throws RangeError 空文字のとき
 */
export function toFilterId(s: string): FilterId {
  // 【なぜ】空の ID は「ID が無い」状態と区別できないため拒否する（model/ids.ts と同じ方針）。
  if (s.length === 0) throw new RangeError('FilterId は空文字にできません');
  return s as FilterId; // 理由: ブランドは型の上だけの印で、ここが唯一の変換点
}

/** フィルタをかける対象。ノード用とエッジ用を別々に持つ（FR-FL-01、filter-audit #6）。 */
export type Target = 'node' | 'edge';

/** 欠損の扱い。数値と時間の範囲で、欠損を含めるか除くか（FR-FL-06）。既定の画面は 'exclude'。 */
export type MissingPolicy = 'include' | 'exclude';

/**
 * ファセットの項目。値そのものか、理由つきの欠損（FR-FL-06）。
 *
 * 【なぜ】欠損を文字列 "undefined" で表さない（filter-audit #10）。値と欠損は型で別物にする。
 * 値は `String(元の値)` で、数値の 3 も文字列の "3" も同じ項目になる（D-21）。
 */
export type CategoryKey =
  | { readonly kind: 'value'; readonly value: string }
  | { readonly kind: 'missing'; readonly reason: MissingReason };

/** テキスト検索の照合の強さ。'loose' は表記の揺れを無視（FR-FL-12）、'strict' は NFC 正規化だけ。 */
export type TextMatching = 'loose' | 'strict';

/** 時間フィルタの判定。'overlaps' は範囲と重なる（既定）、'within' は範囲に収まる（FR-FL-03）。 */
export type TimeMatch = 'overlaps' | 'within';

/**
 * 時間フィルタが見る日付の出どころ（D-35）。
 *
 * - `span`: 要素の `time`（期間）。従来の意味。
 * - `attr`: 日付の属性（`valueType: 'date'`）。Palladio 式の 1 表の読み込みでは日付が
 *   属性になり、`time` だけでは時間で絞り込めないため。複数値の日付はどれか 1 つが条件に合えば通す。
 */
// 【TS】判別共用体。`kind` が 'attr' のときだけ `attr`（属性のキー）を持つ。
export type TimeSource =
  { readonly kind: 'span' } | { readonly kind: 'attr'; readonly attr: string };

/**
 * エゴネットワークの段数（中心から何本のエッジでたどれるノードまでを残すか。D-72）。
 *
 * 【なぜ】3 段までに限る。人物のネットワークは 3〜4 段でほぼ全体に広がり（「小さな世界」）、
 * それより深い段数は絞り込みとして意味を持ちにくいため。
 */
export type EgoDepth = 1 | 2 | 3;

/** エゴネットワークの段数の一覧（画面の選択肢の並びの基準にもなる）。 */
export const EGO_DEPTHS = [1, 2, 3] as const satisfies readonly EgoDepth[];

/**
 * エゴネットワークで、有向のエッジをどちらの向きにたどるか（D-72）。
 *
 * - `both`: 向きを無視してたどる（既定。無向のグラフではこれだけを使う）
 * - `out`: 中心から出ていく向き（中心が送った書簡の受け手、その受け手が送った相手…）
 * - `in`: 中心へ入ってくる向き（中心に書簡を送った人、その人に送った人…）
 */
export type EgoDirection = 'both' | 'out' | 'in';

/** エゴネットワークの向きの一覧。外から来た値の検査に使う。 */
export const EGO_DIRECTIONS = ['both', 'out', 'in'] as const satisfies readonly EgoDirection[];

/**
 * 確からしさのフィルタの項目。`certainty` を持たない要素は 'unspecified'（D-37）。
 *
 * 【なぜ】「指定なし」を Certainty の値にせず、フィルタの項目としてだけ持つ。
 * データ側は欠損の `undefined` のままにして、書き出しを増やさないため。
 */
export type CertaintyKey = Certainty | 'unspecified';

/** 確からしさのフィルタの項目の一覧（画面の並びの基準にもなる）。 */
export const CERTAINTY_KEYS = [
  'certain',
  'probable',
  'possible',
  'unspecified',
] as const satisfies readonly CertaintyKey[];

// 【TS】`readonly` は書き換え不可の印で、`readonly T[]` は要素の追加や代入ができない配列の型。
//       FilterState を不変の値として扱う約束（§6.3）を、型で守らせる。
// 【TS】`switch (def.kind)` の各 case の中では、
//       TypeScript がその種類の項目（`include` や `min` など）を使えるようにしてくれる。
/**
 * フィルタ 1 つの定義。
 *
 * - `category`: 属性の値（複数値ならどれか 1 つ）が `include` のどれかに当たれば通す。
 * - `range`: 数値の範囲（両端を含む）。`min`/`max` の片方だけでもよい。
 * - `time`: 日付（`source` が `span` なら期間、`attr` なら日付の属性）が [from, to] と重なる、または収まる。
 * - `text`: ラベル（エッジなら relation）と文字列の属性値への部分一致。
 * - `nodeType`: ノード型で絞る（ノード専用なので `target` を持たない）。
 * - `nodeSet`: ID が `include` に含まれるノードだけ通す（ノード専用。範囲選択から作る。`passTypes` の型のノードは常に通す。D-41）。
 * - `certainty`: 確からしさが `include` のどれかに当たれば通す（D-37）。
 * - `geo`: ノードの座標が `bbox` に入れば通す（ノード専用。D-58）。座標は `source`（D-46）から取る。
 *   座標のないノード（理由は問わない）は `missing` に従う。`passTypes` の型のノードは常に通す（D-41）。
 * - `ego`: 中心のノードから `depth` 段までにあるノードだけを残す（エゴネットワーク。D-72）。
 *   他のフィルタと違い、ネットワークの構築と二部グラフの射影の**後**のグラフで段数を数える
 *   （他のフィルタ → 構築 → 射影 → エゴ の順）。`applyFilters` の段階では何も絞らない（T4-04 で後段に足す）。
 */
export type FilterDef =
  | {
      readonly id: FilterId;
      readonly kind: 'category';
      readonly target: Target;
      readonly attr: string;
      readonly include: readonly CategoryKey[];
    }
  | {
      readonly id: FilterId;
      readonly kind: 'range';
      readonly target: Target;
      readonly attr: string;
      readonly min?: number;
      readonly max?: number;
      readonly missing: MissingPolicy;
    }
  | {
      readonly id: FilterId;
      readonly kind: 'time';
      readonly target: Target;
      readonly source: TimeSource;
      /** 範囲の始まり（JDN）。無ければ開いた端（−∞）。`from` と `to` の両方が無いのは不正（check が報告）。 */
      readonly from?: DayNumber;
      /** 範囲の終わり（JDN）。無ければ開いた端（+∞）。 */
      readonly to?: DayNumber;
      readonly match: TimeMatch;
      readonly missing: MissingPolicy;
    }
  | {
      readonly id: FilterId;
      readonly kind: 'text';
      readonly target: Target;
      readonly query: string;
      readonly matching: TextMatching;
    }
  | {
      readonly id: FilterId;
      readonly kind: 'nodeType';
      readonly include: readonly NodeTypeId[];
    }
  | {
      readonly id: FilterId;
      readonly kind: 'nodeSet';
      readonly include: readonly NodeId[];
      /**
       * この型のノードは `include` に関係なく通す（任意）。
       * 【なぜ】二部グラフの射影の適用中は、フィルタが射影の前にかかる（D-39）。射影先の型の ID だけを
       * `include` に入れると、仲介の型（組織など）が全部落ちてエッジが 0 本になる。仲介の型を通すために使う。
       */
      readonly passTypes?: readonly NodeTypeId[];
    }
  | {
      readonly id: FilterId;
      readonly kind: 'certainty';
      readonly target: Target;
      readonly include: readonly CertaintyKey[];
    }
  | {
      readonly id: FilterId;
      readonly kind: 'geo';
      /**
       * 座標の出どころ。
       * 【なぜ】フィルタが自分で持つ。`applyFilters(dataset, filterState)` が引数だけで決まるようにし、
       * 画面の出どころの設定を変えても、作った範囲の意味が変わらないようにする（時間フィルタの `source` と同じ。D-35）。
       */
      readonly source: GeoSource;
      readonly bbox: GeoBBox;
      /** 座標のないノード（列が無い、欠損、数でない、範囲外）を含めるか除くか。 */
      readonly missing: MissingPolicy;
      /**
       * この型のノードは座標に関係なく通す（任意）。
       * 【なぜ】射影の適用中は、仲介の型（組織など）に座標が無く、全部落ちてエッジが 0 本になるため（`nodeSet` と同じ。D-41）。
       */
      readonly passTypes?: readonly NodeTypeId[];
    }
  | {
      readonly id: FilterId;
      readonly kind: 'ego';
      /**
       * 中心のノードの ID。
       * 【なぜ】ラベル（名前）ではなく ID で持つ。同名異人（同じ名前の別の学者など）を取り違えないため。
       */
      readonly center: NodeId;
      readonly depth: EgoDepth;
      /** 有向のエッジをたどる向き。無向のグラフでは `both` だけが意味を持つ。 */
      readonly direction: EgoDirection;
    };

/** フィルタの種類の一覧。外から来た値の検査に使う。 */
// 【TS】`FilterDef['kind']` は「FilterDef の kind の型」を取り出す書き方（インデックスアクセス型）。
//       FilterDef に種類を足すと自動で追従する。`as const satisfies readonly X[]` は、
//       値を「文字列リテラルの読み取り専用タプル」として固定しつつ（as const）、
//       X の要素として正しいかを検査する（satisfies）。書き間違いと、型の拡張の取りこぼしを防ぐ。
export const FILTER_KINDS = [
  'category',
  'range',
  'time',
  'text',
  'nodeType',
  'nodeSet',
  'certainty',
  'geo',
  'ego',
] as const satisfies readonly FilterDef['kind'][];

/** エッジの表示の規則。'both-ends' は両端が通過（既定）、'either-end' は片端でも通過（FR-FL-04）。 */
export type EdgeRule = 'both-ends' | 'either-end';

/**
 * フィルタ全体の状態。変更不可の値として扱い、変えるときは新しい値を作る（§6.3）。
 *
 * 【なぜ】適用中のフィルタの一覧（FR-FL-08）は `filters` そのもの。表示用に別の一覧を持たない
 * （filter-audit #2、#3: 一覧と実際の絞り込みがずれた旧版の不具合を、構造的に防ぐ）。
 */
export interface FilterState {
  readonly filters: readonly FilterDef[];
  readonly edgeRule: EdgeRule;
  /** 孤立ノード（表示されるエッジが無いノード）を表示するか（FR-FL-05）。 */
  readonly showIsolated: boolean;
}

/** 何もフィルタをかけていない既定の状態。両端の規則、孤立ノードは表示しない。 */
export const DEFAULT_FILTER_STATE: FilterState = {
  filters: [],
  edgeRule: 'both-ends',
  showIsolated: false,
};
