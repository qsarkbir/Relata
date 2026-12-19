import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_FILTER_STATE } from '../core/filter';
import type { GraphMode } from '../core/model';
import { MISSING_REASONS, isMissingReason } from '../core/model';
import type { MissingToken } from '../io/project';
import { inferColumnType } from '../io/table';
import {
  applySnapshot,
  dataStore,
  filterStore,
  importPreviewController,
  isImportWorkerFailure,
  uiStore,
} from '../state';
import { useData, useErrorMessage, useT, useUi } from './hooks';
import { ConfirmOpenDialog } from './ConfirmOpenDialog';
import { projectNoticeStore } from './projectNotice';
import { Columns } from './import/Columns';
import { TableInput, type InputMethod } from './import/TableInput';
import { FileDrop } from './import/FileDrop';
import { Warnings } from './import/Warnings';
import { importReportStore } from './import/importReport';
import { draftFromHints, draftFromPalladio } from './import/model';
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
import type { ImportDraft, ImportMode, ImportPreview, WizardWarning } from './import/model';
import { WARNING_NAMES } from './import/messages';
import { Dialog, DialogFooterSpacer } from './ui/Dialog';
import { Icon } from './ui/icons';
import { Tabs } from './ui/Tabs';
import { tabElementId, tabPanelElementId } from './ui/tabIds';
import { getNumberFormat } from './intl';
import './import/import.css';
import { InfoTip } from './ui/InfoTip';
import type { MessageKey, MessageParams } from '../i18n';

const reasonNames = {
  unrecorded: 'filter.missing.unrecorded',
  lost: 'filter.missing.lost',
  illegible: 'filter.missing.illegible',
  'not-applicable': 'filter.missing.not-applicable',
} as const;

/** 表の欄の位置（1 つ目＝1 表かノード表、2 つ目＝エッジ表）。 */
type Slot = 'first' | 'second';

/**
 * 表の入力の欄 1 つを指す。表の構成・位置・入力の方法の組ごとに、下書きを別々に持つ。
 *
 * 【なぜ】タブ（ファイル・貼り付け）や表の構成を切り替えるたびに欄を作り直すと、貼り付けた表や
 *   手で直した内容が消えていた（PR #87 のレビュー）。組ごとに欄を残し、今の組の欄だけを見せる。
 */
interface SlotRef {
  readonly mode: ImportMode;
  readonly slot: Slot;
  readonly method: InputMethod;
}

/**
 * 欄の組を、下書きの表の鍵（文字列）にする。
 *
 * @param ref - 欄の組
 * @returns 鍵
 */
function slotKey(ref: SlotRef): string {
  return `${ref.mode}:${ref.slot}:${ref.method}`;
}

/** 入力元（表のタブ、他のツールのタブ）ごとに退避し、戻すときに復元する設定。 */
interface InputSettings {
  readonly mode: ImportMode;
  /** プロジェクトの名前。 */
  readonly title: string;
  readonly graphMode: GraphMode;
}

/** 入力の方法のタブ（§6.1 B）。 */
type SourceTab = 'file' | 'paste' | 'external';

/** 2 表のときの、表ごとの入力の方法。指定が無い表はタブに従う。 */
interface SlotMethods {
  readonly first?: InputMethod;
  readonly second?: InputMethod;
}

/**
 * タブ・表の構成・表ごとの方法から、今の欄の組を求める。
 *
 * @param source - 入力の方法のタブ
 * @param mode - 表の構成
 * @param methods - 表ごとの入力の方法
 * @returns 1 つ目と 2 つ目の欄（他のツールのタブや、1 表の 2 つ目は null）
 */
function activeSlots(
  source: SourceTab,
  mode: ImportMode,
  methods: SlotMethods,
): { readonly first: SlotRef | null; readonly second: SlotRef | null } {
  if (source === 'external') return { first: null, second: null };
  const fallback: InputMethod = source === 'paste' ? 'paste' : 'file';
  return {
    first: { mode, slot: 'first', method: methods.first ?? fallback },
    second: mode === 'pair' ? { mode, slot: 'second', method: methods.second ?? fallback } : null,
  };
}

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
  const errorMessage = useErrorMessage();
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
  // 【なぜ】失敗の種類で見出しを分ける。列の設定の不備（mapping）は設定の確認を、Worker そのものの失敗
  //   （worker。起動できない・通信できない）は、設定はそのままでもう一度試すことを案内する（PR #90 のレビュー）。
  //   detail は「詳しく」に出す文で、空なら「詳しく」を出さない。
  const [error, setError] = useState<{
    readonly kind: 'mapping' | 'worker';
    readonly detail: string;
  } | null>(null);
  // 失敗の知らせ。出たら見える範囲へ動かす（列の多い表では本文の下にあり、見落とすため）。
  const errorRef = useRef<HTMLDivElement | null>(null);
  const [confirm, setConfirm] = useState(false);
  // 入力の方法のタブ（ファイル・貼り付け・他のツール。§6.1 B）と、2 表のときの表ごとの方法。
  const [source, setSource] = useState<SourceTab>('file');
  const modeId = useId();
  const sourceTypeId = useId();
  const [methods, setMethods] = useState<SlotMethods>({});
  // 欄の組ごとの下書き（確定前の表と列の設定）。今の組の分は first・second にも入れる。
  // 【なぜ】ref に持つ。下書きの保存は描画を要さず、非同期の読み取りの完了時にも最新を読み書きしたい。
  const drafts = useRef(new Map<string, ImportDraft | null>());
  // 一度でも出した欄。見えなくなっても残し、中身（ファイル、貼った文字、読み込み設定）を保つ。
  const [visited, setVisited] = useState<readonly SlotRef[]>([]);
  // 表のタブで最後に使った、表の構成・名前・向き。
  // 【なぜ】他のツールのファイルは、構成・名前・向きをファイルの内容で書き換える。表のタブへ戻ったときに
  //   表の側の値へ戻さないと、貼った表がファイルの名前や向きのまま読み込まれていた（PR #87 のレビュー）。
  // 開くたびに初期値（1 表・名前なし・有向）を入れる（launch）。
  const tableSaved = useRef<InputSettings | null>(null);
  // 他のツールのタブを離れたときの、その表と、構成・名前・向き。
  const externalSaved = useRef<
    | (InputSettings & {
        readonly first: ImportDraft | null;
        readonly second: ImportDraft | null;
      })
    | null
  >(null);
  // 今のタブ・構成・方法。読み取りの完了時に「今の欄か」を判断するのに使う。
  const current = useRef({ source, mode, methods });
  useLayoutEffect(() => {
    current.current = { source, mode, methods };
  }, [source, mode, methods]);
  const hasDataset = useData((s) => s.dataset !== null);
  // 他のツールのファイルから読み取った表（FR-IN-10、FR-IN-11）。null なら通常の表の入力を使う。
  const [external, setExternal] = useState<ExternalFile | null>(null);
  // 読めなかったときの見出しと詳しい理由。
  // 【なぜ】見出しは翻訳キーで持ち、描くときに訳す（言語を切り替えても追従する）。
  const [externalError, setExternalError] = useState<{
    title: MessageKey;
    params?: MessageParams;
    // 【なぜ】例外そのものを持ち、描くときに訳す（io の例外は訳す前の文を持つ。D-85。言語の切り替えにも追従する）。
    detail: unknown;
  } | null>(null);
  const externalRead = useRef(0);
  // GEXF・GraphML の座標を最初の配置に使うか（R-52。既定は使う）。
  const [usePositions, setUsePositions] = useState(true);
  /**
   * 途中の変換（check）を無効にする。Worker で変換中なら止めて、結果を捨てる（T4-17、設計書 D-86）。
   * 【なぜ】番号（attempt）だけでは、変換は Worker で最後まで走り続ける。大きな表では、閉じた後や
   *   やり直した後も CPU を使い続け、次の変換の開始も遅れる。
   */
  const invalidate = (): void => {
    attempt.current++;
    importPreviewController.cancel();
  };
  const close = (): void => {
    invalidate();
    setOpen(false);
    setBusy(false);
    setConfirm(false);
    requestAnimationFrame(() => {
      opener.current?.focus();
    });
  };
  const launch = (): void => {
    // 【なぜ】invalidate を呼ばずに同じことを書く。launch は開く要求の効果（useEffect）から呼ぶので、
    //   描画ごとに作り直す関数（invalidate）を通すと、効果の依存に launch が要ると判定される。
    attempt.current++;
    importPreviewController.cancel();
    setSession((value) => value + 1);
    setOpen(true);
    setStep('files');
    setFirst(null);
    setSecond(null);
    setMissing([]);
    setPreview(null);
    setError(null);
    setTitle('');
    setBusy(false);
    setExternal(null);
    setExternalError(null);
    setUsePositions(true);
    setSource('file');
    setMethods({});
    drafts.current.clear();
    setVisited([]);
    // 【なぜ】表のタブの値の初期値を入れておく。「開く」から他のツールのファイルを渡されて始まると、
    //   表のタブを一度も通らないので、表へ移ったときにファイルの名前・向きが残っていた（PR #87 のレビュー）。
    tableSaved.current = { mode: 'single', title: '', graphMode: 'directed' };
    externalSaved.current = null;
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
      setSource('external');
      setExternalError(null);
    } catch (failure) {
      // 【なぜ】failExternal を呼ばず、状態の更新だけを書く。この関数は「開く」からの受け渡しの効果でも使うので、
      //   部品の中の関数に頼ると効果の依存が増える（react-hooks/exhaustive-deps）。
      setExternal(null);
      setFirst(null);
      setSecond(null);
      setExternalError({
        title: 'import.palladio.failed',
        detail: failure,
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
      setSource('external');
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
      detail: failure,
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
    invalidate();
    setBusy(false);
    setStep('files');
    if (isXmlGraphFile(fileName, text)) applyGraphFile(fileName, text);
    else applyPalladio(fileName, text);
  };
  const clearExternal = (): void => {
    externalRead.current++;
    externalSaved.current = null;
    setExternal(null);
    setExternalError(null);
    setFirst(null);
    setSecond(null);
    setPreview(null);
  };
  /**
   * 他のツールのファイル（旧 Palladio、GEXF、GraphML）を読む。
   * @param picked - 選ばれたファイル
   */
  const readExternal = (picked: File): void => {
    const own = ++externalRead.current;
    // 【なぜ】前のファイルの表を先に捨てる。読み込みの途中で「列の設定へ」を押して、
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
        if (own === externalRead.current) failExternal('import.graphfile.failed', failure);
      },
    );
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
  /**
   * 欄の読み取り結果を受ける。下書きの表に入れ、今見せている欄なら first・second にも入れる。
   *
   * @param ref - 欄の組
   * @returns 欄に渡す、結果を受ける関数
   */
  const reportDraft =
    (ref: SlotRef) =>
    (draft: ImportDraft | null): void => {
      const key = slotKey(ref);
      drafts.current.set(key, draft);
      // 【なぜ】隠れた欄の読み取りが後から終わっても、今の表を置き換えない。
      const now = current.current;
      const active = activeSlots(now.source, now.mode, now.methods)[ref.slot];
      if (active === null || slotKey(active) !== key) return;
      if (ref.slot === 'first') updateFirst(draft);
      else updateSecond(draft);
    };
  /**
   * タブ・表の構成・表ごとの方法を切り替える。今の下書きを残し、切り替え先の下書きを戻す。
   *
   * @param next - 変えるもの
   */
  const switchInput = (next: {
    readonly source?: SourceTab;
    readonly mode?: ImportMode;
    readonly methods?: SlotMethods;
  }): void => {
    const nextSource = next.source ?? source;
    const nextMethods = next.methods ?? methods;
    // 1. 今の下書きを残す（列の設定の画面で直した内容も含む）。
    if (source === 'external') {
      if (external !== null) externalSaved.current = { first, second, mode, title, graphMode };
      // 読み取り中の他のツールのファイルが、後から届いて表のタブを置き換えないようにする。
      externalRead.current++;
    } else {
      const now = activeSlots(source, mode, methods);
      const kept = [now.first, now.second].filter((ref) => ref !== null);
      for (const ref of kept)
        drafts.current.set(slotKey(ref), ref.slot === 'first' ? first : second);
      tableSaved.current = { mode, title, graphMode };
    }
    // 2. 切り替え先の構成・名前・向きを決める。入力元（表／他のツール）をまたぐときは、
    //    切り替え先の入力元で最後に使った値に戻す（他のツールのタブは、読んだファイルの値）。
    const saved = nextSource === 'external' && external !== null ? externalSaved.current : null;
    const crossing = (source === 'external') !== (nextSource === 'external');
    const restored: InputSettings | null = !crossing
      ? null
      : nextSource === 'external'
        ? saved
        : tableSaved.current;
    const nextMode = next.mode ?? restored?.mode ?? mode;
    if (restored !== null) {
      setTitle(restored.title);
      setGraphMode(restored.graphMode);
    }
    // 3. 切り替え先の下書きを戻す。
    const target = activeSlots(nextSource, nextMode, nextMethods);
    const restore = (ref: SlotRef | null): ImportDraft | null =>
      ref === null ? null : (drafts.current.get(slotKey(ref)) ?? null);
    setFirst(nextSource === 'external' ? (saved?.first ?? null) : restore(target.first));
    setSecond(nextSource === 'external' ? (saved?.second ?? null) : restore(target.second));
    // 離れる欄も、切り替え先の欄も残す（離れる欄はここで初めて「一度出した欄」に入ることがある）。
    const leaving = source === 'external' ? [] : Object.values(activeSlots(source, mode, methods));
    const shown = [...leaving, target.first, target.second].filter((ref) => ref !== null);
    setVisited((list) => [
      ...list,
      ...shown.filter((ref) => !list.some((seen) => slotKey(seen) === slotKey(ref))),
    ]);
    current.current = { source: nextSource, mode: nextMode, methods: nextMethods };
    setSource(nextSource);
    setMode(nextMode);
    setMethods(nextMethods);
    setPreview(null);
  };
  const check = async (): Promise<void> => {
    if (first === null) return;
    const own = ++attempt.current;
    setBusy(true);
    setError(null);
    setPreview(null);
    // 【なぜ】変換は Web Worker で行う（T4-17、設計書 D-86）。変換中も画面が応答し、進行の表示と
    //   「中止」「キャンセル」を押せる。以前は画面の側で同期に変換し、大きな表では画面が止まっていた。
    try {
      const next = await importPreviewController.request({
        mode,
        first,
        second,
        sourceType,
        targetType,
        graphMode,
        missingTokens: missing,
        title: title || first.name,
      });
      // 中止・やり直しの後に届いた結果は捨てる（controller が null を返すか、番号が変わっている）。
      if (next === null || own !== attempt.current) return;
      setPreview(next);
      setStep('review');
    } catch (failure) {
      if (own !== attempt.current) return;
      setError(
        isImportWorkerFailure(failure)
          ? { kind: 'worker', detail: failure instanceof Error ? failure.message : '' }
          : { kind: 'mapping', detail: errorMessage(failure) },
      );
    } finally {
      if (own === attempt.current) setBusy(false);
    }
  };
  /** 変換を中止し、列の設定の画面に戻る（入力した設定はそのまま）。 */
  const abortCheck = (): void => {
    invalidate();
    setBusy(false);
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
    // 【なぜ】他のツールのタブから読み込むときだけ使う。表のタブへ移った後は、隠れて残っている
    //   ファイルの座標を、貼った表のノードに当てない（PR #87 のレビュー）。
    if (
      source === 'external' &&
      external?.kind === 'graph' &&
      usePositions &&
      external.result.positions.size > 0
    ) {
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
      setError(null);
      setPreview(null);
    } catch (failure) {
      setError({ kind: 'mapping', detail: errorMessage(failure) });
    }
  };
  useEffect(() => {
    // 【なぜ】失敗の知らせが本文の見える範囲の外にあれば、そこまで動かす（PR #90 のレビュー）。
    if (error !== null) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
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
  const stepIndex = step === 'files' ? 0 : step === 'columns' ? 1 : 2;
  const ready = first !== null && (mode !== 'pair' || second !== null);
  /**
   * その表の入力の方法。2 表のときは表ごとに変えられる（§6.1 B）。
   * @param which - 1 つ目（1 表かノード表）か 2 つ目（エッジ表）か
   * @returns 入力の方法
   */
  const methodOf = (which: Slot): InputMethod =>
    methods[which] ?? (source === 'paste' ? 'paste' : 'file');
  /**
   * 1 つの位置の表の欄を描く。一度出した欄はすべて残し、今の組の欄だけを見せる。
   * @param slot - 1 つ目か 2 つ目か
   * @returns 欄の並び
   */
  const slotInputs = (slot: Slot) => {
    const active = activeSlots(source, mode, methods)[slot];
    const refs = visited.filter((ref) => ref.slot === slot);
    if (active !== null && !refs.some((ref) => slotKey(ref) === slotKey(active))) refs.push(active);
    return (
      // 【なぜ】まとめの要素は配置に関わらない（display: contents）。直後の「方法を切り替える」ボタンの
      //   位置を CSS の隣接セレクタで決めるために置く。
      <div className="import-slots">
        {refs.map((ref) => (
          <TableInput
            key={String(session) + slotKey(ref)}
            hidden={active === null || slotKey(active) !== slotKey(ref)}
            target={ref.mode === 'single' ? 'single' : ref.slot === 'first' ? 'node' : 'edge'}
            label={t(
              ref.mode === 'single'
                ? 'import.table.single'
                : ref.slot === 'first'
                  ? 'import.table.node'
                  : 'import.table.edge',
            )}
            showLabel={ref.mode === 'pair'}
            method={ref.method}
            onReady={reportDraft(ref)}
          />
        ))}
      </div>
    );
  };
  /**
   * 2 表のとき、表ごとの入力の方法を切り替えるボタン。
   * @param which - 1 つ目（ノード表）か 2 つ目（エッジ表）か
   * @param label - 表の名前
   * @returns ボタン（1 表のときは null）
   */
  const methodSwitch = (which: Slot, label: string) => {
    if (mode !== 'pair') return null;
    const next: InputMethod = methodOf(which) === 'file' ? 'paste' : 'file';
    return (
      <button
        type="button"
        className="rl-link import-method-switch"
        onClick={() => {
          switchInput({ methods: { ...methods, [which]: next } });
        }}
      >
        {t(next === 'paste' ? 'import.method.toPaste' : 'import.method.toFile', { table: label })}
      </button>
    );
  };
  const goColumns = (): void => {
    setStep('columns');
    setError(null);
  };
  const footer =
    step === 'files' ? (
      <>
        <button type="button" onClick={close}>
          {t('dialog.cancel')}
        </button>
        <button type="button" className="rl-primary" disabled={!ready} onClick={goColumns}>
          {t('import.next')}
        </button>
      </>
    ) : step === 'columns' ? (
      <>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setStep('files');
            setError(null);
          }}
        >
          {t('dialog.back')}
        </button>
        {/* 【なぜ】変換中の進行と「中止」はフッターに出す。列の多い表では本文がスクロールし、本文の下に置くと
            見えなかった（PR #90 のレビュー）。 */}
        {busy && (
          <p role="status" className="import-busy">
            <Icon name="spinner" />
            {t('import.validating')}
            <progress aria-label={t('import.validating')} />
          </p>
        )}
        <DialogFooterSpacer />
        <button type="button" onClick={close}>
          {t('dialog.cancel')}
        </button>
        {/* 【なぜ】変換中は同じボタンを「中止」に替える。別のボタンにすると、押した「確認へ」が消えて
            フォーカスが失われる。中止は設定を残して止める操作で、主ボタン（青）にはしない。 */}
        <button
          type="button"
          className={busy ? undefined : 'rl-primary'}
          onClick={() => {
            if (busy) abortCheck();
            else void check();
          }}
        >
          {t(busy ? 'import.cancelValidate' : 'import.validate')}
        </button>
      </>
    ) : (
      <>
        <button
          type="button"
          onClick={() => {
            setStep('columns');
            setPreview(null);
          }}
        >
          {t('dialog.back')}
        </button>
        <DialogFooterSpacer />
        <button type="button" onClick={close}>
          {t('dialog.cancel')}
        </button>
        <button
          type="button"
          className="rl-primary"
          disabled={preview?.dataset == null || preview.dataset.nodes.length === 0}
          onClick={() => {
            if (dataStore.getState().dataset !== null) setConfirm(true);
            else commit();
          }}
        >
          {t('import.commit')}
        </button>
      </>
    );
  return (
    <>
      <Dialog
        open={open}
        onClose={close}
        title={t('import.title')}
        titleId="import-title"
        // 【なぜ】最初の入力の段階は狭く、列の設定の段階だけ広げる（§5.2）。
        size={step === 'columns' ? 'wide' : 'input'}
        className="import-dialog"
        footer={footer}
      >
        <ol className="rl-steps" aria-label={t('import.steps')}>
          {(['import.step.input', 'import.step.columns', 'import.step.review'] as const).map(
            (key, i) => (
              <li
                key={key}
                aria-current={i === stepIndex ? 'step' : undefined}
                data-done={i < stepIndex ? 'true' : undefined}
              >
                <span className="rl-step-num" aria-hidden="true">
                  {i < stepIndex ? <Icon name="check" /> : i + 1}
                </span>
                <span className="rl-step-label">{t(key)}</span>
              </li>
            ),
          )}
        </ol>
        {/* 【なぜ】最初の段階は描いたまま隠す。「戻る」で戻ったとき、選んだファイルや貼った表を保つため。 */}
        <div hidden={step !== 'files'} className="import-step-files">
          <Tabs
            label={t('import.source')}
            idPrefix="import-source"
            tabs={(['file', 'paste', 'external'] as const).map((id) => ({
              id,
              label: t(`import.source.${id}`),
            }))}
            selected={source}
            onSelect={(next) => {
              if (next === source) return;
              // 【なぜ】タブを切り替えても下書きは捨てない。戻れば、選んだファイルや貼った表がそのまま残る。
              switchInput({ source: next, methods: {} });
            }}
          />
          <div
            role="tabpanel"
            id={tabPanelElementId('import-source', source)}
            aria-labelledby={tabElementId('import-source', source)}
            className="import-source-panel"
          >
            {source === 'external' && (
              <>
                {external === null ? (
                  <FileDrop
                    accept=".json,application/json,.gexf,.graphml,.xml,application/xml,text/xml"
                    formats="Palladio (.json) · GEXF · GraphML"
                    inputLabel={t('import.external.file')}
                    icon="file"
                    onFile={readExternal}
                  />
                ) : (
                  <div className="import-file">
                    <Icon name="file" />
                    <div className="import-file-text">
                      <bdi className="import-file-name">{external.fileName}</bdi>
                      <span className="rl-muted">
                        {external.kind === 'palladio' ? 'Palladio' : t('import.external.graph')}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="rl-dialog-close"
                      aria-label={t('import.external.clear')}
                      title={t('import.clearFileShort')}
                      onClick={clearExternal}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                )}
                {external !== null &&
                  (external.kind === 'palladio' ? (
                    <PalladioSummary fileName={external.fileName} result={external.result} />
                  ) : (
                    <GraphFileSummary
                      fileName={external.fileName}
                      result={external.result}
                      usePositions={usePositions}
                      onUsePositions={setUsePositions}
                    />
                  ))}
                <div role="alert">
                  {externalError !== null && (
                    <div className="rl-callout" data-kind="error">
                      <Icon name="warning" />
                      <div>
                        <p>{t(externalError.title, externalError.params)}</p>
                        <details className="rl-disclosure">
                          <summary>{t('import.details')}</summary>
                          <bdi>{errorMessage(externalError.detail)}</bdi>
                        </details>
                      </div>
                    </div>
                  )}
                </div>
                {external === null && <p className="rl-muted">{t('import.external.hint')}</p>}
              </>
            )}
            {/* 【なぜ】他のツールのタブでも、表の欄は隠して残す（戻ったときに下書きが残るように）。 */}
            <div className="import-table-inputs" hidden={source === 'external'}>
              {/* 【なぜ】表の構成は、ファイルや貼り付けの欄より先に決める（2 表なら欄が 2 つになる）。 */}
              <div className="import-mode">
                {/* 【なぜ】説明のボタンは label の外に置く。label の中にボタンがあると、label はその
                      ボタンを指してしまい、選択欄に名前が付かない（読み上げで「表の構成」と読まれない）。 */}
                <div className="rl-form-row">
                  <span className="rl-form-label">
                    <label htmlFor={modeId}>{t('import.mode')}</label>{' '}
                    <InfoTip topic={t('import.mode')}>
                      <p>{t('import.mode.hint.single')}</p>
                      <p>{t('import.mode.hint.pair')}</p>
                    </InfoTip>
                  </span>
                  <select
                    id={modeId}
                    value={mode}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      if (value !== 'single' && value !== 'pair') return;
                      // 構成ごとに下書きを持つので、構成を戻せば前の表が戻る。
                      switchInput({ mode: value, methods: {} });
                    }}
                  >
                    <option value="single">{t('import.single')}</option>
                    <option value="pair">{t('import.pair')}</option>
                  </select>
                </div>
              </div>
              {slotInputs('first')}
              {methodSwitch('first', t('import.table.node'))}
              {/* 1 表のときも、2 表で入れたエッジ表の欄は隠して残す。 */}
              {slotInputs('second')}
              {methodSwitch('second', t('import.table.edge'))}
            </div>
          </div>
          {/* 表を持っていない人も、ここから見本を開ける。データを開いた後はメニューから開けるので出さない（§7.3）。 */}
          {!hasDataset && (
            <p className="import-sample-link">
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
          )}
        </div>
        {step === 'columns' && first !== null && (
          // 【なぜ】変換は描画後に開始するため、その間の設定変更による古い結果の採用を防ぐ。
          <fieldset disabled={busy} className="import-step-columns">
            <legend className="visually-hidden">{t('import.step.columns')}</legend>
            <div className="rl-form-grid import-basics">
              <label className="rl-form-row">
                <span className="rl-form-label">{t('import.projectTitle')}</span>
                <input
                  value={title}
                  placeholder={first.name}
                  onChange={(event) => {
                    setTitle(event.currentTarget.value);
                  }}
                />
              </label>
              <label className="rl-form-row">
                <span className="rl-form-label">{t('import.direction')}</span>
                <select
                  value={graphMode}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value === 'directed' || value === 'undirected' || value === 'mixed') {
                      setGraphMode(value);
                      setPreview(null);
                    }
                  }}
                >
                  <option value="directed">{t('import.directed')}</option>
                  <option value="undirected">{t('import.undirected')}</option>
                  <option value="mixed">{t('import.mixed')}</option>
                </select>
              </label>
              {mode === 'single' && (
                <>
                  <div className="rl-form-row">
                    <span className="rl-form-label">
                      <label htmlFor={sourceTypeId}>{t('import.sourceType')}</label>{' '}
                      <InfoTip topic={t('import.endpointTypes')}>
                        <p>{t('import.sameTypeHint')}</p>
                      </InfoTip>
                    </span>
                    <input
                      id={sourceTypeId}
                      value={sourceType}
                      onChange={(event) => {
                        setSourceType(event.currentTarget.value);
                        setPreview(null);
                      }}
                    />
                  </div>
                  <label className="rl-form-row">
                    <span className="rl-form-label">{t('import.targetType')}</span>
                    <input
                      value={targetType}
                      onChange={(event) => {
                        setTargetType(event.currentTarget.value);
                        setPreview(null);
                      }}
                    />
                  </label>
                </>
              )}
            </div>
            {external?.kind === 'palladio' && (
              <p className="rl-muted">{t('import.palladio.calendar.here')}</p>
            )}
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
            {/* 【なぜ】欠損の記号は表全体の設定。ふだんは畳み、記号があるときは開いておく（§6.1 E）。 */}
            <details className="rl-disclosure import-missing" open={missing.length > 0}>
              <summary>
                {t('import.missing')}{' '}
                {/* 【なぜ】説明はアイコンから開く（FR-UI-04）。押しても折りたたみは開閉しない。 */}
                <span
                  className="import-summary-tip"
                  onClick={(event) => {
                    event.preventDefault();
                  }}
                >
                  <InfoTip topic={t('import.missing')}>
                    <p>{t('import.missingHint')}</p>
                  </InfoTip>
                </span>
              </summary>
              <div className="rl-disclosure-body">
                {missing.map((entry, index) => (
                  <div key={index} className="import-missing-row">
                    <label className="import-inline-field">
                      <span className="rl-form-label">{t('import.token')}</span>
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
                    <label className="import-inline-field">
                      <span className="rl-form-label">{t('import.reason')}</span>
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
                <div className="import-missing-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setMissing([...missing, { token: '', reason: 'unrecorded' }]);
                      setPreview(null);
                    }}
                  >
                    {t('import.addToken')}
                  </button>
                  <button type="button" onClick={reinfer}>
                    {t('import.reinfer')}
                  </button>
                </div>
              </div>
            </details>
          </fieldset>
        )}
        {step === 'review' && preview !== null && <ImportReview preview={preview} />}
        <div role="alert" ref={errorRef}>
          {error !== null && (
            <div className="rl-callout" data-kind="error">
              <Icon name="warning" />
              <div>
                <p>{t(error.kind === 'worker' ? 'import.workerError' : 'import.mappingError')}</p>
                {error.detail !== '' && (
                  <details className="rl-disclosure">
                    <summary>{t('import.details')}</summary>
                    <bdi>{error.detail}</bdi>
                  </details>
                )}
              </div>
            </div>
          )}
        </div>
      </Dialog>
      <ConfirmOpenDialog
        target={
          confirm
            ? { name: title !== '' ? title : (first?.name ?? t('import.title')), kind: 'table' }
            : null
        }
        onConfirm={commit}
        onCancel={() => {
          setConfirm(false);
        }}
      />
    </>
  );
}

/**
 * 結果の確認（§6.1 F）。読み込める数を大きく示し、問題は種類ごとの件数で並べて、全文は畳む。
 *
 * 【なぜ】除外や変換がある事実と件数は、最初から見えるようにする（§12-4）。行ごとの全文は長いので、
 * 種類を開いたときだけ出す。
 *
 * @param props - 変換の結果
 * @returns 結果の確認の本文
 */
function ImportReview({ preview }: { readonly preview: ImportPreview }) {
  const t = useT();
  const nf = getNumberFormat(useUi((s) => s.locale));
  const warnings = preview.warnings;
  const errors = warnings.filter((w) => w.severity === 'error').length;
  // 問題を種類（重さと code）ごとにまとめる。最初に出た順に並べる。
  const groups = new Map<string, WizardWarning[]>();
  for (const w of warnings) {
    const key = `${w.severity}:${w.code}`;
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [w]);
    else list.push(w);
  }
  return (
    <section className="import-review" aria-labelledby="import-review-title">
      <h3 id="import-review-title" className="rl-dialog-section-title">
        {t('import.review.title')}
      </h3>
      {preview.dataset === null ? (
        <div className="rl-callout" data-kind="error" role="alert">
          <Icon name="warning" />
          <p>{t('import.blocked')}</p>
        </div>
      ) : preview.dataset.nodes.length === 0 ? (
        // 【なぜ】見出しだけの表は、空のプロジェクトとして確定させない。確定すると今の作業を
        //   置き換え、自動保存も空のデータで上書きされる（2026-12-12 のレビュー M-02）。
        <div className="rl-callout" data-kind="error" role="alert">
          <Icon name="warning" />
          <p>{t('import.empty')}</p>
        </div>
      ) : (
        <>
          <dl className="import-stats">
            <div>
              <dt>{t('import.review.nodes')}</dt>
              <dd className="rl-num">{nf.format(preview.dataset.nodes.length)}</dd>
            </div>
            <div>
              <dt>{t('import.review.edges')}</dt>
              <dd className="rl-num">{nf.format(preview.dataset.edges.length)}</dd>
            </div>
            <div data-kind={warnings.length > 0 ? 'warn' : undefined}>
              <dt>{t('import.review.issues')}</dt>
              <dd className="rl-num">{nf.format(warnings.length)}</dd>
            </div>
          </dl>
          <p className="visually-hidden">
            {t('import.result', {
              nodes: String(preview.dataset.nodes.length),
              edges: String(preview.dataset.edges.length),
            })}
          </p>
        </>
      )}
      {warnings.length === 0 ? (
        <p className="rl-muted">{t('import.noWarnings')}</p>
      ) : (
        // 【なぜ】問題があっても読み込める（D-83）。件数と、読み込んだ後に表で確かめられることを先に示す。
        <>
          <div className="rl-callout">
            <Icon name="warning" />
            <p>
              {t('import.issuesSummary', {
                count: String(warnings.length),
                errors: String(errors),
                warnings: String(warnings.length - errors),
              })}
            </p>
          </div>
          <ul className="import-issue-groups">
            {[...groups.values()].map((list) => {
              const head = list[0];
              if (head === undefined) return null;
              return (
                <li key={`${head.severity}:${head.code}`}>
                  <details className="rl-disclosure">
                    <summary>
                      <span className="import-issue-kind" data-severity={head.severity}>
                        {t(head.severity === 'error' ? 'import.error' : 'import.warning')}
                      </span>
                      <span className="import-issue-name">
                        {t(WARNING_NAMES[head.code] ?? 'import.warning.unknown')}
                      </span>
                      <span className="import-issue-count rl-num">
                        {t('import.review.count', { count: nf.format(list.length) })}
                      </span>
                    </summary>
                    <Warnings warnings={list} />
                  </details>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
