import { useStore } from 'zustand';
import { issueOwners } from '../../core/model';
import type { Dataset } from '../../core/model';
import { workspaceStore } from '../../state';
import { useData, useT } from '../hooks';
import { importReportStore } from './importReport';
import type { WizardWarning } from './model';
import { Warnings } from './Warnings';

/**
 * データの問題の一覧を、画面の一覧の形（WizardWarning）にそろえる。
 *
 * 【なぜ】読み込みの直後は、ウィザードの警告（読み込めなかった行も含む）をそのまま使う。プロジェクトを
 * 開き直したときはウィザードの警告が無いので、データに残る問題（D-83）から作る。
 *
 * @param dataset - 今のデータ
 * @param reported - そのデータを読み込んだときのウィザードの警告。無ければ null
 * @returns 一覧に出す問題
 */
function noticeWarnings(
  dataset: Dataset,
  reported: readonly WizardWarning[] | null,
): readonly WizardWarning[] {
  if (reported !== null) return reported;
  return (dataset.issues ?? []).map((issue) => ({
    table: issue.entity,
    ...(issue.row === undefined ? {} : { row: issue.row }),
    ...(issue.column === undefined ? {} : { column: issue.column }),
    code: issue.code,
    severity: issue.severity,
    message: issue.message,
    ...(issue.text === undefined ? {} : { text: issue.text }),
  }));
}

/**
 * データに問題があることの知らせ（FR-IN-06、D-83）。閉じられる 1 行の知らせと、畳んだ一覧。
 *
 * 「表で見る」で、データ表示の表へ移り、問題のある行だけを出す（ノードとエッジの両方。問題のある方を先に）。
 * 移ったら知らせは閉じる。
 * 【なぜ】以前は読み込みの警告を長い一覧のまま出していた。利用者は「どこが悪いか」を表で確かめて直したいので、
 * 一覧は畳み、表で抜き出せるようにした（2026-12-16 の利用者の指示）。
 *
 * @returns 知らせ。問題が無いか、閉じたときは null
 */
export function DataIssueNotice() {
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const report = useStore(importReportStore, (s) => s.report);
  const dismissed = useStore(importReportStore, (s) => s.dismissed);
  if (dataset === null || dismissed === dataset) return null;
  // 【なぜ】別のファイルを開くなどでデータが替われば、前の読み込みの警告は使わない（データと組にして持つ）。
  const warnings = noticeWarnings(dataset, report?.dataset === dataset ? report.warnings : null);
  if (warnings.length === 0) return null;
  const errors = warnings.filter((w) => w.severity === 'error').length;
  const owners = issueOwners(dataset.issues);
  const nodeCount = owners.nodes.size;
  const edgeCount = owners.edges.size;
  const showInTable = () => {
    const store = workspaceStore.getState();
    const table = store.table;
    // 問題のある方を表に出す（エッジの参照切れが多いので、ノードに無ければエッジ）。
    const target = nodeCount > 0 ? 'node' : 'edge';
    store.patchTable({
      target,
      node: nodeCount > 0 ? { ...table.node, issuesOnly: true } : table.node,
      edge: edgeCount > 0 ? { ...table.edge, issuesOnly: true } : table.edge,
    });
    store.patchWorkspace({ mainView: 'data', dataTab: 'table' });
    // 【なぜ】知らせは表の上に浮かぶので、表の切り替え（「問題のあるノードだけ」）を覆ってしまう。表へ移ったら閉じる。
    //   問題の件数は表の切り替えの名前に残るので、知らせが無くても見失わない。
    importReportStore.getState().dismiss(dataset);
  };
  return (
    <section
      className="project-notice data-issue-notice"
      data-has-errors={errors > 0}
      aria-label={t('issues.notice.label')}
    >
      <p>
        <strong>
          {t(errors > 0 ? 'issues.notice.errors' : 'issues.notice.warnings', {
            errors: String(errors),
            warnings: String(warnings.length - errors),
          })}
        </strong>{' '}
        {nodeCount + edgeCount > 0 &&
          t('issues.notice.rows', { nodes: String(nodeCount), edges: String(edgeCount) })}
      </p>
      {nodeCount + edgeCount > 0 && (
        <button type="button" onClick={showInTable}>
          {t('issues.notice.showInTable')}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          importReportStore.getState().dismiss(dataset);
        }}
      >
        {t('project.dismiss')}
      </button>
      <details className="data-issue-details">
        <summary>{t('issues.notice.details', { count: String(warnings.length) })}</summary>
        <Warnings warnings={warnings} />
      </details>
    </section>
  );
}
