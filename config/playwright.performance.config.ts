import { defineConfig } from '@playwright/test';

// 【なぜ】既定の 4173 は他の worktree の build を測ってしまうので、性能測定は 4194 に固定する。
//   ../playwright.config.ts は import の時点で RELATA_E2E_PORT を読むため、import より前に既定を入れる。
process.env.RELATA_E2E_PORT ??= '4194';
const { default: base } = await import('../playwright.config');

/**
 * 実機依存の性能測定。通常CIと分け、直列・再試行なしで測定値を残す。
 *
 * 【なぜ】この設定は config/ に置く（設計書 §4.2）。Playwright は testDir、outputDir、
 * reporter の outputFile を、この設定ファイルの場所（config/）から解決する。
 * 測定値は従来どおりルートの performance-results/ に残すため、`../` から書く。
 * 実行: npm run test:performance
 */
export default defineConfig({
  ...base,
  testDir: '../tests/performance',
  outputDir: '../performance-results/artifacts',
  timeout: 180_000,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: '../performance-results/results.json' }]],
});
