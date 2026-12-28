// public/icons/relata.svg から、SVG のアイコンを使えないブラウザと端末のための PNG を作る（D-94）。
// 使い方: npm run icons:generate
// Playwright の Chromium が見つからないときは、環境変数 RELATA_CHROMIUM に実行ファイルの場所を書く。
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ICON_DIR = new URL('../public/icons/', import.meta.url);

const OUTPUTS = [
  // タブ用。背景は透明のまま、枠いっぱいに描く。
  { name: 'favicon-48.png', size: 48, drawnSize: 48, background: 'transparent' },
  // iPhone・iPad のホーム画面用。
  // 【なぜ】透明な部分は黒く塗られるので、白い背景を敷く。角は端末が丸く切るので、周りに余白を取る。
  { name: 'apple-touch-icon.png', size: 180, drawnSize: 132, background: '#ffffff' },
];

const svg = await readFile(new URL('relata.svg', ICON_DIR));
const svgUrl = `data:image/svg+xml;base64,${svg.toString('base64')}`;

const browser = await chromium.launch({ executablePath: process.env.RELATA_CHROMIUM });
try {
  const page = await browser.newPage();
  for (const { name, size, drawnSize, background } of OUTPUTS) {
    // 画像 1 枚を中央に置いたページを、画像と同じ大きさの窓で撮る。
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<body style="margin:0;height:100vh;display:grid;place-items:center;background:${background}">
         <img src="${svgUrl}" width="${drawnSize}" height="${drawnSize}">
       </body>`,
    );
    await page.screenshot({ path: fileURLToPath(new URL(name, ICON_DIR)), omitBackground: true });
  }
} finally {
  await browser.close();
}
