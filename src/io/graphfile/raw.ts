/**
 * GEXF と GraphML から読み取った、形式に共通の中間の形（FR-IN-10）。
 *
 * 読み手（gexf.ts、graphml.ts）は XML をこの形にし、tables.ts がウィザードの 2 つの表に直す。
 * 【なぜ】列の用途を決める規則（`type` の属性を型の候補にする、など）を、形式ごとに書かずに 1 か所にまとめるため。
 */
import type { ValueType } from '../../core/model';
import type { GraphFilePosition, GraphFileSkipped } from './types';

/** 属性の宣言。 */
export interface RawAttr {
  /** ファイルの中の識別子（GEXF の `attribute` の `id`、GraphML の `key` の `id`） */
  readonly key: string;
  /** 利用者に見える名前（GEXF の `title`、GraphML の `attr.name`） */
  readonly name: string;
  /** 宣言された型。数と真偽値だけを伝える（文字列は中身から推定させる） */
  readonly type?: ValueType;
}

/** 時刻の値（文字列のまま）。 */
export interface RawTime {
  readonly start?: string;
  readonly end?: string;
}

/** ノード。 */
export interface RawNode extends RawTime {
  readonly id: string;
  readonly label?: string;
  /** 属性の識別子（`RawAttr.key`）→ 値 */
  readonly values: ReadonlyMap<string, string>;
}

/** エッジ。 */
export interface RawEdge extends RawTime {
  readonly id?: string;
  readonly source: string;
  readonly target: string;
  readonly directed: boolean;
  /** 重み（GEXF の `weight`）。GraphML は属性として読む */
  readonly weight?: string;
  /** 関係名（GEXF の `label`）。GraphML は属性として読む */
  readonly label?: string;
  readonly values: ReadonlyMap<string, string>;
}

/** 読み取ったグラフ全体。 */
export interface RawGraph {
  readonly title: string;
  readonly nodeAttrs: readonly RawAttr[];
  readonly edgeAttrs: readonly RawAttr[];
  readonly nodes: readonly RawNode[];
  readonly edges: readonly RawEdge[];
  readonly positions: ReadonlyMap<string, GraphFilePosition>;
  /**
   * 位置に使った属性の識別子（GraphML の `x`、`y` など）。表では「使わない」にする。
   * 【なぜ】図の見た目の値で、利用者の属性ではないため（Relata と Gephi が書き出す）。
   */
  readonly visualAttrKeys: ReadonlySet<string>;
  /** 時刻が数値（GEXF の `timeformat` が `double`・`integer`）か */
  readonly numericTime: boolean;
  readonly skipped: readonly GraphFileSkipped[];
}

/**
 * 宣言された型の名前を、ウィザードの値の型にする。
 *
 * 数（整数、実数）と真偽値だけを返す。文字列やリストは undefined にし、ウィザードが中身から推定する
 * （CSV と同じ扱い。年や日付を文字列で持つ属性を、日付として提案できるようにするため）。
 * @param name - GEXF の `type`、GraphML の `attr.type`
 * @returns 値の型。推定に任せるときは undefined
 */
export function declaredType(name: string | undefined): ValueType | undefined {
  // 【なぜ】宣言の無い属性は空文字列として比べ、既定（推定に任せる）に落とす。
  switch ((name ?? '').trim().toLowerCase()) {
    case 'int':
    case 'integer':
    case 'long':
    case 'float':
    case 'double':
    case 'bigdecimal':
    case 'biginteger':
    case 'short':
    case 'byte':
      return 'number';
    case 'boolean':
      return 'boolean';
    default:
      return undefined;
  }
}
