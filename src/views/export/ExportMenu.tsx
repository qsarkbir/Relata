import { useState } from 'react';
import { PDF_FONT_BYTES_ESTIMATE, PNG_SCALES } from '../../io/export';
import { ModalDialog } from '../ModalDialog';
import { useT, useUi, useWorkspaceView } from '../hooks';
import { getNumberFormat } from '../intl';
import { useNetwork, useNetworkDataset } from '../useNetwork';
import { useFigureSource, useMapFigureSource } from '../figureExport';
import { useCsvExport, type CsvKind } from '../metrics/csvExport';
import { DialogFooter } from '../ui/Dialog';
import { uiStore } from '../../state';
import { useCurrentMetrics } from '../metrics/useCurrentMetrics';
import {
  copyLegendText,
  exportLegendSvg,
  exportMapPng,
  exportMapSvg,
  exportNetworkFile,
  exportPdfFigure,
  exportPngFigure,
  exportSvgFigure,
  graphLegendTarget,
  localDateString,
  mapLegendTarget,
  NothingToExportError,
} from './exportActions';
import type { FigureChoices, FigureOutcome } from './exportActions';
import type { MessageKey } from '../../i18n';
import { useTimeFade } from '../timeFade';

/**
 * 書き出しのダイアログ（FR-OUT-01〜05、07、09。UI 改善 第二弾 §6.5）。
 *
 * 「対象」（グラフの図・地図・グラフのデータ・表と指標・凡例と出典）を選び、次に「形式」を選ぶ。
 * その対象と形式に要る設定と注意だけを出し、フッターの 1 つのボタンで書き出す。
 * 「保存」はプロジェクトの保存だけにする（保存と書き出しは別の操作）。
 *
 * @returns ダイアログ
 */
export function ExportMenu() {
  const t = useT();
  return (
    <ModalDialog
      id="export"
      title={t('export.title')}
      size="md"
      className="export-dialog"
      footerSlot
    >
      <ExportBody />
    </ModalDialog>
  );
}

// 【TS】判別共用体: `kind` の値で、持つ項目（percent があるか）が決まる。`phase.kind === 'loadingFonts'` と
//       確かめた分岐では、TypeScript が `phase.percent` を使えると分かる。
/** 書き出しの実行中の状態。 */
type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loadingFonts'; readonly percent: number }
  | { readonly kind: 'making' };

/** 書き出す対象。 */
const TARGETS = ['graph', 'map', 'network', 'table', 'legend'] as const;
type Target = (typeof TARGETS)[number];

/** 対象ごとの形式（先頭が既定）。 */
const FORMATS = {
  graph: ['svg', 'png', 'pdf'],
  map: ['svg', 'png'],
  network: ['graphml', 'gexf'],
  table: ['csv'],
  legend: ['svg', 'text'],
} as const satisfies Record<Target, readonly string[]>;
// 【TS】`(typeof FORMATS)[Target][number]` は、すべての対象の形式を合わせた共用体（'svg' | 'png' | …）。
type Format = (typeof FORMATS)[Target][number];

/** 形式の表示名（ボタンの文言にも使う）。 */
const FORMAT_LABELS: Readonly<Record<Format, MessageKey>> = {
  svg: 'export.format.svg',
  png: 'export.format.png',
  pdf: 'export.format.pdf',
  graphml: 'export.format.graphml',
  gexf: 'export.format.gexf',
  csv: 'export.format.csv',
  text: 'export.format.text',
};

/** CSV の内容の選択肢。 */
const CSV_KINDS: readonly CsvKind[] = ['nodes', 'edges', 'metrics', 'global'];
const CSV_LABELS: Readonly<Record<CsvKind, MessageKey>> = {
  nodes: 'csv.nodes',
  edges: 'csv.edges',
  metrics: 'csv.metrics',
  global: 'csv.global',
};

/**
 * ダイアログの本文。開いている間だけ描く。
 *
 * @returns 対象・形式・設定と、フッターの書き出しのボタン
 */
function ExportBody() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const mainView = useWorkspaceView((s) => s.workspace.mainView);
  const nf = getNumberFormat(locale);
  const source = useFigureSource();
  const mapSource = useMapFigureSource();
  const network = useNetwork();
  // 【なぜ】GraphML・GEXF と指標の CSV は図のノードを書き出すので、地点でまとめたときは地点のデータで引く（D-73）。
  const nodeData = useNetworkDataset(network);
  const { dataset, filter, result, graphOptions } = useCurrentMetrics();
  const csv = useCsvExport({
    dataset,
    ...(nodeData === null ? {} : { nodeData }),
    filter,
    result,
    graphOptions,
  });
  // 【なぜ】最初の対象は、いま見ている図にする（地図を見ていれば地図）。
  const [target, setTarget] = useState<Target>(mainView === 'map' ? 'map' : 'graph');
  const [format, setFormat] = useState<Format>(FORMATS[mainView === 'map' ? 'map' : 'graph'][0]);
  const [legendOf, setLegendOf] = useState<'graph' | 'map'>(mainView === 'map' ? 'map' : 'graph');
  const [csvKind, setCsvKind] = useState<CsvKind>('nodes');
  const [bom, setBom] = useState(true);
  const [formulaProtection, setFormulaProtection] = useState(true);
  const [legend, setLegend] = useState(true);
  const [credit, setCredit] = useState(true);
  // 【なぜ】既定は「含める」。画面で薄く見えている図をそのまま書き出す方が、見たものと図が食い違わない。
  // 時刻を反映しない通常の図が要るときは外せる。
  const [includeFade, setIncludeFade] = useState(true);
  const fade = useTimeFade();
  const fading = fade.nodes.size > 0 || fade.edges.size > 0;
  const [pngScale, setPngScale] = useState<number>(2);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  // 実行中の書き出し。実行中は書き出しのボタンを aria-disabled にする（同時には 1 つしか動かせないため。
  // レビュー M-13）。disabled にしないのは、押したボタンのフォーカスを保つため。
  const [busy, setBusy] = useState(false);
  // 失敗の知らせの文言のキー。null なら失敗していない。
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (dataset === null) return null;

  /**
   * 対象ごとに、書き出せない理由を返す。
   * @param tg - 対象
   * @returns 理由の文言のキー（書き出せるなら null）
   */
  const unavailable = (tg: Target): MessageKey | null =>
    tg === 'graph'
      ? source === null
        ? 'export.figure.none'
        : null
      : tg === 'map'
        ? mapSource === null
          ? 'export.map.none'
          : null
        : tg === 'network'
          ? network === null || network.graph.order === 0
            ? 'export.network.none'
            : null
          : tg === 'legend'
            ? (legendOf === 'map' ? mapSource : source) === null
              ? legendOf === 'map'
                ? 'export.map.none'
                : 'export.figure.none'
              : null
            : null;

  const choices = (): FigureChoices => ({
    legend,
    credit,
    timeFade: includeFade,
    pngScale,
    // 【なぜ】フォントはこのサイトのものを読む（外部の CDN には通信しない。NFR-02、D-43）。
    fontBaseUrl: `${import.meta.env.BASE_URL}fonts/`,
    onFontProgress: (fraction) => {
      // 【なぜ】進みの読み上げ（role=status）が細かく続くと、読み上げが追いつかず邪魔になる。10% 刻みに間引く。
      const percent = Math.min(100, Math.floor(fraction * 10) * 10);
      setPhase((prev) =>
        prev.kind === 'loadingFonts' && prev.percent === percent
          ? prev
          : { kind: 'loadingFonts', percent },
      );
    },
    onMaking: () => {
      setPhase({ kind: 'making' });
    },
  });
  const date = localDateString();

  /**
   * 選んだ対象と形式で書き出す。
   * @returns 書き出しの結果（凡例のコピー先、PNG の倍率を下げたか）
   */
  const action = (): FigureOutcome | Promise<FigureOutcome> => {
    const c = choices();
    if (target === 'graph' && source !== null)
      return format === 'svg'
        ? exportSvgFigure(source, c, date)
        : format === 'png'
          ? exportPngFigure(source, c, date)
          : exportPdfFigure(source, c, date);
    if (target === 'map' && mapSource !== null)
      return format === 'svg' ? exportMapSvg(mapSource, c, date) : exportMapPng(mapSource, c, date);
    if (target === 'network' && network !== null && (format === 'graphml' || format === 'gexf')) {
      exportNetworkFile(format, nodeData ?? dataset, network.graph, date, source);
      return {};
    }
    if (target === 'table') {
      if (!csv.save(csvKind, { bom, formulaProtection })) throw new Error('metrics-pending');
      return {};
    }
    if (target === 'legend') {
      const tg =
        legendOf === 'map'
          ? mapSource === null
            ? null
            : mapLegendTarget(mapSource, c, date)
          : source === null
            ? null
            : graphLegendTarget(source, c, date);
      if (tg === null) throw new NothingToExportError();
      return format === 'svg' ? exportLegendSvg(tg, date) : copyLegendText(tg, date);
    }
    throw new NothingToExportError();
  };

  const run = async (): Promise<void> => {
    // 【なぜ】実行中の押下は無視する。ボタンを disabled にすると、押した瞬間にフォーカスが失われるため、
    // aria-disabled で知らせ、ここで弾く。
    if (busy) return;
    setBusy(true);
    setFailed(null);
    setNote(null);
    try {
      const outcome = await action();
      if (outcome.legendText !== undefined)
        setNote(
          t(
            outcome.legendText === 'clipboard' ? 'export.legend.copied' : 'export.legend.savedText',
          ),
        );
      if (outcome.clamped !== undefined)
        setNote(
          t('export.png.clamped', {
            scale: nf.format(Number(outcome.clamped.scale.toFixed(2))),
            size: `${nf.format(outcome.clamped.width)}×${nf.format(outcome.clamped.height)} px`,
          }),
        );
    } catch (error) {
      // 【なぜ】出すものが無い失敗は、やり直しても変わらないので、理由を知らせる（汎用の文言にしない）。
      setFailed(
        error instanceof NothingToExportError
          ? 'export.legend.empty'
          : target === 'table'
            ? 'csv.failed'
            : 'export.failed',
      );
    } finally {
      setPhase({ kind: 'idle' });
      setBusy(false);
    }
  };

  const reason = unavailable(target);
  // 凡例だけの書き出し（FR-OUT-09）。凡例も出典表記も選ばれていなければ出すものが無いので、押せなくする。
  const legendChosen = legend || credit;
  const metricsPending =
    target === 'table' && (csvKind === 'metrics' || csvKind === 'global') && result === null;
  const blocked = reason !== null || (target === 'legend' && !legendChosen) || metricsPending;
  const figureLike = target === 'graph' || target === 'map' || target === 'legend';
  const pdfSize = `${nf.format(Math.round(PDF_FONT_BYTES_ESTIMATE / 1_000_000))} MB`;
  const formatName = t(FORMAT_LABELS[format]);

  /** この対象と形式で、結果に関わる注意（短い文）と、その理由の詳しい説明。 */
  const notes: { short: string | null; detail: string | null } =
    target === 'graph'
      ? format === 'pdf'
        ? {
            short: t('export.pdf.note', { size: pdfSize }),
            detail: t('export.pdf.hint', { size: pdfSize }),
          }
        : { short: null, detail: t('export.figure.hint') }
      : target === 'map'
        ? mapSource === null || mapSource.background === 'custom-empty'
          ? { short: null, detail: t('export.map.hint') }
          : format === 'svg'
            ? {
                short: t('export.map.svg.short'),
                detail: `${t('export.map.svg.note')} ${t('export.map.hint')}`,
              }
            : {
                short:
                  (mapSource.background === 'osm' || mapSource.background === 'custom'
                    ? t('export.map.png.tiles')
                    : t('export.map.png.simple')) +
                  (mapSource.background === 'custom' ? ` ${t('export.map.png.custom')}` : ''),
                detail: t('export.map.hint'),
              }
        : target === 'network'
          ? { short: null, detail: t('export.network.hint') }
          : target === 'table'
            ? { short: csv.grouped ? t('csv.groupingNote') : null, detail: t('csv.hint') }
            : {
                short: null,
                detail: t(legendOf === 'map' ? 'export.map.legend.hint' : 'export.legend.hint'),
              };

  return (
    <div aria-busy={busy} className="export-body">
      <label className="rl-form-row">
        <span className="rl-form-label">{t('export.target')}</span>
        <select
          value={target}
          onChange={(e) => {
            const next = TARGETS.find((x) => x === e.currentTarget.value);
            if (next === undefined) return;
            setTarget(next);
            setFormat(FORMATS[next][0]);
            setFailed(null);
            setNote(null);
          }}
        >
          {TARGETS.map((tg) => (
            <option key={tg} value={tg}>
              {t(`export.target.${tg}`)}
            </option>
          ))}
        </select>
      </label>
      {target === 'legend' && (
        <label className="rl-form-row">
          <span className="rl-form-label">{t('export.legendOf')}</span>
          <select
            value={legendOf}
            onChange={(e) => {
              const v = e.currentTarget.value;
              if (v === 'graph' || v === 'map') setLegendOf(v);
            }}
          >
            <option value="graph">{t('export.target.graph')}</option>
            <option value="map">{t('export.target.map')}</option>
          </select>
        </label>
      )}
      {target === 'table' ? (
        <label className="rl-form-row">
          <span className="rl-form-label">{t('export.csvKind')}</span>
          <select
            value={csvKind}
            onChange={(e) => {
              const v = CSV_KINDS.find((k) => k === e.currentTarget.value);
              if (v !== undefined) setCsvKind(v);
            }}
          >
            {CSV_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(CSV_LABELS[k])}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label className="rl-form-row">
          <span className="rl-form-label">{t('export.format')}</span>
          <select
            value={format}
            onChange={(e) => {
              const v = FORMATS[target].find((f: Format) => f === e.currentTarget.value);
              if (v !== undefined) setFormat(v);
            }}
          >
            {FORMATS[target].map((f: Format) => (
              <option key={f} value={f}>
                {t(FORMAT_LABELS[f])}
              </option>
            ))}
          </select>
        </label>
      )}
      {(target === 'graph' || target === 'map') && format === 'png' && (
        <label className="rl-form-row">
          <span className="rl-form-label">{t('export.png.scale')}</span>
          <select
            value={String(pngScale)}
            onChange={(e) => {
              setPngScale(Number(e.target.value));
            }}
          >
            {PNG_SCALES.map((n) => (
              <option key={n} value={String(n)}>
                {t('export.png.scaleOption', { n })}
              </option>
            ))}
          </select>
        </label>
      )}
      {figureLike && (
        <div className="export-checks">
          <label className="rl-check">
            <input
              type="checkbox"
              checked={legend}
              onChange={(e) => {
                setLegend(e.target.checked);
              }}
            />
            {t('export.figure.legend')}
          </label>
          <label className="rl-check">
            <input
              type="checkbox"
              checked={credit}
              onChange={(e) => {
                setCredit(e.target.checked);
              }}
            />
            {t('export.figure.credit')}
          </label>
          {fading && target !== 'legend' && (
            <label className="rl-check">
              <input
                type="checkbox"
                checked={includeFade}
                onChange={(e) => {
                  setIncludeFade(e.target.checked);
                }}
              />
              {t('export.figure.timeFade', {
                nodes: nf.format(fade.nodes.size),
                edges: nf.format(fade.edges.size),
              })}
            </label>
          )}
        </div>
      )}
      {target === 'table' && (
        <div className="export-checks">
          <label className="rl-check">
            <input
              type="checkbox"
              checked={bom}
              onChange={(e) => {
                setBom(e.target.checked);
              }}
            />
            {t('csv.bom')}
          </label>
          <label className="rl-check">
            <input
              type="checkbox"
              checked={formulaProtection}
              onChange={(e) => {
                setFormulaProtection(e.target.checked);
              }}
            />
            {t('csv.protection')}
          </label>
        </div>
      )}
      {/* 【なぜ】書き出せない理由は、押せないボタンの近くに出し、ボタンと結ぶ（読み上げで理由が分かるように）。 */}
      {(reason !== null || (target === 'legend' && !legendChosen) || metricsPending) && (
        <p id="export-blocked" className="rl-callout export-blocked">
          {t(reason ?? (metricsPending ? 'csv.metricsPending' : 'export.legend.none'))}
        </p>
      )}
      {/* 出力結果に影響する制約は隠さず短く書き、技術的な理由は「詳しく」に移す（§6.5）。 */}
      {reason === null && notes.short !== null && (
        <p className="rl-muted export-note">{notes.short}</p>
      )}
      {notes.detail !== null && (
        <details className="rl-disclosure export-detail">
          <summary>{t('export.more')}</summary>
          <div className="rl-disclosure-body rl-muted">{notes.detail}</div>
        </details>
      )}
      <div role="status" className="rl-muted export-status">
        {phase.kind === 'loadingFonts'
          ? t('export.pdf.loading', { percent: phase.percent })
          : phase.kind === 'making'
            ? t('export.pdf.making')
            : (note ?? '')}
      </div>
      <div role="alert" className="export-alert">
        {failed === null ? '' : t(failed)}
      </div>
      <DialogFooter>
        <button
          type="button"
          onClick={() => {
            uiStore.getState().setOpenDialog(null);
          }}
        >
          {t('dialog.close')}
        </button>
        <button
          type="button"
          className="rl-primary"
          disabled={blocked}
          aria-disabled={busy}
          aria-describedby={blocked ? 'export-blocked' : undefined}
          onClick={() => {
            void run();
          }}
        >
          {target === 'legend' && format === 'text'
            ? t('export.runCopy')
            : t('export.run', { format: target === 'table' ? 'CSV' : formatName })}
        </button>
      </DialogFooter>
    </div>
  );
}
