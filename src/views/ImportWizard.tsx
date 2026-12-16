import { useEffect, useRef, useState } from 'react';
import { DEFAULT_FILTER_STATE } from '../core/filter';
import type { GraphMode } from '../core/model';
import { MISSING_REASONS, isMissingReason } from '../core/model';
import type { MissingToken } from '../io/project';
import { inferColumnType } from '../io/table';
import { applySnapshot, dataStore, filterStore, uiStore } from '../state';
import { useT, useUi } from './hooks';
import { ConfirmOpenDialog } from './ConfirmOpenDialog';
import { projectNoticeStore } from './projectNotice';
import { Columns } from './import/Columns';
import { TableInput } from './import/TableInput';
import { Warnings } from './import/Warnings';
import { importReportStore } from './import/importReport';
import { draftFromHints, draftFromPalladio, previewImport } from './import/model';
import { PalladioSummary } from './import/PalladioSummary';
import { GraphFileSummary } from './import/GraphFileSummary';
import { positionsForDataset } from './import/positions';
import { convertPalladioProject } from '../io/palladio';
import type { PalladioImport } from '../io/palladio';
import {
  GRAPH_FILE_MAX_BYTES,
  convertGraphFile,
  decodeGraphFileBytes,
  isXmlGraphFile,
} from '../io/graphfile';
import type { GraphFileImport } from '../io/graphfile';
import { DEFAULT_GRAPH_VIEW } from '../core/project';
import { graphViewStore } from '../state/graphViewStore';
import { palladioHandoffStore } from './palladioHandoff';
import type { ImportDraft, ImportMode, ImportPreview } from './import/model';
import './import/import.css';
import { InfoTip } from './ui/InfoTip';
import type { MessageKey, MessageParams } from '../i18n';

const reasonNames = {
  unrecorded: 'filter.missing.unrecorded',
  lost: 'filter.missing.lost',
  illegible: 'filter.missing.illegible',
  'not-applicable': 'filter.missing.not-applicable',
} as const;

/**
 * 他のツールのファイルから読み取った表（FR-IN-10、FR-IN-11）。
 *
 * - `palladio`: 旧 Palladio のプロジェクトファイル（D-75）
 * - `graph`: GEXF・GraphML（D-74）
 */
// 【TS】判別共用体。`kind` で分けると、`result` の型がそれぞれの変換の結果に絞り込まれる。
type ExternalFile =
  | { readonly kind: 'palladio'; readonly fileName: string; readonly result: PalladioImport }
  | { readonly kind: 'graph'; readonly fileName: string; readonly result: GraphFileImport };

/**
 * 表データを段階的に設定し、検証後にのみプロジェクトを置き換える（FR-IN-01〜07）。
 * @returns 開くボタンと、形式→列対応→確認のダイアログ
 */
export function ImportWizard() {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  // 【なぜ】ウィザードはメニューや空の画面から開く。閉じたら、開く前にフォーカスがあった要素へ戻す。
  const opener = useRef<HTMLElement | null>(null);
  const importRequest = useUi((s) => s.importRequest);
  const seenRequest = useRef(importRequest);
  const attempt = useRef(0);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [step, setStep] = useState<'files' | 'columns' | 'review'>('files');
  const [mode, setMode] = useState<ImportMode>('single');
  const [first, setFirst] = useState<ImportDraft | null>(null);
  const [second, setSecond] = useState<ImportDraft | null>(null);
  const [title, setTitle] = useState('');
  const [graphMode, setGraphMode] = useState<GraphMode>('directed');
  const [sourceType, setSourceType] = useState('person');
  const [targetType, setTargetType] = useState('person');
  const [missing, setMissing] = useState<readonly MissingToken[]>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  // 他のツールのファイルから読み取った表（FR-IN-10、FR-IN-11）。null なら通常の表の入力を使う。
  const [external, setExternal] = useState<ExternalFile | null>(null);
  // 読めなかったときの見出しと詳しい理由。
  // 【なぜ】見出しは翻訳キーで持ち、描くときに訳す（言語を切り替えても追従する）。
  const [externalError, setExternalError] = useState<{
    title: MessageKey;
    params?: MessageParams;
    detail: string;
  } | null>(null);
  const externalInput = useRef<HTMLInputElement>(null);
  const externalRead = useRef(0);
  // GEXF・GraphML の座標を最初の配置に使うか（R-52。既定は使う）。
  const [usePositions, setUsePositions] = useState(true);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  const close = (): void => {
    attempt.current++;
    setOpen(false);
    setBusy(false);
    setConfirm(false);
    requestAnimationFrame(() => {
      opener.current?.focus();
    });
  };
  const launch = (): void => {
    attempt.current++;
    setSession((value) => value + 1);
    setOpen(true);
    setStep('files');
    setFirst(null);
    setSecond(null);
    setMissing([]);
    setPreview(null);
    setError('');
    setTitle('');
    setBusy(false);
    setExternal(null);
    setExternalError(null);
    setUsePositions(true);
    externalRead.current++;
  };
  /**
   * 旧 Palladio のファイルの中身を、ウィザードの表と列の設定にする（D-75）。
   * 【なぜ】列の設定は提案にとどめる。利用者は次の画面でいつも通り直せる。
   * @param fileName - ファイル名
   * @param text - ファイルの中身
   */
  const applyPalladio = (fileName: string, text: string): void => {
    setPreview(null);
    try {
      const value: unknown = JSON.parse(text);
      const result = convertPalladioProject(value);
      setMode(result.mode);
      if (result.mode === 'pair') {
        setFirst(draftFromPalladio(result.nodes, 'node'));
        setSecond(draftFromPalladio(result.edges, 'edge'));
      } else {
        setFirst(draftFromPalladio(result.table, 'single'));
        setSecond(null);
      }
      setTitle(result.title !== '' ? result.title : fileName.replace(/\.json$/iu, ''));
      setExternal({ kind: 'palladio', fileName, result });
      setExternalError(null);
    } catch (failure) {
      // 【なぜ】failExternal を呼ばず、状態の更新だけを書く。この関数は「開く」からの受け渡しの効果でも使うので、
      //   部品の中の関数に頼ると効果の依存が増える（react-hooks/exhaustive-deps）。
      setExternal(null);
      setFirst(null);
      setSecond(null);
      setExternalError({
        title: 'import.palladio.failed',
        detail: failure instanceof Error ? failure.message : String(failure),
      });
    }
  };
  /**
   * GEXF・GraphML の中身を、ウィザードの 2 つの表と列の設定にする（D-74）。
   * 【なぜ】向きはファイルから決まる（すべて有向、すべて無向、混在）。利用者は次の画面の前に直せる。
   * @param fileName - ファイル名
   * @param text - ファイルの中身
   */
  const applyGraphFile = (fileName: string, text: string): void => {
    setPreview(null);
    try {
      const result = convertGraphFile(text, fileName);
      setMode('pair');
      setFirst(draftFromHints(result.nodes, 'node'));
      setSecond(draftFromHints(result.edges, 'edge'));
      setGraphMode(result.graphMode);
      setTitle(
        result.title !== '' ? result.title : fileName.replace(/\.(gexf|graphml|xml)$/iu, ''),
      );
      setUsePositions(true);
      setExternal({ kind: 'graph', fileName, result });
      setExternalError(null);
    } catch (failure) {
      failExternal('import.graphfile.failed', failure);
    }
  };
  /**
   * 読めなかったファイルの理由を示し、読み取った表を捨てる。
   * @param title - 見出しの翻訳キー
   * @param failure - 例外、または理由の文字列
   * @param params - 見出しに差し込む値
   */
  const failExternal = (title: MessageKey, failure: unknown, params?: MessageParams): void => {
    setExternal(null);
    setFirst(null);
    setSecond(null);
    setExternalError({
      title,
      ...(params === undefined ? {} : { params }),
      detail: failure instanceof Error ? failure.message : String(failure),
    });
  };
  /**
   * 選ばれたファイルの形式を中身で見分けて読む（フェーズ 4 実装方針 §3「拡張子と中身で判定」）。
   * 【なぜ】拡張子か先頭の `<` で XML とみなし、GEXF か GraphML かは解析した根の要素で決める
   *   （`isXmlGraphFile`）。それ以外は旧 Palladio の JSON として読む。
   * @param fileName - ファイル名
   * @param text - ファイルの中身
   */
  const applyExternal = (fileName: string, text: string): void => {
    // 【なぜ】ファイルの表は最初の画面からやり直す。途中の検査（check）も無効にする。読み取りの間に
    //   別の入力で「結果の確認」まで進んでいると、確認の結果だけが消え、「戻る」も「読み込む」も無い
    //   画面に取り残された（2026-12-12 のレビュー H-08）。
    attempt.current++;
    setBusy(false);
    setStep('files');
    if (isXmlGraphFile(fileName, text)) applyGraphFile(fileName, text);
    else applyPalladio(fileName, text);
  };
  const clearExternal = (): void => {
    externalRead.current++;
    setExternal(null);
    setExternalError(null);
    setFirst(null);
    setSecond(null);
    setPreview(null);
    setSession((value) => value + 1);
    if (externalInput.current !== null) externalInput.current.value = '';
  };
  // 【なぜ】利用者が表を入れたり列の設定を変えたりしたら、読み取り中の他のツールのファイルは捨てる
  //   （後から届いて、利用者の入れた表を置き換えないように。レビュー H-08）。
  const updateFirst = (draft: ImportDraft | null): void => {
    externalRead.current++;
    setFirst(draft);
    setPreview(null);
  };
  const updateSecond = (draft: ImportDraft | null): void => {
    externalRead.current++;
    setSecond(draft);
    setPreview(null);
  };
  const check = async (): Promise<void> => {
    if (first === null) return;
    const own = ++attempt.current;
    setBusy(true);
    setError('');
    setPreview(null);
    // 【なぜ】同期の変換に入る前に描画し、時間がかかる場合の進行と取消操作を見せる。
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        setTimeout(resolve, 0);
      });
    });
    if (own !== attempt.current) return;
    try {
      setPreview(
        previewImport(
          mode,
          first,
          second,
          sourceType,
          targetType,
          graphMode,
          missing,
          title || first.name,
        ),
      );
      setStep('review');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (own === attempt.current) setBusy(false);
    }
  };
  const commit = (): void => {
    if (preview?.dataset === null || preview?.dataset === undefined) return;
    if (preview.dataset.nodes.length === 0) return;
    const next = preview.dataset;
    // 設定とデータを一度に適用し、その後フィルタを初期化する。確認前はどのストアも書き換えない。
    // 【なぜ】display（暦）は渡さない。暦は利用者の表示の好みで、データを替えても保つ（プロジェクトを開くときだけ復元する）。
    applySnapshot(
      { dataset: next, importSettings: preview.settings, view: { filter: DEFAULT_FILTER_STATE } },
      dataStore,
      filterStore,
    );
    projectNoticeStore
      .getState()
      .setReport({ source: 'file', title: next.meta.title, warnings: [] });
    // GEXF・GraphML の座標を、グラフ図の最初の配置にする（R-52）。
    // 【なぜ】データの置き換えでグラフ図の設定は初期化される（bindGraphViewToData）ので、その後に入れる。
    //   座標があれば配置の計算は走らないので、全体を枠に収めるよう別に頼む。
    if (external?.kind === 'graph' && usePositions && external.result.positions.size > 0) {
      const positions = positionsForDataset(next, external.result.positions);
      if (positions.length > 0) {
        graphViewStore
          .getState()
          .setView({ ...(graphViewStore.getState().view ?? DEFAULT_GRAPH_VIEW), positions });
        graphViewStore.getState().requestFit();
      }
    }
    importReportStore.getState().set(next, preview.warnings);
    close();
  };
  const reinfer = (): void => {
    try {
      const infer = (draft: ImportDraft): ImportDraft => ({
        ...draft,
        columns: draft.columns.map((column, index) => ({
          ...column,
          type: inferColumnType(
            draft.table.rows.map((row) => row[index] ?? ''),
            missing,
          ),
        })),
      });
      if (first !== null) setFirst(infer(first));
      if (second !== null) setSecond(infer(second));
      setError('');
      setPreview(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  useEffect(() => {
    // 【なぜ】開く要求（通し番号）が増えたときだけ開く。描画のたびには開かない。
    if (importRequest === seenRequest.current) return;
    seenRequest.current = importRequest;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    launch();
    // 「開く」で選ばれた旧 Palladio のファイルがあれば、そのまま読み取る（D-75）。
    const handed = palladioHandoffStore.getState().take();
    // 【なぜ】launch の状態の初期化の後に読み取るよう、マイクロタスクに回す（効果の中で直接 setState しない）。
    if (handed !== null)
      queueMicrotask(() => {
        applyPalladio(handed.name, handed.text);
      });
  }, [importRequest]);
  return (
    <>
      <dialog
        ref={ref}
        className="import-dialog"
        aria-labelledby="import-title"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        onClose={() => {
          if (open) close();
        }}
      >
        <h2 id="import-title">{t('import.title')}</h2>
        <p>
          {t(
            step === 'files'
              ? 'import.step.files'
              : step === 'columns'
                ? 'import.step.columns'
                : 'import.step.review',
          )}
        </p>
        <button type="button" onClick={close} autoFocus>
          {t('import.cancel')}
        </button>
        {open && (
          <>
            <div hidden={step !== 'files'}>
              {/* 【なぜ】表を持っていない人も、ここから見本を開けるようにする（2026-12 の利用者の確認）。 */}
              <p className="hint import-sample-hint">
                {t('import.sampleHint')}{' '}
                <button
                  type="button"
                  className="rl-link"
                  onClick={() => {
                    close();
                    uiStore.getState().setOpenDialog('samples');
                  }}
                >
                  {t('import.openSamples')}
                </button>
              </p>
              <fieldset className="import-palladio">
                <legend>
                  {t('import.external.legend')}{' '}
                  <InfoTip topic={t('import.external.legend')}>
                    <p>{t('import.external.hint')}</p>
                  </InfoTip>
                </legend>
                <label>
                  {t('import.external.file')}
                  <input
                    ref={externalInput}
                    type="file"
                    accept=".json,application/json,.gexf,.graphml,.xml,application/xml,text/xml"
                    onChange={(event) => {
                      const picked = event.currentTarget.files?.[0];
                      if (picked === undefined) {
                        clearExternal();
                        return;
                      }
                      const own = ++externalRead.current;
                      // 【なぜ】前のファイルの表を先に捨てる。読み込みの途中で「列の対応へ」を押して、
                      //   前のファイルの表のまま進めないようにする（ボタンは表が無い間は押せない）。
                      setExternal(null);
                      setExternalError(null);
                      setFirst(null);
                      setSecond(null);
                      setPreview(null);
                      // 【なぜ】大きすぎるファイルは読み込む前に断る（R-53。Excel と同じ 50 MB）。
                      if (picked.size > GRAPH_FILE_MAX_BYTES) {
                        failExternal('import.external.tooLarge', picked.name, {
                          max: String(GRAPH_FILE_MAX_BYTES / 1024 / 1024),
                        });
                        return;
                      }
                      // 【なぜ】`text()` は文字コードの宣言を見ずに UTF-8 で読み、読めないバイトを黙って
                      //   置換文字にする。バイト列で受けて、宣言に従って厳密に復号する（レビュー H-06）。
                      void picked.arrayBuffer().then(
                        (buffer) => {
                          if (own !== externalRead.current) return;
                          let text: string;
                          try {
                            text = decodeGraphFileBytes(new Uint8Array(buffer));
                          } catch (failure) {
                            failExternal('import.graphfile.failed', failure);
                            return;
                          }
                          applyExternal(picked.name, text);
                        },
                        (failure: unknown) => {
                          if (own === externalRead.current)
                            failExternal('import.graphfile.failed', failure);
                        },
                      );
                    }}
                  />
                </label>
                {external !== null && (
                  <>
                    {external.kind === 'palladio' ? (
                      <PalladioSummary fileName={external.fileName} result={external.result} />
                    ) : (
                      <GraphFileSummary
                        fileName={external.fileName}
                        result={external.result}
                        usePositions={usePositions}
                        onUsePositions={setUsePositions}
                      />
                    )}
                    <button type="button" onClick={clearExternal}>
                      {t('import.external.clear')}
                    </button>
                  </>
                )}
                <div role="alert">
                  {externalError !== null && (
                    <div>
                      {t(externalError.title, externalError.params)}{' '}
                      <details>
                        <summary>{t('import.details')}</summary>
                        <bdi>{externalError.detail}</bdi>
                      </details>
                    </div>
                  )}
                </div>
              </fieldset>
              {/* 【なぜ】他のツールのファイルを使うときは、表の形式はファイルから決まるので選ばせない。 */}
              {external === null && (
                <>
                  <label>
                    {t('import.mode')}
                    <select
                      value={mode}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        if (value !== 'single' && value !== 'pair') return;
                        setMode(value);
                        setFirst(null);
                        setSecond(null);
                        setPreview(null);
                        setSession((x) => x + 1);
                      }}
                    >
                      <option value="single">{t('import.single')}</option>
                      <option value="pair">{t('import.pair')}</option>
                    </select>
                  </label>{' '}
                  <InfoTip topic={t('import.mode')}>
                    <p>{t('import.mode.hint.single')}</p>
                    <p>{t('import.mode.hint.pair')}</p>
                  </InfoTip>
                </>
              )}
              <label>
                {t('import.projectTitle')}
                <input
                  value={title}
                  onChange={(event) => {
                    setTitle(event.currentTarget.value);
                  }}
                />
              </label>
              <label>
                {t('import.direction')}
                <select
                  value={graphMode}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value === 'directed' || value === 'undirected' || value === 'mixed')
                      setGraphMode(value);
                  }}
                >
                  <option value="directed">{t('import.directed')}</option>
                  <option value="undirected">{t('import.undirected')}</option>
                  <option value="mixed">{t('import.mixed')}</option>
                </select>
              </label>
              {external === null && (
                <TableInput
                  key={String(session) + mode + 'first'}
                  target={mode === 'single' ? 'single' : 'node'}
                  label={t(mode === 'single' ? 'import.table.single' : 'import.table.node')}
                  onReady={updateFirst}
                />
              )}
              {external === null && mode === 'pair' && (
                <TableInput
                  key={String(session) + 'edge'}
                  target="edge"
                  label={t('import.table.edge')}
                  onReady={updateSecond}
                />
              )}
              <button
                type="button"
                disabled={first === null || (mode === 'pair' && second === null)}
                onClick={() => {
                  setStep('columns');
                  setError('');
                }}
              >
                {t('import.next')}
              </button>
            </div>
            {step === 'columns' && first !== null && (
              // 【なぜ】変換は描画後に開始するため、その間の設定変更による古い結果の採用を防ぐ。
              <fieldset disabled={busy} aria-label={t('import.step.columns')}>
                {external?.kind === 'palladio' && (
                  <p className="hint">{t('import.palladio.calendar.here')}</p>
                )}
                {mode === 'single' && (
                  <fieldset>
                    <legend>
                      {t('import.endpointTypes')}{' '}
                      <InfoTip topic={t('import.endpointTypes')}>
                        <p>{t('import.sameTypeHint')}</p>
                      </InfoTip>
                    </legend>
                    <label>
                      {t('import.sourceType')}
                      <input
                        value={sourceType}
                        onChange={(event) => {
                          setSourceType(event.currentTarget.value);
                          setPreview(null);
                        }}
                      />
                    </label>
                    <label>
                      {t('import.targetType')}
                      <input
                        value={targetType}
                        onChange={(event) => {
                          setTargetType(event.currentTarget.value);
                          setPreview(null);
                        }}
                      />
                    </label>
                  </fieldset>
                )}
                <fieldset>
                  <legend>
                    {t('import.missing')}{' '}
                    <InfoTip topic={t('import.missing')}>
                      <p>{t('import.missingHint')}</p>
                    </InfoTip>
                  </legend>
                  {missing.map((entry, index) => (
                    <div key={index} className="import-missing-row">
                      <label>
                        {t('import.token')}
                        <input
                          value={entry.token}
                          onChange={(event) => {
                            setMissing(
                              missing.map((item, position) =>
                                position === index
                                  ? { ...item, token: event.currentTarget.value }
                                  : item,
                              ),
                            );
                            setPreview(null);
                          }}
                        />
                      </label>
                      <label>
                        {t('import.reason')}
                        <select
                          value={entry.reason}
                          onChange={(event) => {
                            const reason = event.currentTarget.value;
                            if (isMissingReason(reason)) {
                              setMissing(
                                missing.map((item, position) =>
                                  position === index ? { ...item, reason } : item,
                                ),
                              );
                              setPreview(null);
                            }
                          }}
                        >
                          {MISSING_REASONS.map((reason) => (
                            <option key={reason} value={reason}>
                              {t(reasonNames[reason])}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        aria-label={t('import.removeToken', { index: String(index + 1) })}
                        onClick={() => {
                          setMissing(missing.filter((_, position) => position !== index));
                          setPreview(null);
                        }}
                      >
                        {t('import.remove')}
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setMissing([...missing, { token: '', reason: 'unrecorded' }]);
                      setPreview(null);
                    }}
                  >
                    {t('import.addToken')}
                  </button>
                </fieldset>
                <button type="button" onClick={reinfer}>
                  {t('import.reinfer')}
                </button>
                <Columns
                  draft={first}
                  target={mode === 'single' ? 'single' : 'node'}
                  label={t(mode === 'single' ? 'import.table.single' : 'import.table.node')}
                  onChange={updateFirst}
                />
                {mode === 'pair' && second !== null && (
                  <Columns
                    draft={second}
                    target="edge"
                    label={t('import.table.edge')}
                    onChange={updateSecond}
                  />
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setStep('files');
                    setError('');
                  }}
                >
                  {t('import.back')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void check();
                  }}
                >
                  {t('import.validate')}
                </button>
              </fieldset>
            )}
            {step === 'review' && preview !== null && (
              <>
                {preview.dataset === null ? (
                  <p role="alert">{t('import.blocked')}</p>
                ) : preview.dataset.nodes.length === 0 ? (
                  // 【なぜ】見出しだけの表は、空のプロジェクトとして確定させない。確定すると今の作業を
                  //   置き換え、自動保存も空のデータで上書きされる（2026-12-12 のレビュー M-02）。
                  <p role="alert">{t('import.empty')}</p>
                ) : (
                  <p>
                    {t('import.result', {
                      nodes: String(preview.dataset.nodes.length),
                      edges: String(preview.dataset.edges.length),
                    })}
                  </p>
                )}
                {preview.warnings.length === 0 ? (
                  <p>{t('import.noWarnings')}</p>
                ) : (
                  // 【なぜ】問題があっても読み込める（D-83）。長い一覧は畳み、件数と、読み込んだ後に表で
                  //   確かめられることを先に示す（2026-12-16 の利用者の指示）。
                  <>
                    <p>
                      {t('import.issuesSummary', {
                        count: String(preview.warnings.length),
                        errors: String(
                          preview.warnings.filter((w) => w.severity === 'error').length,
                        ),
                        warnings: String(
                          preview.warnings.filter((w) => w.severity === 'warning').length,
                        ),
                      })}
                    </p>
                    <details className="import-issues">
                      <summary>
                        {t('import.issuesList', { count: String(preview.warnings.length) })}
                      </summary>
                      <Warnings warnings={preview.warnings} />
                    </details>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setStep('columns');
                    setPreview(null);
                  }}
                >
                  {t('import.back')}
                </button>
                <button
                  type="button"
                  disabled={preview.dataset === null || preview.dataset.nodes.length === 0}
                  onClick={() => {
                    if (dataStore.getState().dataset !== null) setConfirm(true);
                    else commit();
                  }}
                >
                  {t('import.commit')}
                </button>
              </>
            )}
            {busy && (
              <p role="status">
                {t('import.validating')}
                <progress aria-label={t('import.validating')} />
              </p>
            )}
            <div role="alert">
              {error !== '' && (
                <div>
                  {t('import.mappingError')}{' '}
                  <details>
                    <summary>{t('import.details')}</summary>
                    <bdi>{error}</bdi>
                  </details>
                </div>
              )}
            </div>
          </>
        )}
      </dialog>
      <ConfirmOpenDialog
        fileName={confirm ? (title !== '' ? title : (first?.name ?? t('import.title'))) : null}
        onConfirm={commit}
        onCancel={() => {
          setConfirm(false);
        }}
      />
    </>
  );
}
