import { useStore } from 'zustand';
import { useData, useT } from '../hooks';
import { importReportStore } from './importReport';
import { Warnings } from './Warnings';

/**
 * 表の読み込みの警告（折りたたみ）。確定したデータが今のデータで、警告があるときだけ出す。
 *
 * @returns 警告の折りたたみ。出さないときは null
 */
export function ImportReport() {
  const t = useT();
  const dataset = useData((s) => s.dataset);
  const report = useStore(importReportStore, (s) => s.report);
  // 【なぜ】別のファイルを開くなどでデータが替われば、前の読み込みの警告は出さない（データと組にして持つ）。
  if (report?.dataset !== dataset || report.warnings.length === 0) return null;
  return (
    <details className="import-report">
      <summary>{t('import.report', { count: String(report.warnings.length) })}</summary>
      <Warnings warnings={report.warnings} />
    </details>
  );
}
