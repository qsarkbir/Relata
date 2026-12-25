/**
 * Relata の版（「Relata について」に出す。UI 改善 第二弾 §6.7）。
 *
 * 【なぜ】package.json を画面のコードから読み込むと、依存の一覧まで配信物に入る。版の文字列だけを
 * ここに書き、package.json と食い違わないことを version.test.ts で確かめる（版を上げたら両方を直す）。
 */
export const APP_VERSION = '0.4.5';
