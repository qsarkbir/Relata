import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { checkTileUrl, TILE_PLACEHOLDERS } from '../core/geo';
import type { TileUrlProblem } from '../core/geo';
import type { Dataset } from '../core/model';
import { MAP_BACKGROUNDS, MAP_EDGE_DIRECTIONS, MAP_EDGE_SHAPES, MAP_LABELS } from '../core/project';
import type { GraphViewSettings, MapBackground } from '../core/project';
import { mapBundlingController, mapViewStore, type BundlingView } from '../state';
import { BundlingControls, BundlingInfo } from './BundlingControls';
import { EncodingControls } from './EncodingControls';
import { GeoSourceControls, GeoSourceInfo } from './GeoSourceControls';
import { useMapView, useT } from './hooks';
import { PanelSection } from './ui/CollapsibleSection';
import { Field } from './ui/Field';
import { isImeComposing } from './ui/ime';
import { tRich } from './richText';

/** {@link MapSettings} の props。 */
interface Props {
  /** 元のデータ（座標の出どころの選択肢に使う）。 */
  readonly dataset: Dataset;
  /**
   * 図のノードに対応するデータ（色・大きさの割り当ての選択肢に使う）。地点でまとめたときは地点のデータ（D-73）。
   * 省略すれば `dataset`。
   */
  readonly nodeData?: Dataset;
  readonly geoAttrs: GraphViewSettings['geoAttrs'];
  readonly bundlingView: BundlingView;
}

/**
 * 利用者のタイルの URL が使えない理由の文言のキー。
 *
 * @param url - 入力した URL
 * @returns 使えるなら null。使えなければ理由（空なら `empty`）
 */
function tileProblemOf(url: string): TileUrlProblem | 'empty' | null {
  if (url === '') return 'empty';
  const c = checkTileUrl(url);
  return c.ok ? null : c.problem;
}

/**
 * 地図の表示の設定（右端の引き出しの中身。D-48）。背景地図、通信の注意、座標の出どころ。
 *
 * 地図だけの設定（`view.map`）と、グラフと共通の座標の出どころ（`view.geoSource`）を編集する。
 * 【なぜ】URL と帰属表示の文は、入力の途中の文字をそのまま地図の背景にしない。途中で使える形になった URL
 * （例: `…/{y}.p`）が、利用者のタイルのサーバーへ無駄な要求を送るため。入力欄を離れたとき（blur）か Enter で反映する。
 *
 * @param props - データ、旧版の属性の指定
 * @returns 設定欄
 */
// 【TS】`GraphViewSettings['geoAttrs']`（下の props）は、グラフの設定の `geoAttrs` 項目の型を取り出す添字アクセス型。
//       旧版の読み替え元の値を、型を書き写さずにそのまま受け渡すために使う。
export function MapSettings({ dataset, nodeData, geoAttrs, bundlingView }: Props) {
  const t = useT();
  const map = useMapView((s) => s.map);
  const { patchMap, patchCustomTiles } = mapViewStore.getState();
  const [urlDraft, setUrlDraft] = useState(map.customTiles.url);
  const [attrDraft, setAttrDraft] = useState(map.customTiles.attribution);
  // 開いたファイルや別のプロジェクトで保存値が変わったら、下書きを置き直す。
  const [seen, setSeen] = useState(map.customTiles);
  if (seen !== map.customTiles) {
    setSeen(map.customTiles);
    if (seen.url !== map.customTiles.url) setUrlDraft(map.customTiles.url);
    if (seen.attribution !== map.customTiles.attribution) setAttrDraft(map.customTiles.attribution);
  }
  const problem = tileProblemOf(urlDraft);
  const removed = map.customTiles.removedParams ?? [];
  const commitUrl = (): void => {
    if (urlDraft !== map.customTiles.url) patchCustomTiles({ url: urlDraft });
  };
  const commitAttr = (): void => {
    if (attrDraft !== map.customTiles.attribution) patchCustomTiles({ attribution: attrDraft });
  };
  const commitOnEnter = (commit: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    // 変換を確定する Enter で、入力途中の URL を確定しない。
    if (e.key === 'Enter' && !isImeComposing(e)) commit();
  };

  return (
    <>
      <PanelSection
        title={t('map.background')}
        id="display-map-background"
        info={
          <>
            <p>{t('map.background.info.osm')}</p>
            <p>{t('map.background.info.simple')}</p>
            <p>{t('map.background.info.custom')}</p>
            <h3>{t('map.privacy.title')}</h3>
            <p data-testid="map-privacy">{t('map.privacy.body')}</p>
            <p>{t('map.tileAttribution.hint')}</p>
            <p>{t('map.tileTerms')}</p>
          </>
        }
      >
        <fieldset className="map-background">
          <legend className="visually-hidden">{t('map.background')}</legend>
          {MAP_BACKGROUNDS.map((b: MapBackground) => (
            <label key={b} className="map-radio">
              <input
                type="radio"
                name="map-background"
                checked={map.background === b}
                onChange={() => {
                  patchMap({ background: b });
                }}
              />
              {t(`map.background.${b}`)}
            </label>
          ))}
        </fieldset>
        {map.background === 'custom' && (
          <div className="map-custom-tiles">
            <Field label={t('map.tileUrl')}>
              <input
                type="url"
                dir="ltr"
                spellCheck={false}
                autoComplete="off"
                value={urlDraft}
                aria-describedby="map-tile-url-help"
                aria-invalid={problem !== null && problem !== 'empty'}
                onChange={(e) => {
                  setUrlDraft(e.currentTarget.value);
                }}
                onBlur={commitUrl}
                onKeyDown={commitOnEnter(commitUrl)}
              />
            </Field>
            <p id="map-tile-url-help" className="rl-section-note">
              {t('map.tileUrl.hint')} ({TILE_PLACEHOLDERS.join(' ')})
            </p>
            {problem !== null && (
              <p role="alert" className="map-tile-problem">
                {t(`map.tileProblem.${problem}`)}
              </p>
            )}
            {removed.length > 0 && (
              <p role="status" className="map-tile-problem" data-testid="map-removed-params">
                {tRich(t, 'map.tileKeysRemoved', {}, { names: removed.join(', ') })}
              </p>
            )}
            <Field label={t('map.tileAttribution')}>
              <input
                type="text"
                value={attrDraft}
                onChange={(e) => {
                  setAttrDraft(e.currentTarget.value);
                }}
                onBlur={commitAttr}
                onKeyDown={commitOnEnter(commitAttr)}
              />
            </Field>
          </div>
        )}
      </PanelSection>
      <PanelSection title={t('map.geo.title')} id="display-map-geo" info={<GeoSourceInfo />}>
        <GeoSourceControls dataset={dataset} geoAttrs={geoAttrs} />
      </PanelSection>
      <PanelSection
        title={t('display.category.style')}
        id="display-map-style"
        info={<p>{t('graph.numericHint')}</p>}
      >
        <Field label={t('map.edgeShape')}>
          <select
            value={map.edgeShape}
            onChange={(e) => {
              const edgeShape = MAP_EDGE_SHAPES.find((shape) => shape === e.currentTarget.value);
              if (edgeShape !== undefined) patchMap({ edgeShape });
            }}
          >
            {MAP_EDGE_SHAPES.map((shape) => (
              <option key={shape} value={shape}>
                {t(`map.edgeShape.${shape}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('graph.direction')}>
          <select
            value={map.direction}
            onChange={(e) => {
              const direction = MAP_EDGE_DIRECTIONS.find(
                (style) => style === e.currentTarget.value,
              );
              if (direction !== undefined) patchMap({ direction });
            }}
          >
            {MAP_EDGE_DIRECTIONS.map((direction) => (
              <option key={direction} value={direction}>
                {t(`graph.${direction}`)}
              </option>
            ))}
          </select>
        </Field>
        <EncodingControls
          dataset={nodeData ?? dataset}
          settings={map.encoding}
          showShape={false}
          onChange={(encoding) => {
            patchMap({ encoding });
          }}
        />
      </PanelSection>
      <PanelSection
        title={t('graph.section.bundling')}
        id="display-map-bundling"
        info={<BundlingInfo />}
      >
        <BundlingControls
          settings={map.bundling}
          view={bundlingView}
          controller={mapBundlingController}
          onChange={(bundling) => {
            patchMap({ bundling });
          }}
        />
      </PanelSection>
      <PanelSection title={t('map.labels')} id="display-map-labels">
        {/* 【なぜ】節の見出し（地図のラベル）と同じ言葉を繰り返さない。グラフの「ラベル」の欄と同じ名前にする。 */}
        <Field label={t('graph.labels')}>
          <select
            value={map.labels}
            onChange={(e) => {
              const labels = MAP_LABELS.find((mode) => mode === e.currentTarget.value);
              if (labels !== undefined) patchMap({ labels });
            }}
          >
            {MAP_LABELS.map((mode) => (
              <option key={mode} value={mode}>
                {t(`map.labels.${mode}`)}
              </option>
            ))}
          </select>
        </Field>
      </PanelSection>
      <PanelSection title={t('map.playback.title')} id="display-map-playback">
        <Field label={t('map.playback.particles')} inline>
          <input
            type="checkbox"
            checked={map.playback.particles}
            onChange={(e) => {
              patchMap({ playback: { ...map.playback, particles: e.currentTarget.checked } });
            }}
          />
        </Field>
        <Field label={t('map.playback.degree')} inline>
          <input
            type="checkbox"
            checked={map.playback.cumulativeDegree}
            onChange={(e) => {
              patchMap({
                playback: { ...map.playback, cumulativeDegree: e.currentTarget.checked },
              });
            }}
          />
        </Field>
      </PanelSection>
    </>
  );
}
