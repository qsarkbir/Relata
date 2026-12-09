/**
 * プロジェクトファイルの版 4（D-67、T4-00）: 暦の列挙と `ego` のフィルタの追加、版 3 → 4 の移行。
 *
 * v0.3 で公開した見本（版 3）の写しを `tests/fixtures/io/project/v3/` に置き、移行で中身が変わらないことを確かめる。
 */
import { describe, expect, it } from 'vitest';
import { toFilterId, type FilterState } from '../../core/filter';
import { CALENDAR_IDS, isPlainObject, toNodeId, type Dataset } from '../../core/model';
// 【なぜ】v0.3 で公開した見本（版 3）の写し。公開ファイルは v0.4.0 の公開（T4-06）で版 4 に作り直したので、写しで移行を確かめる。
import maghribV3 from '../../../tests/fixtures/io/project/v3/maghrib-v0.3.relata.json?raw';
import lettersV3 from '../../../tests/fixtures/io/project/v3/letters-v0.3.relata.json?raw';
import { cleanDataset, cleanFilter, sampleSettings } from './fixtures/projectFixture';
import {
  MIGRATIONS,
  migrateV3ToV4,
  parseProject,
  serializeProject,
  type ParseProjectResult,
} from './project';
import { CURRENT_FORMAT_VERSION, type ProjectParts } from './types';

const AT = '2026-12-04T00:00:00Z';

function obj(text: string): Record<string, unknown> {
  const x: unknown = JSON.parse(text);
  if (!isPlainObject(x)) throw new Error('オブジェクトではない');
  return x;
}
function ok(r: ParseProjectResult) {
  if (!r.ok) throw new Error(`失敗: ${r.kind} ${r.path} ${r.reason}`);
  return r;
}

const egoFilter: FilterState = {
  ...cleanFilter,
  filters: [
    ...cleanFilter.filters,
    { id: toFilterId('ego1'), kind: 'ego', center: toNodeId('p1'), depth: 2, direction: 'out' },
  ],
};

describe('版 3 → 4 の移行（D-67、FR-PJ-03）', () => {
  it('FR-PJ-03: 今の版は 4 で、移行の一覧に 3 → 4 がある', () => {
    expect(CURRENT_FORMAT_VERSION).toBe(4);
    expect(MIGRATIONS[3]).toBe(migrateV3ToV4);
  });

  it('FR-PJ-03: 移行関数は版だけを上げ、他は変えない。壊れた入力はそのまま返す', () => {
    expect(migrateV3ToV4({ formatVersion: 3, keep: [1], view: { x: 1 } })).toEqual({
      formatVersion: 4,
      keep: [1],
      view: { x: 1 },
    });
    expect(migrateV3ToV4(5)).toBe(5);
    expect(migrateV3ToV4(null)).toBeNull();
  });

  it('FR-PJ-03: v0.3 の公開見本（版 3 の写し）が 3 → 4 で、警告なしで開け、中身は版 3 のまま', () => {
    for (const text of [maghribV3, lettersV3]) {
      const raw = obj(text);
      expect(raw.formatVersion).toBe(3);
      const r = ok(parseProject(text));
      expect(r.value.formatVersion).toBe(4);
      expect(r.warnings).toEqual([]);
      // 版の番号だけを 4 にした同じファイルと、読んだ結果が一致する（移行が中身を変えない）
      const asV4 = ok(parseProject(JSON.stringify({ ...raw, formatVersion: 4 })));
      expect(r.value).toEqual(asV4.value);
    }
  });

  it('FR-PJ-03: v0.3 の見本を版 4 で保存し直しても、内容は変わらない', () => {
    const r = ok(parseProject(maghribV3));
    const saved = serializeProject(r.value, AT);
    expect(obj(saved).formatVersion).toBe(4);
    const again = ok(parseProject(saved));
    expect(again.value.dataset).toEqual(r.value.dataset);
    expect(again.value.importSettings).toEqual(r.value.importSettings);
    expect(again.value.view).toEqual(r.value.view);
  });

  it('FR-PJ-03: 版 5 以上は、新しい版として読まずに断る（v0.3 のアプリが版 4 を断るのと同じ扱い）', () => {
    for (const v of [5, 99]) {
      const r = parseProject(JSON.stringify({ ...obj(maghribV3), formatVersion: v }));
      expect(r).toMatchObject({ ok: false, kind: 'newer-version', fileVersion: v });
    }
  });
});

describe('版 4 で足した値の往復（FR-PJ-01、FR-TM-07、FR-TM-08、FR-GR-06）', () => {
  it('FR-TM-07 / FR-TM-08: 列ごとの暦に、新しい暦を保存して読み直せる', () => {
    const parts: ProjectParts = {
      dataset: cleanDataset(),
      importSettings: {
        ...sampleSettings,
        columnCalendars: CALENDAR_IDS.map((calendar) => ({ column: `c-${calendar}`, calendar })),
      },
      view: { filter: cleanFilter },
    };
    const r = ok(parseProject(serializeProject(parts, AT)));
    expect(r.value.importSettings.columnCalendars).toEqual(parts.importSettings.columnCalendars);
  });

  it('FR-TM-07 / FR-TM-08: 新しい暦の日付（FuzzyDate.calendar）を持つデータも読める', () => {
    const base = cleanDataset();
    const [first, ...rest] = base.nodes;
    if (first?.time?.kind !== 'span') throw new Error('前提: p1 は期間を持つ');
    const dataset: Dataset = {
      ...base,
      nodes: [
        { ...first, time: { ...first.time, start: { ...first.time.start, calendar: 'rumi' } } },
        ...rest,
      ],
    };
    const r = ok(
      parseProject(
        serializeProject(
          { dataset, importSettings: sampleSettings, view: { filter: cleanFilter } },
          AT,
        ),
      ),
    );
    expect(r.value.dataset).toEqual(dataset);
  });

  it('FR-PJ-01: 知らない暦の ID は、壊れたファイルとして経路を返す', () => {
    const o = obj(
      serializeProject(
        { dataset: cleanDataset(), importSettings: sampleSettings, view: { filter: cleanFilter } },
        AT,
      ),
    );
    const settings = o.importSettings;
    if (!isPlainObject(settings) || !Array.isArray(settings.columnCalendars))
      throw new Error('settings');
    settings.columnCalendars = [{ column: 'born', calendar: 'coptic' }];
    expect(parseProject(JSON.stringify(o))).toMatchObject({
      ok: false,
      kind: 'broken',
      path: 'importSettings.columnCalendars[0].calendar',
    });
  });

  it('FR-GR-06 / FR-PJ-01: ego のフィルタを保存して読み直すと同じで、警告も無い', () => {
    const parts: ProjectParts = {
      dataset: cleanDataset(),
      importSettings: sampleSettings,
      view: { filter: egoFilter },
    };
    const r = ok(parseProject(serializeProject(parts, AT)));
    expect(r.value.view.filter).toEqual(egoFilter);
    expect(r.warnings).toEqual([]);
  });

  it('FR-GR-06: 中心がデータに無い ego のフィルタは、ファイルは開き、警告にする', () => {
    const filter: FilterState = {
      ...cleanFilter,
      filters: [
        {
          id: toFilterId('ego1'),
          kind: 'ego',
          center: toNodeId('nobody'),
          depth: 1,
          direction: 'both',
        },
      ],
    };
    const r = ok(
      parseProject(
        serializeProject(
          { dataset: cleanDataset(), importSettings: sampleSettings, view: { filter } },
          AT,
        ),
      ),
    );
    expect(r.warnings).toEqual([
      {
        source: 'filter',
        issue: { kind: 'ego-center-missing', filterId: toFilterId('ego1'), nodeId: 'nobody' },
      },
    ]);
  });
});
