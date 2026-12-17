import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SAMPLES } from './catalog';

/**
 * 公開しているファイルの場所（リポジトリの public/ の下）。
 *
 * @param path - public/ からの相対パス
 * @returns ファイルの URL
 */
const publicPath = (path: string): URL => new URL(`../../../public/${path}`, import.meta.url);

describe('サンプルの一覧', () => {
  it('FR-IN-09: 選択画面に出すノードとエッジの数が、同梱のファイルと一致する', () => {
    for (const sample of SAMPLES) {
      const text = readFileSync(publicPath(sample.path), 'utf8');
      const parsed: unknown = JSON.parse(text);
      // 【なぜ】ファイルの形は io/project の検査が保証する。ここでは数だけを数える。
      const dataset =
        typeof parsed === 'object' && parsed !== null && 'dataset' in parsed
          ? (parsed.dataset as { nodes: unknown[]; edges: unknown[] }) // 理由: 数を数えるだけの最小の形
          : null;
      expect(dataset?.nodes.length).toBe(sample.size.nodes);
      expect(dataset?.edges.length).toBe(sample.size.edges);
    }
  });

  it('FR-IN-09: 選択画面の小さな図のファイルがある', () => {
    for (const sample of SAMPLES) expect(existsSync(publicPath(sample.thumbnail))).toBe(true);
  });
});
