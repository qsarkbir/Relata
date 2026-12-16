import { useState } from 'react';
import { CALENDAR_IDS, VALUE_TYPES } from '../../core/model';
import type { ValueType } from '../../core/model';
import { useT } from '../hooks';
import type { ColumnDraft, ImportDraft, TableTarget } from './model';
import { canUsePossibleSuffix, columnRoles, columnType } from './model';
import { ROLE_NAMES } from './messages';
import { InfoTip } from '../ui/InfoTip';
import { CALENDAR_LABELS } from './calendarLabels';
import { Icon } from '../ui/icons';

/** 列の型・暦・区切り・用途の編集。 */
interface ColumnsProps {
  readonly draft: ImportDraft;
  readonly target: TableTarget;
  readonly label: string;
  readonly onChange: (draft: ImportDraft) => void;
}

/** 型の選択肢の文言。 */
const TYPE_NAMES = {
  string: 'import.type.string',
  number: 'import.type.number',
  date: 'import.type.date',
  boolean: 'import.type.boolean',
  category: 'import.type.category',
} as const satisfies Record<ValueType, string>;
// 【TS】`as const satisfies Record<ValueType, string>` は、「型ごとに 1 つずつ文言がある」ことを検査しつつ、
//       値は文字列リテラルのまま残す（翻訳関数 t に MessageKey として渡せる）。

/**
 * 元の全列について、用途・型・暦などを変えられる一覧（UI 改善 第二弾 §6.1 E。FR-IN-04、FR-IN-05）。
 *
 * 1 行に「元の列・用途・型・暦」を出し、属性キー・属性名・複数値の区切り・末尾の ? は行ごとの「詳細」に
 * 畳む。暦は日付の列のときだけ出す（ヒジュラ暦などの選び間違いに気づけるよう、畳まない）。
 * 狭い画面では、横に長い表を縮めずに、列ごとの縦のフォームにする（CSS）。
 *
 * @param props - 編集中の表と更新通知
 * @returns 列の設定
 */
export function Columns({ draft, target, label, onChange }: ColumnsProps) {
  const t = useT();
  // 詳細を開いている列の番号。
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const change = (index: number, patch: Partial<ColumnDraft>): void => {
    onChange({
      ...draft,
      columns: draft.columns.map((column, position) =>
        position === index ? { ...column, ...patch } : column,
      ),
    });
  };
  const calendarInfo = (
    <InfoTip topic={t('import.calendar')}>
      <p>{t('import.calendar.hint')}</p>
      <ul>
        <li>{t('import.calendar.hint.gregorian')}</li>
        <li>{t('import.calendar.hint.hijri')}</li>
        <li>{t('import.calendar.hint.julian')}</li>
        <li>{t('import.calendar.hint.solarHijri')}</li>
        <li>{t('import.calendar.hint.rumi')}</li>
      </ul>
    </InfoTip>
  );
  return (
    <fieldset className="import-columns">
      <legend className="import-source-label">
        {label}{' '}
        <InfoTip topic={t('import.columns.topic')}>
          <p>{t('import.columnsHint')}</p>
        </InfoTip>
      </legend>
      {/* 【なぜ】見出しの文字は読み上げない（各欄に名前がある）。暦の説明のボタンは読み上げで使えるよう残す。 */}
      <div className="import-col-head">
        <span aria-hidden="true">{t('import.column')}</span>
        <span aria-hidden="true">{t('import.use')}</span>
        <span aria-hidden="true">{t('import.type')}</span>
        <span>
          <span aria-hidden="true">{t('import.calendar')}</span> {calendarInfo}
        </span>
        <span />
      </div>
      <ul className="import-col-list">
        {draft.columns.map((column, index) => {
          const attribute = ['attr', 'sourceAttr', 'targetAttr', 'edgeAttr'].includes(column.role);
          const header = draft.table.headers[index] ?? '';
          const prefix = label + ' ' + String(index + 1) + ' ' + header;
          const dated = column.type === 'date' || ['date', 'start', 'end'].includes(column.role);
          const open = expanded.has(index);
          const detailsId = `import-col-${target}-${String(index)}`;
          return (
            <li key={index} className="import-col" data-open={open ? 'true' : undefined}>
              <span className="import-col-name">
                <bdi>{header}</bdi>
              </span>
              <label className="import-col-field">
                <span className="import-col-label">{t('import.use')}</span>
                <select
                  aria-label={prefix + ' ' + t('import.use')}
                  value={column.role}
                  onChange={(event) => {
                    const role = columnRoles(target).find(
                      (value) => value === event.currentTarget.value,
                    );
                    if (role !== undefined)
                      change(index, { role, type: columnType(role, column.type) });
                  }}
                >
                  {columnRoles(target).map((role) => (
                    <option key={role} value={role}>
                      {t(ROLE_NAMES[role])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="import-col-field">
                <span className="import-col-label">{t('import.type')}</span>
                <select
                  aria-label={prefix + ' ' + t('import.type')}
                  disabled={!attribute}
                  value={column.type}
                  onChange={(event) => {
                    const type: ValueType | undefined = VALUE_TYPES.find(
                      (value) => value === event.currentTarget.value,
                    );
                    if (type !== undefined) change(index, { type });
                  }}
                >
                  {VALUE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(TYPE_NAMES[type])}
                    </option>
                  ))}
                </select>
              </label>
              {/* 【なぜ】暦は日付の列のときだけ出す。ほかの列では空けておき、行の並びをそろえる。 */}
              {dated ? (
                <label className="import-col-field">
                  <span className="import-col-label">{t('import.calendar')}</span>
                  <select
                    aria-label={prefix + ' ' + t('import.calendar')}
                    value={column.calendar}
                    onChange={(event) => {
                      const value = CALENDAR_IDS.find((id) => id === event.currentTarget.value);
                      if (value !== undefined) change(index, { calendar: value });
                    }}
                  >
                    {CALENDAR_IDS.map((id) => (
                      <option key={id} value={id}>
                        {t(CALENDAR_LABELS[id])}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="import-col-empty" aria-hidden="true" />
              )}
              <button
                type="button"
                className="import-col-toggle"
                aria-expanded={open}
                aria-controls={detailsId}
                aria-label={t('import.columnDetails', { column: prefix })}
                title={t('import.columnDetailsShort')}
                onClick={() => {
                  const next = new Set(expanded);
                  if (open) next.delete(index);
                  else next.add(index);
                  setExpanded(next);
                }}
              >
                <Icon name={open ? 'chevronUp' : 'chevronDown'} />
              </button>
              {open && (
                <div id={detailsId} className="import-col-details">
                  <label className="import-col-field">
                    <span className="import-col-label">{t('import.key')}</span>
                    <input
                      aria-label={prefix + ' ' + t('import.key')}
                      disabled={!attribute}
                      value={column.key}
                      onChange={(event) => {
                        change(index, { key: event.currentTarget.value });
                      }}
                    />
                  </label>
                  <label className="import-col-field">
                    <span className="import-col-label">{t('import.label')}</span>
                    <input
                      aria-label={prefix + ' ' + t('import.label')}
                      disabled={!attribute}
                      value={column.label}
                      onChange={(event) => {
                        change(index, { label: event.currentTarget.value });
                      }}
                    />
                  </label>
                  <label className="import-col-field">
                    <span className="import-col-label">{t('import.separator')}</span>
                    <input
                      aria-label={prefix + ' ' + t('import.separator')}
                      disabled={!attribute}
                      value={column.separator}
                      onChange={(event) => {
                        change(index, { separator: event.currentTarget.value });
                      }}
                    />
                  </label>
                  {/* 【なぜ】日付の列と属性以外の列には出さない（日付の解析が ? を自分で扱う。D-37）。 */}
                  {canUsePossibleSuffix(column) && (
                    <div className="import-col-suffix">
                      <label className="rl-check">
                        <input
                          type="checkbox"
                          aria-label={prefix + ' ' + t('import.possibleSuffix')}
                          checked={column.possibleSuffix}
                          onChange={(event) => {
                            change(index, { possibleSuffix: event.currentTarget.checked });
                          }}
                        />
                        {t('import.possibleSuffix')}
                      </label>
                      <InfoTip topic={t('import.possibleSuffix')}>
                        <p>{t('import.possibleSuffix.hint')}</p>
                      </InfoTip>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
