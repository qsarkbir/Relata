/**
 * データの問題（読み込み時に見つかった、ノードやエッジ 1 件に結び付く問題）の型。
 *
 * 【なぜ】以前は、読み込みの途中で 1 件でもエラーがあると、データ全体を読み込まなかった（D-34）。
 * 公開されているデータセット（エッジ表が、ノード表に無い人物を 1 人だけ参照しているものなど）で先へ進めず、
 * どこが悪いかも長い一覧からしか分からなかった。2026-12-16 の利用者の指示で、問題のある行も
 * 「できるだけ読み込んだうえで」問題を持たせ、表で問題のある行だけを抜き出せるようにした（設計書 D-83）。
 * 問題はデータの性質なので Dataset に持たせ、プロジェクトファイルにも保存する（開き直しても抜き出せる）。
 */
import type { LocalizedText } from '../util/localized';
import type { EdgeId, NodeId } from './ids';

/** 問題の重さ。`error` は値を持てなかった・仮のノードを作ったなど、`warning` は知らせるだけのもの。 */
export type DataIssueSeverity = 'error' | 'warning';

/** 取りうる重さの一覧。外から来た値の検査に使う。 */
export const DATA_ISSUE_SEVERITIES = [
  'error',
  'warning',
] as const satisfies readonly DataIssueSeverity[];

// 【TS】判別共用体。`entity` が 'node' なら `id` は NodeId、'edge' なら EdgeId。
/**
 * ノードまたはエッジ 1 件に結び付いた問題。
 *
 * `code` は読み込みの警告の種類（`unknown-node`、`invalid-date` など。一覧は `src/io/table/dataset.ts`）。
 * 画面はこの `code` で言語ごとの名前を引き、知らない `code` は「その他の問題」として出す。
 * 【なぜ】`code` を core で列挙しない。読み込みの種類（表、旧 Palladio、GEXF など）が増えるたびに
 * core を変えずに済むようにし、古い版のファイルの知らない種類でも開けるようにするため。
 */
export type DataIssue = (
  | { readonly entity: 'node'; readonly id: NodeId }
  | { readonly entity: 'edge'; readonly id: EdgeId }
) & {
  readonly code: string;
  readonly severity: DataIssueSeverity;
  /** 元の表の行番号（見出しの行を 1 行目と数える）。分からなければ持たない。 */
  readonly row?: number;
  /** 元の表の列名。 */
  readonly column?: string;
  /**
   * 詳しい説明の日本語の文（元の値を含む）。画面は `text` があればそちらを今の言語で訳して出す。
   * 【なぜ】残す。`text` の無い古いファイル（2026-12-17 より前に保存）と、`text` を知らない古い版のアプリが
   *   読めるようにするため（版を上げずに済む。設計書 D-85）。
   */
  readonly message: string;
  /** 詳しい説明（訳す前の文。辞書のキーと差し込む値。設計書 D-85）。古いファイルには無い。 */
  readonly text?: LocalizedText;
};

/**
 * 問題のあるノードとエッジの ID の集合を作る。
 *
 * 計算量: O(問題の数)。
 *
 * @param issues - データの問題の一覧（無ければ空の集合を返す）
 * @param severity - 指定すれば、その重さの問題だけを数える
 * @returns 問題のあるノードの ID とエッジの ID
 */
export function issueOwners(
  issues: readonly DataIssue[] | undefined,
  severity?: DataIssueSeverity,
): { readonly nodes: ReadonlySet<NodeId>; readonly edges: ReadonlySet<EdgeId> } {
  const nodes = new Set<NodeId>();
  const edges = new Set<EdgeId>();
  for (const issue of issues ?? []) {
    if (severity !== undefined && issue.severity !== severity) continue;
    if (issue.entity === 'node') nodes.add(issue.id);
    else edges.add(issue.id);
  }
  return { nodes, edges };
}
