import type { ReactNode } from 'react';
import { assertNever } from '../../core/util/assertNever';
import type { GraphFileImport, GraphFileSkipped } from '../../io/graphfile';
import { useT } from '../hooks';
import { tRich } from '../richText';
import { CALENDAR_LABELS } from './calendarLabels';

/** GEXF・GraphML のファイルの要約の引数。 */
interface GraphFileSummaryProps {
  /** 選んだファイルの名前 */
  readonly fileName: string;
  readonly result: GraphFileImport;
  /** ファイルの座標を最初の配置に使うか */
  readonly usePositions: boolean;
  readonly onUsePositions: (value: boolean) => void;
}

/**
 * GEXF・GraphML のファイルから読み取った件数、日付の復元、座標の選択、読み込まないものの一覧を示す
 * （FR-IN-10、D-74、R-52）。
 *
 * 【なぜ】ファイル名や属性名は利用者のデータ（アラビア文字のこともある）なので、`tRich` で `<bdi>` に隔てる。
 * @param props - ファイル名、変換の結果、座標の選択
 * @returns 要約の欄
 */
export function GraphFileSummary({
  fileName,
  result,
  usePositions,
  onUsePositions,
}: GraphFileSummaryProps) {
  const t = useT();
  const tableName = (table: 'node' | 'edge') =>
    t(table === 'node' ? 'import.graphfile.table.node' : 'import.graphfile.table.edge');
  const describe = (item: GraphFileSkipped): ReactNode => {
    switch (item.kind) {
      case 'nested-graph':
      case 'hyperedge':
      case 'port':
      case 'extra-graph':
      case 'spells':
      case 'mutual':
      case 'invalid-edge':
      case 'open-start':
      case 'open-end':
      case 'open-approx':
      case 'time-unreadable':
      case 'invalid-directed':
      case 'edge-id':
        return t(`import.graphfile.skipped.${item.kind}`, { count: String(item.count) });
      case 'dynamic-value':
        return tRich(
          t,
          'import.graphfile.skipped.dynamic-value',
          { count: String(item.count) },
          { name: item.name },
        );
      case 'numeric-time':
        return t(
          item.asYear
            ? 'import.graphfile.skipped.numeric-time.year'
            : 'import.graphfile.skipped.numeric-time.attr',
        );
      case 'visual':
        return t('import.graphfile.skipped.visual');
      case 'position-attrs':
        return tRich(
          t,
          'import.graphfile.skipped.position-attrs',
          {},
          // 【なぜ】区切りも言語ごとに辞書から引く（日本語は「a」「b」、英語は “a”, “b”）。
          { names: item.names.join(t('import.graphfile.namesSeparator')) },
        );
      case 'graph-data':
        return tRich(t, 'import.graphfile.skipped.graph-data', {}, { name: item.name });
      case 'time-label':
        return t('import.graphfile.skipped.time-label', { table: tableName(item.table) });
      default:
        return assertNever(item);
    }
  };
  // 日付を戻した表。両方なら「ノードとエッジ」のように並べる（暦は同じとは限らないので、表ごとに書く）。
  const restored = (['node', 'edge'] as const).flatMap((table) => {
    const calendar = result.restoredTime[table];
    return calendar === undefined ? [] : [{ table, calendar }];
  });
  return (
    <div className="import-palladio-summary" data-testid="graphfile-summary">
      <p>
        {tRich(
          t,
          'import.graphfile.loaded',
          {
            format: result.format === 'gexf' ? 'GEXF' : 'GraphML',
            nodes: String(result.nodes.table.rows.length),
            edges: String(result.edges.table.rows.length),
          },
          { name: fileName },
        )}
      </p>
      {restored.map(({ table, calendar }) => (
        <p key={table}>
          {t('import.graphfile.restored', {
            tables: tableName(table),
            calendar: t(CALENDAR_LABELS[calendar]),
          })}
        </p>
      ))}
      {result.positions.size > 0 && (
        <p>
          <label>
            <input
              type="checkbox"
              checked={usePositions}
              onChange={(event) => {
                onUsePositions(event.currentTarget.checked);
              }}
            />{' '}
            {t('import.graphfile.positions', { count: String(result.positions.size) })}
          </label>
          <br />
          <span className="hint">{t('import.graphfile.positions.hint')}</span>
        </p>
      )}
      {result.skipped.length > 0 && (
        <details>
          <summary>
            {t('import.graphfile.skipped', { count: String(result.skipped.length) })}
          </summary>
          <ul>
            {result.skipped.map((item, index) => (
              // 【なぜ】一覧は読み込みごとに作り直し、並びも変わらないので、位置を key にする。
              <li key={index}>{describe(item)}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
