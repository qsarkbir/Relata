import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Vite の設定。
 *
 * 【なぜ】`base` を相対の `./` にする（D-93）。JS、CSS、見本、フォントを「開いた `index.html` のある場所」から
 * 探すので、同じ build が、独自ドメインの根（`https://relata.qsarkbir.com/`）でも、GitHub Pages の
 * 既定の場所（`https://qsarkbir.github.io/Relata/`）でも動く。公開先を切り替える途中や、独自ドメインを
 * 外して元に戻したときに、画面が真っ白にならない。`/` や `/Relata/` と書くと、片方の場所でしか動かない。
 * 相対の指定は、画面の URL が 1 つだけ（`index.html` だけ）だから成り立つ。`/about` のような下の階層の
 * URL を足すときは、見直す。
 * 開発サーバー（`npm run dev`）は `http://localhost:5173/` で開く。
 */
// 【TS】`defineConfig` は、設定オブジェクトに型を付けるだけの補助関数。
//       これを通すと、エディタが設定項目名を補完し、綴りの誤りを指摘してくれる。
export default defineConfig({
  base: './',
  // React の JSX 変換と、開発中の即時反映（Fast Refresh）を有効にする。
  plugins: [react()],
  // 【なぜ】Worker の出力を ES モジュールにする。client は `new Worker(url, { type: 'module' })` で
  // 起動する（開発サーバーでも同じ）ので、build の出力も同じ形式に揃える。既定の 'iife' は、
  // Worker が複数になったとき共通部分を共有できず、各 Worker に同じコードが複製される（設計書 §7.3、D-17）。
  worker: { format: 'es' },
});
