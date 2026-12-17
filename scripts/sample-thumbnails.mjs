// サンプルの選択画面（UI 改善 第二弾 §6.2）に出す、小さなネットワーク図（SVG）を作る。
// 使い方: node scripts/sample-thumbnails.mjs
//
// 【なぜ】サンプルを開いたときの図の雰囲気を、開く前に示す。実際のデータ（public/samples/*.relata.json）
// から作り、手で描いた絵にしない。配置は ForceAtlas2（Jacomy ほか 2014, "ForceAtlas2, a Continuous Graph
// Layout Algorithm for Handy Network Visualization"。1 回の反復は O(n²)、ここでは Barnes–Hut で O(n log n)）。
// 乱数を使わず、最初の位置を円周に並べるので、何度作っても同じ図になる。
import { readFile, writeFile } from 'node:fs/promises';
import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';

const W = 96;
const H = 72;
const PAD = 6;
// ノードの型ごとの色（画面の配色の最初の 2 色に近い、落ち着いた色）。3 つ目以降は灰色。
const COLORS = ['#0b57d0', '#b26b00', '#6b737c'];

for (const id of ['maghrib', 'letters']) {
  const url = new URL(`../public/samples/${id}.relata.json`, import.meta.url);
  const { dataset } = JSON.parse(await readFile(url, 'utf8'));
  const graph = new Graph({ type: 'undirected', multi: false });
  const n = dataset.nodes.length;
  const types = [...new Set(dataset.nodes.map((node) => node.type))];
  dataset.nodes.forEach((node, i) => {
    // 円周に並べる（決まった初期位置）。
    const a = (2 * Math.PI * i) / n;
    graph.addNode(node.id, { x: Math.cos(a) * 100, y: Math.sin(a) * 100, type: node.type });
  });
  for (const edge of dataset.edges) {
    if (edge.source === edge.target) continue;
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
    if (!graph.hasEdge(edge.source, edge.target)) graph.addEdge(edge.source, edge.target);
  }
  forceAtlas2.assign(graph, {
    iterations: 800,
    settings: {
      ...forceAtlas2.inferSettings(graph),
      barnesHutOptimize: true,
      gravity: 1,
      scalingRatio: 4,
      linLogMode: true,
    },
  });
  // 外れた点で全体が縮まないよう、座標の 2%〜98% の範囲を枠に合わせる。
  const xs = graph.mapNodes((_, a) => a.x).sort((p, q) => p - q);
  const ys = graph.mapNodes((_, a) => a.y).sort((p, q) => p - q);
  const q = (arr, f) =>
    arr[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * f)))];
  const [x0, x1, y0, y1] = [q(xs, 0.02), q(xs, 0.98), q(ys, 0.02), q(ys, 0.98)];
  const s = Math.min((W - 2 * PAD) / (x1 - x0 || 1), (H - 2 * PAD) / (y1 - y0 || 1));
  const ox = (W - (x1 - x0) * s) / 2;
  const oy = (H - (y1 - y0) * s) / 2;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const px = (a) => clamp(ox + (a.x - x0) * s, 2, W - 2).toFixed(1);
  const py = (a) => clamp(oy + (a.y - y0) * s, 2, H - 2).toFixed(1);
  const lines = graph.mapEdges(
    (_, __, src, tgt, sa, ta) => `M${px(sa)} ${py(sa)}L${px(ta)} ${py(ta)}`,
  );
  const dots = graph.mapNodes((_, a) => {
    const c = COLORS[Math.min(types.indexOf(a.type), COLORS.length - 1)];
    return `<circle cx="${px(a)}" cy="${py(a)}" r="1.6" fill="${c}"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#f4f5f2"/><path d="${lines.join('')}" stroke="#8c959f" stroke-opacity="0.5" stroke-width="0.6" fill="none"/>${dots.join('')}</svg>\n`;
  await writeFile(new URL(`../public/samples/${id}.thumb.svg`, import.meta.url), svg);
  console.log(id, n, dataset.edges.length);
}
