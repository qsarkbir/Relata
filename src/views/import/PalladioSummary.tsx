import type { ReactNode } from 'react';
import { assertNever } from '../../core/util/assertNever';
import type { MessageKey } from '../../i18n';
import type { PalladioImport, PalladioSkipped } from '../../io/palladio';
import { useT } from '../hooks';
import { tRich } from '../richText';

/** 旧 Palladio の画面の種類（`vis[].type`）と、訳した名前のキー。 */
const VIEW_NAMES: Readonly<Record<string, MessageKey>> = {
  graphView: 'import.palladio.view.graphView',
  mapView: 'import.palladio.view.mapView',
  tableView: 'import.palladio.view.tableView',
  listView: 'import.palladio.view.listView',
  galleryView: 'import.palladio.view.galleryView',
  palladioFilters: 'import.palladio.view.palladioFilters',
};

/** 旧 Palladio のファイルの要約の引数。 */
interface PalladioSummaryProps {
  /** 選んだファイルの名前 */
  readonly fileName: string;
  readonly result: PalladioImport;
}

/**
 * 旧 Palladio のファイルから読み取った表と、読み込まないものの一覧を示す（FR-IN-11、D-75）。
 *
 * 【なぜ】表の名前や項目名は利用者のデータ（アラビア文字のこともある）なので、`tRich` で `<bdi>` に隔てる。
 * @param props - ファイル名と変換の結果
 * @returns 要約の欄
 */
export function PalladioSummary({ fileName, result }: PalladioSummaryProps) {
  const t = useT();
  const describe = (item: PalladioSkipped): ReactNode => {
    switch (item.kind) {
      case 'view': {
        const key = VIEW_NAMES[item.name];
        // 【なぜ】よく使う画面は訳した名前を示し、元の種類名も添える。知らない種類は種類名だけ。
        return key === undefined
          ? tRich(t, 'import.palladio.skipped.view', {}, { name: item.name, type: item.name })
          : tRich(t, 'import.palladio.skipped.view', { name: t(key) }, { type: item.name });
      }
      case 'metadata':
        return tRich(t, 'import.palladio.skipped.metadata', {}, { name: item.name });
      case 'url-file':
        return tRich(t, 'import.palladio.skipped.url-file', {}, { file: item.file });
      case 'unlinked-file':
        return tRich(t, 'import.palladio.skipped.unlinked-file', {}, { file: item.file });
      case 'unused-link':
        return tRich(t, 'import.palladio.skipped.unused-link', {}, item);
      case 'hierarchy':
        return tRich(t, 'import.palladio.skipped.hierarchy', {}, item);
      case 'non-unique-lookup':
        return tRich(t, 'import.palladio.skipped.non-unique-lookup', {}, item);
      default:
        return assertNever(item);
    }
  };
  return (
    <div className="import-palladio-summary" data-testid="palladio-summary">
      <p>
        {result.mode === 'pair'
          ? tRich(
              t,
              'import.palladio.loaded.pair',
              {},
              { name: fileName, nodes: result.nodes.name, edges: result.edges.name },
            )
          : tRich(
              t,
              'import.palladio.loaded.single',
              {},
              { name: fileName, table: result.table.name },
            )}
      </p>
      <p>{t('import.palladio.calendar')}</p>
      {result.skipped.length > 0 && (
        <details>
          <summary>
            {t('import.palladio.skipped', { count: String(result.skipped.length) })}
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
