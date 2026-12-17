import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  FALLBACK_LOCALE,
  LOCALES,
  LOCALE_NAMES,
  TEXT_DIRECTION,
  interpolate,
  isLocale,
  pickLocale,
  translate,
  translateText,
  type MessageKey,
} from './index';
import { en } from './messages/en';
import { ja } from './messages/ja';

describe('辞書', () => {
  it('FR-UI-01: 日英の辞書のキーが一致する（実行時）', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort());
  });

  it('FR-UI-01: 同じキーの差し込み名の集合が日英でそろっている', () => {
    const names = (v: string) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    // Object.keys は string[] を返すので、辞書のキー型に限定するために as を使う（キーは辞書自身から取っている）。
    for (const key of Object.keys(ja) as (keyof typeof ja)[]) {
      expect(names(en[key])).toEqual(names(ja[key]));
    }
  });

  it('FR-UI-01: どの文言も空でない', () => {
    for (const dict of [ja, en]) {
      for (const v of Object.values(dict)) expect(v.length).toBeGreaterThan(0);
    }
  });
});

describe('translate', () => {
  it('FR-UI-01: 言語ごとの文言を返す', () => {
    expect(translate('ja', 'app.tagline')).toBe('歴史研究のためのネットワーク可視化ツール');
    expect(translate('en', 'app.tagline')).toBe(
      'A network visualization tool for historical research',
    );
  });

  it('FR-UI-01: 差し込みの無い文言に params を渡しても変わらない', () => {
    expect(translate('en', 'app.title', { name: 'x' })).toBe('Relata');
  });
});

describe('interpolate', () => {
  it('FR-UI-01: {name} を値で置き換え、数値は文字列にする', () => {
    expect(interpolate('{name} は {n} 件', { name: '甲', n: 3 })).toBe('甲 は 3 件');
  });

  it('FR-UI-01: 足りない差し込みはそのまま残る', () => {
    expect(interpolate('{a} と {b}', { a: 'x' })).toBe('x と {b}');
    expect(interpolate('{a}')).toBe('{a}');
  });

  it('FR-UI-01: toString のような継承プロパティ名は置換しない', () => {
    expect(interpolate('{toString}', {})).toBe('{toString}');
  });

  it('FR-UI-01: 値の中の {…} は再度置換されない', () => {
    expect(interpolate('{a} {b}', { a: '{b}', b: 'B' })).toBe('{b} B');
  });

  it('FR-UI-01、NFR-09: アラビア文字の値が 1 文字も変わらずに含まれる', () => {
    const name = 'ابن خلدون';
    const out = interpolate('人物: {name}', { name });
    expect(out).toBe('人物: ابن خلدون');
  });
});

describe('isLocale', () => {
  it('FR-UI-01: ja と en だけが true', () => {
    expect(isLocale('ja')).toBe(true);
    expect(isLocale('en')).toBe(true);
  });

  it('FR-UI-01: 数値、null、undefined、未対応の言語、大文字は false', () => {
    for (const v of [1, null, undefined, 'fr', 'EN', '', {}, ['ja']]) {
      expect(isLocale(v)).toBe(false);
    }
  });
});

describe('pickLocale', () => {
  it('FR-UI-01: 地域つきのタグは主言語で判定する', () => {
    expect(pickLocale(['en-GB'])).toBe('en');
    expect(pickLocale(['en-US'])).toBe('en');
    expect(pickLocale(['ja-JP'])).toBe('ja');
  });

  it('FR-UI-01: 大文字小文字を区別しない', () => {
    expect(pickLocale(['EN-us'])).toBe('en');
    expect(pickLocale(['JA'])).toBe('ja');
  });

  it('FR-UI-01: 先頭から見て最初に当たった言語を選ぶ', () => {
    expect(pickLocale(['fr-FR', 'en-US', 'ja'])).toBe('en');
  });

  it('FR-UI-01: 空の配列なら既定の言語', () => {
    expect(pickLocale([])).toBe(DEFAULT_LOCALE);
  });

  it('FR-UI-01: 未対応の言語だけなら FALLBACK_LOCALE（en）', () => {
    expect(FALLBACK_LOCALE).toBe('en');
    expect(pickLocale(['ar', 'fa'])).toBe('en');
    expect(pickLocale(['fr-FR', 'ar-SA'])).toBe('en');
  });

  it('FR-UI-01: 未対応の言語のあとに ja があれば ja', () => {
    expect(pickLocale(['ar', 'ja'])).toBe('ja');
  });
});

describe('言語ごとの表', () => {
  it('FR-UI-01: 言語名と文字の向きが、すべての言語にある', () => {
    for (const l of LOCALES) {
      expect(LOCALE_NAMES[l].length).toBeGreaterThan(0);
      expect(['ltr', 'rtl']).toContain(TEXT_DIRECTION[l]);
    }
  });
});

describe('訳す前の文を訳す（D-85、T4-19）', () => {
  it('FR-UI-01: 読み込みの問題の説明を、英語の画面では英語で出す', () => {
    expect(translateText('en', { key: 'io.issue.columnCount' })).toBe(
      'The number of columns differs from the header. The row was kept.',
    );
    expect(translateText('ja', { key: 'io.issue.columnCount' })).toBe(
      'ヘッダと列数が異なります。行は保持しました。',
    );
  });

  it('FR-UI-01: 入れ子の差し込み（始点・暦の名前）も同じ言語で訳す', () => {
    const text = {
      key: 'io.issue.dateUnreadable',
      params: {
        value: '1700-02-29',
        reason: {
          key: 'date.reason.noDay',
          params: {
            calendar: { key: 'date.calendarName.gregorian' },
            year: '1700',
            month: '2',
            day: '29',
          },
        },
      },
    };
    expect(translateText('ja', text)).toBe(
      '「1700-02-29」を読めません（西暦の 1700 年 2 月に 29 日はありません）。',
    );
    expect(translateText('en', text)).toBe(
      'Cannot read "1700-02-29" (Month 2 of year 1700 in the Gregorian calendar has no day 29).',
    );
    expect(
      translateText('en', {
        key: 'io.issue.unknownNode',
        params: { end: { key: 'io.end.targetCap' }, value: 'محمد' },
      }),
    ).toBe(
      'Target "محمد" is not in the node table. A provisional node was created from this value and connected.',
    );
  });

  it('FR-UI-01: 辞書に無いキー（入れ子を含む）は undefined を返し、呼ぶ側が保存された文で代える', () => {
    expect(translateText('en', { key: 'no.such.key' })).toBeUndefined();
    expect(translateText('en', { key: 'toString' })).toBeUndefined();
    expect(
      translateText('en', { key: 'io.issue.edgeSkipped', params: { problem: { key: 'nope' } } }),
    ).toBeUndefined();
  });

  it('FR-UI-01: 英語の辞書の読み込みの問題・日付の説明に、日本語が混じらない', () => {
    // 【なぜ】訳し忘れ（日本語の文の写し）を見つける。確からしさの説明は、受け付ける日本語の値を示すので除く。
    const allowed = new Set(['io.issue.certaintyUnreadable']);
    const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}「」]/u;
    const leaks = Object.entries(en).filter(
      ([key, value]) =>
        (key.startsWith('io.') || key.startsWith('date.')) &&
        !allowed.has(key) &&
        japanese.test(value),
    );
    expect(leaks).toEqual([]);
  });

  it('FR-UI-01: 日本語と英語で、差し込みの名前がそろっている', () => {
    const names = (s: string): string[] =>
      [...s.matchAll(/\{(\w+)\}/gu)].map((m) => m[1] ?? '').sort();
    const mismatched = Object.keys(ja).filter(
      (key) =>
        (key.startsWith('io.') || key.startsWith('date.')) &&
        JSON.stringify([...new Set(names(ja[key as MessageKey]))]) !==
          JSON.stringify([...new Set(names(en[key as MessageKey]))]),
    );
    expect(mismatched).toEqual([]);
  });
});

describe('訳す前の文の入れ子の上限（PR #88 のレビュー）', () => {
  /**
   * 根から depth 段の入れ子の訳す前の文を作る（根の深さは 0）。
   *
   * @param depth - いちばん内側の深さ
   * @returns 入れ子の訳す前の文
   */
  function nested(depth: number): Parameters<typeof translateText>[1] {
    let text: Parameters<typeof translateText>[1] = { key: 'io.what.empty' };
    for (let i = 0; i < depth; i += 1)
      text = { key: 'io.issue.edgeSkipped', params: { problem: text } };
    return text;
  }

  it('FR-UI-01: 検査と同じ上限（深さ 8）まで訳し、それより深ければ訳さない', () => {
    expect(translateText('en', nested(8))).toContain('was not imported');
    expect(translateText('en', nested(9))).toBeUndefined();
    expect(() => translateText('en', nested(4000))).not.toThrow();
  });
});
