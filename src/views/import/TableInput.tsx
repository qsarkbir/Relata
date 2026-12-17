import { useEffect, useRef, useState } from 'react';
import {
  decodeTable,
  EXCEL_MAX_BYTES,
  MANUAL_ENCODINGS,
  openExcel,
  parseTextTable,
} from '../../io/table';
import type { ExcelWorkbook, TableWarning, TextTable } from '../../io/table';
import { uiStore } from '../../state';
import { useT, useUi } from '../hooks';
import { getNumberFormat } from '../intl';
import type { ImportDraft, TableTarget } from './model';
import { draftTable } from './model';
import { WARNING_NAMES } from './messages';
import { InfoTip } from '../ui/InfoTip';
import { Icon } from '../ui/icons';
import { FileDrop } from './FileDrop';
import { FILE_TOO_LARGE, readTableBytes } from './fileBytes';

/** 表の入力の方法（UI 改善 第二弾 §6.1 B）。 */
export type InputMethod = 'file' | 'paste';

/** 表の区切りの形式。 */
type TableFormat = 'csv' | 'tsv' | 'xlsx';

/** 読み取りに使う設定（その時点の値を渡し、古い state を読まないようにする）。 */
interface ReadSettings {
  readonly file: File | null;
  readonly text: string;
  readonly format: TableFormat;
  readonly encoding: string;
  readonly formulaProtection: boolean;
}

/** ファイルまたは貼り付けの表を、確定前のプレビューとして読み込む。 */
interface TableInputProps {
  readonly target: TableTarget;
  /** 表の名前（「ノード表」など）。 */
  readonly label: string;
  /** 見出しを画面に出すか（2 表のときだけ出す。1 表のときは読み上げ用に残す）。 */
  readonly showLabel: boolean;
  /** 入力の方法。 */
  readonly method: InputMethod;
  /** 隠すか（別のタブや表の構成の欄。中身を保つため、消さずに隠す）。 */
  readonly hidden?: boolean;
  readonly onReady: (draft: ImportDraft | null) => void;
}

/**
 * ファイル名の拡張子から、表の形式を決める。
 *
 * @param name - ファイル名
 * @returns 形式
 */
function formatOf(name: string): TableFormat {
  return /\.xlsx$/iu.test(name) ? 'xlsx' : /\.tsv$/iu.test(name) ? 'tsv' : 'csv';
}

/**
 * 1 つの表の入力（UI 改善 第二弾 §6.1 B〜D。FR-IN-01、FR-IN-02）。
 *
 * - ファイル: 選ぶ（またはドラッグ＆ドロップする）とすぐに読み、ファイル名・行数・列数・文字コードを示す。
 * - 貼り付け: 表の文字を貼り、「プレビュー」で読む。
 *
 * 文字コード、区切り、式の保護は「読み込み設定」に畳む。文字コードの判定に問題があったときは、
 * 自動で開いて知らせる（§6.1 D）。Excel のシートは、選んだのが Excel のときだけ出す。
 *
 * @param props - 対象、見出し、方法、読み取り結果の通知
 * @returns 表の入力の fieldset
 */
export function TableInput({
  target,
  label,
  showLabel,
  method,
  hidden = false,
  onReady,
}: TableInputProps) {
  const t = useT();
  const nf = getNumberFormat(useUi((s) => s.locale));
  const readingKey =
    target === 'node'
      ? 'import.reading.node'
      : target === 'edge'
        ? 'import.reading.edge'
        : 'import.reading.single';
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [format, setFormat] = useState<TableFormat>('csv');
  const [encoding, setEncoding] = useState('');
  const [formulaProtection, setFormulaProtection] = useState(false);
  const [actualEncoding, setActualEncoding] = useState('');
  const [workbook, setWorkbook] = useState<ExcelWorkbook | null>(null);
  const [sheet, setSheet] = useState('');
  const [preview, setPreview] = useState<TextTable | null>(null);
  const [decodeWarnings, setDecodeWarnings] = useState<readonly TableWarning[]>([]);
  const [pending, setPending] = useState<ImportDraft | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 読み取りを利用者が中止したか。中止したファイルは「再試行」で読み直せる。
  const [stopped, setStopped] = useState(false);
  // 「読み込み設定」を開いているか。文字コードに問題があれば自動で開く。
  const [settingsOpen, setSettingsOpen] = useState(false);
  const version = useRef(0);
  const task = useRef<number | null>(null);
  useEffect(
    () => () => {
      version.current++;
      if (task.current !== null) uiStore.getState().endTask(task.current);
    },
    [],
  );
  const invalidate = (): void => {
    version.current++;
    // 【なぜ】待機中の読み取り自体は止められなくても、タスクと表示を直ちに終了する。
    if (task.current !== null) uiStore.getState().endTask(task.current);
    task.current = null;
    setBusy(false);
    setPreview(null);
    setPending(null);
    setAccepted(false);
    setDecodeWarnings([]);
    setError('');
    setStopped(false);
    setWorkbook(null);
    setSheet('');
    setActualEncoding('');
    onReady(null);
  };
  const publish = (
    table: TextTable,
    name: string,
    actual?: string,
    warnings: readonly TableWarning[] = [],
  ): void => {
    if (table.headers.length === 0) throw new Error('empty-table');
    setAccepted(false);
    const draft = { ...draftTable(table, target, name, actual), decodeWarnings: warnings };
    setPreview(table);
    setDecodeWarnings(warnings);
    setActualEncoding(actual ?? '');
    setPending(warnings.length === 0 ? null : draft);
    // 【なぜ】文字化けの恐れがあるときは、設定を開いて文字コードを選び直せるようにする（§6.1 D）。
    if (warnings.length > 0) setSettingsOpen(true);
    onReady(warnings.length === 0 ? draft : null);
  };
  const read = async (s: ReadSettings): Promise<void> => {
    const own = ++version.current;
    onReady(null);
    setError('');
    setStopped(false);
    setBusy(true);
    setPreview(null);
    setDecodeWarnings([]);
    setPending(null);
    setAccepted(false);
    setWorkbook(null);
    const taskId = uiStore.getState().startTask({ key: readingKey }, () => {
      version.current++;
      task.current = null;
      setBusy(false);
      setStopped(true);
      onReady(null);
    });
    task.current = taskId;
    try {
      if (s.format === 'xlsx') {
        if (s.file === null) throw new Error('xlsx-file-required');
        // 【なぜ】上限を超える Excel は、全体をメモリに確保する前に断る（readTableBytes）。
        const bytes = await readTableBytes(s.file, true);
        if (own !== version.current) return;
        const book = await openExcel(bytes);
        if (own !== version.current) return;
        const first = book.sheets[0];
        if (first === undefined) throw new Error('empty-workbook');
        setWorkbook(book);
        setSheet(first);
        publish(book.readSheet(first), s.file.name);
      } else {
        let content = s.text;
        let actual = 'utf-8';
        let warnings: readonly TableWarning[] = [];
        if (s.file !== null) {
          const bytes = await readTableBytes(s.file, false);
          if (own !== version.current) return;
          const decoded = decodeTable(bytes, s.encoding || undefined);
          content = decoded.text;
          actual = decoded.encoding;
          warnings = decoded.warnings;
        }
        if (own !== version.current) return;
        const table = parseTextTable(content, s.format === 'tsv' ? '\t' : ',', {
          formulaProtection: s.formulaProtection,
        });
        if (table.headers.length === 0) throw new Error('empty-table');
        publish(table, s.file?.name ?? label, actual, warnings);
      }
    } catch (failure) {
      if (own === version.current)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      uiStore.getState().endTask(taskId);
      if (task.current === taskId) task.current = null;
      if (own === version.current) setBusy(false);
    }
  };
  /**
   * 今の読み取りの設定を、一部を差し替えて作る。
   * @param patch - 差し替える設定
   * @returns 読み取りの設定
   */
  const current = (patch: Partial<ReadSettings> = {}): ReadSettings => ({
    file: method === 'file' ? file : null,
    text,
    format,
    encoding,
    formulaProtection,
    ...patch,
  });
  const pickFile = (picked: File | null): void => {
    invalidate();
    setFile(picked);
    if (picked === null) {
      if (format === 'xlsx') setFormat('csv');
      return;
    }
    const nextFormat = formatOf(picked.name);
    setFormat(nextFormat);
    // 【なぜ】ファイルを選んだら、すぐに読む。以前は「表を解析してプレビュー」をもう一度押す必要があった。
    void read(current({ file: picked, format: nextFormat }));
  };
  /**
   * 読み込み設定を変えた。ファイルが選ばれていれば読み直す（貼り付けは「プレビュー」で読む）。
   * @param patch - 変えた設定
   */
  const changeSetting = (patch: Partial<ReadSettings>): void => {
    invalidate();
    if (method === 'file' && file !== null) void read(current(patch));
  };
  const errorText =
    error === 'empty-table' || error === 'empty-workbook'
      ? t('import.emptyFile')
      : error === FILE_TOO_LARGE
        ? t('import.tooLarge', { max: nf.format(EXCEL_MAX_BYTES / 1024 / 1024) })
        : t(method === 'paste' ? 'import.pasteFailed' : 'import.readFailed');
  const size =
    preview === null
      ? null
      : t('import.tableSize', {
          rows: nf.format(preview.rows.length),
          columns: nf.format(preview.headers.length),
        });

  return (
    <fieldset className="import-source" aria-busy={busy} hidden={hidden}>
      <legend className={showLabel ? 'import-source-label' : 'visually-hidden'}>{label}</legend>
      {method === 'file' ? (
        file === null ? (
          <FileDrop
            accept=".csv,.tsv,.txt,.xlsx"
            formats="CSV · TSV · Excel (.xlsx)"
            inputLabel={t('import.fileOf', { table: label })}
            disabled={busy}
            onFile={pickFile}
          />
        ) : (
          <div className="import-file" data-busy={busy ? 'true' : undefined}>
            <Icon name={busy ? 'spinner' : 'file'} />
            <div className="import-file-text">
              <bdi className="import-file-name">{file.name}</bdi>
              <span className="rl-muted rl-num">
                {busy
                  ? t(readingKey)
                  : stopped
                    ? t('import.readStopped')
                    : size === null
                      ? ''
                      : [size, workbook === null ? actualEncoding.toUpperCase() : 'Excel']
                          .filter((x) => x !== '')
                          .join(' · ')}
              </span>
            </div>
            {busy ? (
              <button
                type="button"
                onClick={() => {
                  if (task.current !== null) uiStore.getState().cancelTask(task.current);
                }}
              >
                {t('import.cancelRead')}
              </button>
            ) : (
              <>
                {(stopped || error !== '') && (
                  <button
                    type="button"
                    onClick={() => {
                      void read(current());
                    }}
                  >
                    {t('import.retry')}
                  </button>
                )}
                <button
                  type="button"
                  className="rl-dialog-close"
                  aria-label={t('import.clearFile', { name: file.name })}
                  title={t('import.clearFileShort')}
                  onClick={() => {
                    pickFile(null);
                  }}
                >
                  <Icon name="close" />
                </button>
              </>
            )}
          </div>
        )
      ) : (
        <>
          <label className="rl-form-row">
            <span className="rl-form-label">{t('import.paste')}</span>
            <textarea
              rows={5}
              disabled={busy}
              value={text}
              spellCheck={false}
              onChange={(event) => {
                invalidate();
                setText(event.currentTarget.value);
              }}
            />
          </label>
          <div className="import-paste-actions">
            <label className="import-inline-field">
              <span className="rl-form-label">{t('import.format')}</span>
              <select
                disabled={busy}
                value={format === 'xlsx' ? 'csv' : format}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (value !== 'csv' && value !== 'tsv') return;
                  invalidate();
                  setFormat(value);
                }}
              >
                <option value="csv">{t('import.format.csv')}</option>
                <option value="tsv">{t('import.format.tsv')}</option>
              </select>
            </label>
            <button
              type="button"
              disabled={busy || text === ''}
              onClick={() => {
                void read(current({ file: null, format: format === 'xlsx' ? 'csv' : format }));
              }}
            >
              {t('import.read')}
            </button>
            {size !== null && <span className="rl-muted rl-num">{size}</span>}
          </div>
        </>
      )}
      <div role="alert">
        {error !== '' && (
          <div className="rl-callout" data-kind="error">
            <Icon name="warning" />
            <div>
              <p>{errorText}</p>
              {/* 大きすぎるときは見出しで理由が分かるので、詳しい理由（内部の印）は出さない。 */}
              {error !== FILE_TOO_LARGE && (
                <details className="rl-disclosure">
                  <summary>{t('import.details')}</summary>
                  <bdi>{error}</bdi>
                </details>
              )}
            </div>
          </div>
        )}
      </div>
      {workbook !== null && workbook.sheets.length > 0 && (
        <label className="rl-form-row import-sheet">
          <span className="rl-form-label">{t('import.sheet')}</span>
          <select
            value={sheet}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setSheet(value);
              try {
                publish(workbook.readSheet(value), file?.name ?? label);
                setError('');
              } catch (failure) {
                onReady(null);
                setPreview(null);
                setError(failure instanceof Error ? failure.message : String(failure));
              }
            }}
          >
            {workbook.sheets.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {decodeWarnings.length > 0 && (
        <div className="rl-callout import-encoding-warning">
          <Icon name="warning" />
          <div>
            <p>{t('import.encodingWarning')}</p>
            <ul>
              {decodeWarnings.map((warning, index) => (
                <li key={index}>{t(WARNING_NAMES[warning.code] ?? 'import.warning.unknown')}</li>
              ))}
            </ul>
            <label className="rl-check">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => {
                  setAccepted(event.currentTarget.checked);
                  onReady(event.currentTarget.checked ? pending : null);
                }}
              />
              {t('import.acceptEncoding')}
            </label>
          </div>
        </div>
      )}
      {/* 【なぜ】ふだんは触らない設定は畳む（§6.1 D）。Excel には区切りも文字コードも無いので出さない。 */}
      {format !== 'xlsx' && (
        <details
          className="rl-disclosure import-settings"
          open={settingsOpen}
          onToggle={(event) => {
            setSettingsOpen(event.currentTarget.open);
          }}
        >
          <summary>{t('import.settings')}</summary>
          <div className="rl-disclosure-body rl-form-grid">
            {method === 'file' && (
              <label className="rl-form-row">
                <span className="rl-form-label">{t('import.format')}</span>
                <select
                  disabled={busy}
                  value={format}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value !== 'csv' && value !== 'tsv') return;
                    setFormat(value);
                    changeSetting({ format: value });
                  }}
                >
                  <option value="csv">{t('import.format.csv')}</option>
                  <option value="tsv">{t('import.format.tsv')}</option>
                </select>
              </label>
            )}
            {method === 'file' && (
              <label className="rl-form-row">
                <span className="rl-form-label">{t('import.encoding')}</span>
                <select
                  disabled={busy}
                  value={encoding}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setEncoding(value);
                    changeSetting({ encoding: value });
                  }}
                >
                  <option value="">{t('import.auto')}</option>
                  {MANUAL_ENCODINGS.map((value) => (
                    <option key={value.label} value={value.label}>
                      {value.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="import-protect">
              <label className="rl-check">
                <input
                  type="checkbox"
                  checked={formulaProtection}
                  disabled={busy}
                  onChange={(event) => {
                    const value = event.currentTarget.checked;
                    setFormulaProtection(value);
                    changeSetting({ formulaProtection: value });
                  }}
                />
                {t('import.protected')}
              </label>
              {/* 【なぜ】ラベルの外に置く。ラベルの中のボタンを押すと、チェックも切り替わるため。 */}
              <InfoTip topic={t('import.protected')}>
                <p>{t('import.protected.hint')}</p>
              </InfoTip>
            </div>
          </div>
        </details>
      )}
      {preview !== null && (
        <details className="rl-disclosure import-preview">
          <summary>
            {t('import.previewRows', { count: nf.format(Math.min(5, preview.rows.length)) })}
          </summary>
          {/* 【なぜ】横に長い表は、この枠の中だけで横にスクロールする（フォームやボタンまで横に動かさない。§8）。 */}
          <div className="import-table-wrap">
            <table>
              <caption className="visually-hidden">{t('import.preview')}</caption>
              <thead>
                <tr>
                  {preview.headers.map((header, index) => (
                    <th key={index} scope="col">
                      <bdi>{header}</bdi>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.slice(0, 5).map((row, index) => (
                  <tr key={index}>
                    {row.map((value, column) => (
                      <td key={column}>
                        <bdi>{value}</bdi>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </fieldset>
  );
}
