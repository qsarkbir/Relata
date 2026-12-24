import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FONTS } from '../../src/views/libraries';

const APP_DIR = new URL('../../src/app/', import.meta.url);

// 【なぜ】Vitest は CSS の import を空にして返すので、ファイルとして読む。
const css = readFileSync(new URL('fonts.css', APP_DIR), 'utf8');

/**
 * CSS から、正規表現の 1 つめの括弧に合う部分をすべて取り出す。
 *
 * @param pattern - `g` の付いた正規表現
 * @returns 出てきた順の一覧
 */
function capture(pattern: RegExp): string[] {
  return [...css.matchAll(pattern)].map((match) => match[1] ?? '');
}

describe('画面の書体（D-88）', () => {
  it('FR-UI-05: 「Relata について」の一覧と、fonts.css の書体が一致する', () => {
    const loaded = new Set(capture(/font-family: '?([^';]+)'?;/gu));
    const listed = FONTS.filter((font) => font.usedIn.includes('screen')).map((font) => font.name);
    expect([...loaded].sort()).toEqual(listed.sort());
  });

  it('NFR-02: 書体はすべて同梱のファイルから読み込み、外部の URL を使わない', () => {
    const urls = capture(/url\(['"]?([^'")]+)['"]?\)/gu);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).toMatch(/^\.\/fonts\/[\w-]+\.woff2$/u);
      expect(existsSync(fileURLToPath(new URL(url, APP_DIR)))).toBe(true);
    }
  });
});
