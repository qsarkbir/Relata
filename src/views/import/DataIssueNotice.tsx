import { useId, useState } from 'react';
import { useStore } from 'zustand';
import { issueOwners } from '../../core/model';
import type { Dataset } from '../../core/model';
import type { ProjectWarning } from '../../io/project';
import { workspaceStore } from '../../state';
import { useData, useProjectNotice, useT } from '../hooks';
import { describeWarning } from '../projectDescribe';
import { Icon } from '../ui/icons';
import { importReportStore } from './importReport';
import type { WizardWarning } from './model';
import { Warnings } from './Warnings';

/** 開いたファイルの警告が無いときの空の並び（描画のたびに新しい配列を作らない）。 */
const NO_PROJECT_WARNINGS: readonly ProjectWarning[] = [];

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

/** {@link DataIssueDetails} の props。 */
interface DetailsProps {
  readonly dataset: Dataset;
  /** そのデータを読み込んだときのウィザードの警告。無ければ null。 */
  readonly reported: readonly WizardWarning[] | null;
  readonly projectWarnings: readonly ProjectWarning[];
  /** 「表で見る」で表へ移ったとき。 */
  readonly onShown: () => void;
}

/**
 * 札を開いたときの中身（件数の内訳、「表で見る」、一覧）。
 *
 * 【なぜ】部品を分け、開いたときだけ描く。問題が数千件あると、畳んだまま一覧を作るだけで画面が重くなる
 * （PR #91 のレビュー）。
 *
 * @param props - データ、警告、表へ移ったときの処理
 * @returns 中身
 */
function DataIssueDetails({ dataset, reported, projectWarnings, onShown }: DetailsProps) {
  const t = useT();
  const warnings = noticeWarnings(dataset, reported);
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
    // 【なぜ】問題の件数は表の切り替え（「問題のあるノードだけ」）の名前に残るので、知らせが無くても見失わない。
    onShown();
  };
  return (
    <>
      {warnings.length > 0 && (
        <>
          <p>
            {t(errors > 0 ? 'issues.notice.errors' : 'issues.notice.warnings', {
              errors: String(errors),
              warnings: String(warnings.length - errors),
            })}{' '}
            {nodeCount + edgeCount > 0 &&
              t('issues.notice.rows', { nodes: String(nodeCount), edges: String(edgeCount) })}
          </p>
          {nodeCount + edgeCount > 0 && (
            <button type="button" onClick={showInTable}>
              {t('issues.notice.showInTable')}
            </button>
          )}
          <Warnings warnings={warnings} />
        </>
      )}
      {projectWarnings.length > 0 && (
        <ul className="project-warnings" aria-label={t('project.warnings.label')}>
          {projectWarnings.map((w, i) => (
            // 【なぜ】警告には安定した ID が無いので、位置を key にする（一覧は読み込みごとに作り直す）。
            <li key={i}>{describeWarning(w, t)}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * 読み込みの問題の知らせ（FR-IN-06、D-83、D-87）。畳んだ 1 行の札で、× を 1 回押すと消える。
 *
 * 中身は、データに残る問題（D-83）と、プロジェクトのファイルを開いたときの警告（読み飛ばした項目など。
 * FR-IN-08）。押すと開いて、件数の内訳、「表で見る」、一覧を出す。「表で見る」で、データ表示の表へ移り、
 * 問題のある行だけを出す（ノードとエッジの両方。問題のある方を先に）。移ったら知らせは閉じる。
 *
 * 置き場所は呼ぶ側が決める（図では左下の要約の上、データ表示と狭い画面では画面の下の 1 行）。
 * 【なぜ】以前は画面の上端の中央に出していた。史料の欠損のように直しようのない問題もあり、そのたびに
 * 目立つ場所を占めるのは煩わしい（2026-12-23 の利用者の指摘）。読み込めなかった失敗は、今までどおり
 * 上端の中央に出す（`ProjectNotice`）。
 *
 * @returns 知らせ。問題が無いか、消したときは null
 */
export function DataIssueNotice() {
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const report = useStore(importReportStore, (s) => s.report);
  const dismissed = useStore(importReportStore, (s) => s.dismissed);
  const projectWarnings = useProjectNotice((s) => s.report?.warnings) ?? NO_PROJECT_WARNINGS;
  // 【なぜ】開いているかを真偽ではなく「どのデータの札を開いたか」で持つ。別のファイルを開く（同じファイルの
  //   読み直しも）と Dataset は別の値になるので、必ず畳んだ状態から始まり、一覧の中の開閉も作り直される。
  const [openFor, setOpenFor] = useState<Dataset | null>(null);
  const bodyId = useId();
  if (dataset === null || dismissed === dataset) return null;
  const open = openFor === dataset;
  // 【なぜ】別のファイルを開くなどでデータが替われば、前の読み込みの警告は使わない（データと組にして持つ）。
  const reported = report?.dataset === dataset ? report.warnings : null;
  // 畳んでいる間は件数だけを数える（一覧は、開いたときに DataIssueDetails が作る）。
  const total = (reported ?? dataset.issues ?? []).length + projectWarnings.length;
  if (total === 0) return null;
  const dismiss = () => {
    importReportStore.getState().dismiss(dataset);
  };
  return (
    <section className="data-issue-notice" aria-label={t('issues.notice.label')}>
      <div className="data-issue-head">
        <button
          type="button"
          className="data-issue-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => {
            setOpenFor(open ? null : dataset);
          }}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>{' '}
          {t('issues.notice.summary', { count: String(total) })}
        </button>
        <button
          type="button"
          className="shell-icon-button shell-icon-button-sm"
          aria-label={t('issues.notice.dismiss')}
          title={t('issues.notice.dismiss')}
          onClick={() => {
            dismiss();
            // 押したボタンが無くなってフォーカスが消えるので、画面の先頭のメニューのボタンへ移す。
            document.querySelector<HTMLElement>('.shell-search button')?.focus();
          }}
        >
          <Icon name="close" />
        </button>
      </div>
      <div id={bodyId} className="data-issue-body" hidden={!open}>
        {open && (
          <DataIssueDetails
            dataset={dataset}
            reported={reported}
            projectWarnings={projectWarnings}
            onShown={dismiss}
          />
        )}
      </div>
    </section>
  );
}
