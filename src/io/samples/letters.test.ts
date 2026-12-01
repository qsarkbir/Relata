import { describe, expect, it } from 'vitest';
import personsCsv from '../../../public/samples/letters/persons.csv?raw';
import lettersCsv from '../../../public/samples/letters/letters.csv?raw';
import sampleText from '../../../public/samples/letters.relata.json?raw';
import { checkDataset } from '../../core/model';
import { parseProject } from '../project';
import { LETTERS_SAMPLE } from './catalog';
import { buildLettersSample, buildLettersTables } from './letters';

describe('FR-IN-09 / UC-3: チュートリアル用の架空の書簡網', () => {
  const tables = buildLettersTables();
  const sample = buildLettersSample(tables);

  it('FR-IN-09: 種が固定なので何度作っても同じ表になり、公開した CSV とプロジェクトに一致する', () => {
    expect(buildLettersTables()).toEqual(tables);
    expect(personsCsv).toBe(tables.persons);
    expect(lettersCsv).toBe(tables.letters);
    const restored = parseProject(sampleText);
    if (!restored.ok) throw new Error(restored.reason);
    expect(restored.warnings).toEqual([]);
    expect(restored.value.dataset).toEqual(sample.dataset);
    expect(restored.value.importSettings).toEqual(sample.importSettings);
  });

  it('FR-IN-09: 架空のデータであることを題名と説明に書く', () => {
    expect(LETTERS_SAMPLE.title).toMatch(/Fictional/u);
    expect(LETTERS_SAMPLE.description).toMatch(/fictional/u);
    expect(sample.dataset.meta.title).toBe(LETTERS_SAMPLE.title);
  });

  it('UC-3: 38 人・320 通の有向の書簡で、居住地の記録が無い 1 人は地図に載らない', () => {
    expect(sample.dataset.nodes).toHaveLength(38);
    expect(sample.dataset.edges).toHaveLength(320);
    expect(sample.dataset.edges.every((e) => e.directed)).toBe(true);
    const noGeo = sample.dataset.nodes.filter((n) => n.geo?.kind !== 'point');
    expect(noGeo.map((n) => n.geo)).toEqual([{ kind: 'missing', reason: 'unrecorded' }]);
    expect(checkDataset(sample.dataset)).toEqual([]);
  });

  it('UC-3 / FR-TM-06: 日付はヒジュラ暦の原文を保ち、欠落（□）と記載なし（空欄）を区別する', () => {
    const times = sample.dataset.edges.map((e) => e.time);
    // 【TS】`flatMap` で、期間（span）の開始の日付だけを取り出す（型も FuzzyDate に絞られる）。
    const dated = times.flatMap((t) => (t?.kind === 'span' ? [t.start] : []));
    expect(dated.length).toBeGreaterThan(300);
    for (const d of dated) expect(d.calendar).toBe('hijri');
    expect(times.some((t) => t?.kind === 'missing' && t.reason === 'lost')).toBe(true);
    expect(times.some((t) => t?.kind === 'missing' && t.reason === 'unrecorded')).toBe(true);
    // 幅のある年代（頃、範囲、年だけ）と、日まで分かる日付の両方がある。
    const labels = dated.map((d) => d.label);
    expect(labels.some((l) => l.startsWith('c. '))).toBe(true);
    expect(labels.some((l) => /^\d{3}-\d{3}$/u.test(l))).toBe(true);
    expect(labels.some((l) => /^\d{1,2} \S/u.test(l))).toBe(true);
  });

  it('UC-3: 923 年（1517 年）の征服の後、イスタンブルとカイロの書簡が現れる（時間の再生で変化が見える）', () => {
    const cityOf = new Map(
      sample.dataset.nodes.map((n) => {
        const city = n.attrs.city;
        return [n.id, city?.kind === 'value' ? String(city.value) : ''];
      }),
    );
    const yearOf = (label: string): number => Number(/\d{3}/u.exec(label)?.[0] ?? NaN);
    const istanbulCairo = sample.dataset.edges.filter((e) => {
      const pair = new Set([cityOf.get(e.source), cityOf.get(e.target)]);
      return pair.has('Istanbul') && pair.has('Cairo');
    });
    const years = istanbulCairo.flatMap((e) =>
      e.time?.kind === 'span' ? [yearOf(e.time.start.label)] : [],
    );
    expect(years.length).toBeGreaterThan(5);
    expect(years.every((y) => y >= 923)).toBe(true);
  });
});
