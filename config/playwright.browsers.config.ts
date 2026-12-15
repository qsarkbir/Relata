import { defineConfig, devices } from '@playwright/test';
import base from '../playwright.config';

/**
 * 通常CIのChromiumとは別に、ローカル製品版とFirefox/WebKitを検証する。
 *
 * 【なぜ】この設定は config/ に置く（設計書 §4.2）。testDir と webServer.cwd は、取り込む
 * ../playwright.config.ts が絶対パスで持つので、ここでは書き直さない。
 * 実行: npm run test:browsers -- --project chrome --project edge
 */
export default defineConfig({
  ...base,
  projects: [
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
