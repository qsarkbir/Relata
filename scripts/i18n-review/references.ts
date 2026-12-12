/**
 * 翻訳キーを使っているファイルと、文言を引用しているテスト・文書を探す（T4-14）。
 *
 * ファイルの読み込みは呼ぶ側（`scripts/i18n-review.mjs`）が行い、ここでは文字列だけを扱う。
 * Node の `fs` に依存しないので、単体テストで小さな入力を渡して確かめられる。
 */

/** 探す対象のファイル。 */
export interface SourceFile {
  /** リポジトリの根からの相対パス（`/` 区切り） */
  readonly path: string;
  readonly text: string;
}

/** キーの接頭辞と、画面の名前の対応。上から順に、最初に当てはまるものを使う。 */
// 【なぜ】キーの最初の区切り（`graph.` など）は、おおむね画面の場所に対応している。
//       利用者が CSV で「どこに出る文言か」を見分けられるように、日本語の名前を添える。
//       より細かい接頭辞（`import.graphfile.` など）を先に並べる。
const SCREENS: readonly (readonly [prefix: string, screen: string])[] = [
  ['import.graphfile.', '読み込み（GEXF・GraphML）'],
  ['import.palladio.', '読み込み（旧 Palladio）'],
  ['import.', '読み込みのウィザード'],
  ['filter.ego.', '絞り込み（エゴネットワーク）'],
  ['filter.time.', '絞り込み（時間）'],
  ['filter.', '絞り込み'],
  ['graph.layered', 'グラフ（配置: 層状）'],
  ['graph.geo', 'グラフ（配置: 地理座標）'],
  ['graph.', 'グラフ・見た目の設定'],
  ['metrics.', '指標'],
  ['timeMetrics.', '指標（時間ごと）'],
  ['map.playback', '地図（再生中の表示）'],
  ['map.', '地図'],
  ['build.', 'ネットワークの構築（射影）'],
  ['export.', '図の書き出し'],
  ['csv.', 'CSV の書き出し'],
  ['save.', '保存'],
  ['project.', 'プロジェクトファイル（開く・保存・自動保存）'],
  ['time.', '日付と暦'],
  ['calendar.', '日付と暦'],
  ['timeline.', '年表'],
  ['band.', '時間の帯'],
  ['table.', 'データ表示（表）'],
  ['data.', 'データ表示（表）'],
  ['missing.', 'データ表示（欠損）'],
  ['legend.', '凡例'],
  ['about.', '説明（Relata について）'],
  ['sample.', '見本のデータ'],
  ['panel.', '左パネル'],
  ['display.', '左パネル（表示）'],
  ['detail.', '左パネル（詳細）'],
  ['evidence.', '左パネル（詳細・根拠）'],
  ['ego.', '左パネル（詳細・エゴネットワーク）'],
  ['conditions.', '適用中の条件'],
  ['summary.', '左下の要約'],
  ['counts.', '左下の要約'],
  ['keys.', 'キーボード操作'],
  ['workspace.', '下の段'],
  ['menu.', 'メニュー'],
  ['main.', '右上の切り替え'],
  ['search.', '検索'],
  ['zoom.', 'ズーム'],
  ['tasks.', '知らせ（処理の開始・終了）'],
  ['info.', 'ⓘ の説明'],
  ['layout.', 'グラフ（配置）'],
  ['locale.', '表示言語'],
  ['app.', 'アプリ全体'],
];

/**
 * キーから、文言が出る画面の名前を推し量る。
 *
 * @param key - 翻訳キー
 * @returns 画面の名前。当てはまる接頭辞が無ければ「その他」
 */
export function screenOf(key: string): string {
  return SCREENS.find(([prefix]) => key.startsWith(prefix))?.[1] ?? 'その他';
}

/**
 * キーごとに、それを使っているファイルを探す。
 *
 * 1. 文字列リテラル（`'graph.degree'` など）として書かれたキーを探す。
 * 2. `` t(`graph.${metric}`) `` のように組み立てるキーは、接頭辞（`graph.`）を拾い、その接頭辞で始まり
 *    続きに `.` を含まないキーのうち、1. で見つからなかったものに「（組み立て）」として付ける。
 * 時間 O(ファイルの全文字数 + キーの数 × 組み立ての接頭辞の数)。
 *
 * @param keys - 辞書のすべてのキー
 * @param files - 探す対象（辞書そのものは除いて渡す）
 * @returns キー → 使っているファイルの一覧（パスの昇順。組み立ては末尾に「（組み立て）」）
 */
export function findKeyUsages(
  keys: readonly string[],
  files: readonly SourceFile[],
): ReadonlyMap<string, readonly string[]> {
  const keySet = new Set(keys);
  const literal = new Map<string, Set<string>>();
  const dynamic: { readonly prefix: string; readonly path: string }[] = [];
  for (const file of files) {
    // 1. 引用符（' " `）で囲まれた、キーの形の文字列。
    for (const m of file.text.matchAll(/(['"`])([A-Za-z0-9_.-]+)\1/gu)) {
      const key = m[2];
      if (key === undefined || !keySet.has(key)) continue;
      const set = literal.get(key) ?? new Set<string>();
      set.add(file.path);
      literal.set(key, set);
    }
    // 2. テンプレートリテラルの先頭（`prefix.${`）と、文字列の連結（'prefix.' +）。
    for (const m of file.text.matchAll(/`([A-Za-z0-9_.-]+\.)\$\{|'([A-Za-z0-9_.-]+\.)'\s*\+/gu)) {
      const prefix = m[1] ?? m[2];
      if (prefix !== undefined) dynamic.push({ prefix, path: file.path });
    }
  }
  const result = new Map<string, readonly string[]>();
  for (const key of keys) {
    const found = [...(literal.get(key) ?? [])].sort();
    if (found.length === 0) {
      // 【なぜ】文字列として一度も現れないキーだけに、組み立ての候補を付ける。`graph.` のような広い接頭辞は
      //       多くのキーに当てはまるので、確かな使い場所があるキーには付けない（一覧が見にくくなるため）。
      const guessed = new Set<string>();
      for (const d of dynamic) {
        const rest = key.slice(d.prefix.length);
        if (key.startsWith(d.prefix) && rest.length > 0 && !rest.includes('.')) guessed.add(d.path);
      }
      result.set(
        key,
        [...guessed].sort().map((p) => `${p}（組み立て）`),
      );
    } else result.set(key, found);
  }
  return result;
}

/** 文言を引用している箇所。 */
export interface Quotation {
  readonly path: string;
  /** 1 から数える行番号 */
  readonly line: number;
  /** その行（前後の空白を除き、長ければ切る） */
  readonly excerpt: string;
  /** 見つけた文字列（文言の一部） */
  readonly fragment: string;
}

/** 双方向の制御文字（`markers.ts` の印と同じ範囲）。探すときは無視する。 */
const BIDI_CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/**
 * 文言を、差し込み（`{count}` など）と改行で区切った、探すための断片にする。
 *
 * @param text - 文言
 * @returns 前後の空白を除いた、空でない断片（双方向の制御文字は除く）
 * @example
 * fragmentsOf('{shown} / {total} ノード'); // ['/', 'ノード']
 */
export function fragmentsOf(text: string): readonly string[] {
  return text
    .replace(BIDI_CONTROLS, '')
    .split(/\{\w+\}|\n/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** ASCII の英数字か `_`（識別子の一部になる文字）。 */
const WORD_CHAR = /[A-Za-z0-9_]/u;

/**
 * 行に断片が「語として」含まれるかを調べる。
 *
 * 断片の端が英数字なら、その外側が英数字でないときだけ当たりとする。
 * 【なぜ】英語の `Degree` が `weightedDegree` のような識別子の一部に当たると、一覧が使えないほど長くなる。
 *       日本語のように語の区切りが無い文字では、端の文字が英数字でないので、ただの部分一致になる。
 *
 * @param line - 探す行
 * @param fragment - 断片
 * @returns 含まれれば true
 */
function containsWord(line: string, fragment: string): boolean {
  const startsWord = WORD_CHAR.test(fragment[0] ?? '');
  const endsWord = WORD_CHAR.test(fragment.at(-1) ?? '');
  for (let i = line.indexOf(fragment); i >= 0; i = line.indexOf(fragment, i + 1)) {
    const before = line[i - 1] ?? '';
    const after = line[i + fragment.length] ?? '';
    if ((!startsWord || !WORD_CHAR.test(before)) && (!endsWord || !WORD_CHAR.test(after))) {
      return true;
    }
  }
  return false;
}

/**
 * 差し込みのある文言から、差し込みに値が入った形に当たる正規表現を作る。
 *
 * @param text - 文言（双方向の制御文字は除いたもの）
 * @returns 差し込みを「1 文字以上の何か」にした正規表現
 * @example
 * filledPattern('{shown} / {total} nodes').test('14 / 15 nodes'); // true
 */
function filledPattern(text: string): RegExp {
  const body = text
    .split(/\{\w+\}/u)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('.+?');
  const head = WORD_CHAR.test(text[0] ?? '') ? '(?<![A-Za-z0-9_])' : '';
  const tail = WORD_CHAR.test(text.at(-1) ?? '') ? '(?![A-Za-z0-9_])' : '';
  return new RegExp(head + body + tail, 'u');
}

/**
 * 文字数（コードポイントの数）を数える。
 *
 * @param text - 文字列
 * @returns コードポイントの数
 */
// 【なぜ】`length` は UTF-16 の単位で数えるので、補助面の文字（一部の漢字など）を 2 と数える。
//       ここでは「短い文言を探さない」目安に使うだけなので、書記素（Intl.Segmenter）までは要らない。
function codePoints(text: string): number {
  // 【なぜ】文字列の反復子はコードポイントごとに進む。Array.from で配列にして数を取る。
  return Array.from(text).length;
}

/** 長い断片とみなす文字数。これより短い断片は、差し込みの間の断片だけでは探さない。 */
const LONG_FRAGMENT = 6;

/**
 * 変える前の文言を引用しているテストと文書の箇所を探す。
 *
 * 1. 差し込みの無い文言: テスト（`.ts`）では、引用符か正規表現の区切り（' " ` /）でちょうど囲まれた形と、
 *    4 文字以上なら語としての部分一致を拾う。文書（`.md`）では、4 文字以上の部分一致と、「」で囲まれた形を拾う。
 * 2. 差し込みのある文言: 差し込みに値が入った形（`14 / 15 nodes` など）と、差し込みの間の 6 文字以上の断片を拾う。
 * 【なぜ】「グラフ」「円」のような短い文言は、文書の地の文やコードにいくらでも出るので、そのままでは探さない。
 *       E2E は `getByRole('button', { name: '円' })` のように短い文言をそのまま引用するので、
 *       囲まれた形なら短くても拾う。差し込みの間の「/」「nodes」のような短い断片は、それだけでは探さない。
 * 見落としも取り違えもありうる「候補」であり、最後は E2E を動かして確かめる。
 * 時間 O(断片の数 × ファイルの全文字数)。
 *
 * @param oldText - 変える前の文言
 * @param files - 探す対象（テストと文書）
 * @returns 見つかった箇所（ファイル、行の順）
 */
export function findQuotations(
  oldText: string,
  files: readonly SourceFile[],
): readonly Quotation[] {
  const whole = oldText.replace(BIDI_CONTROLS, '').trim();
  const fragments = fragmentsOf(oldText);
  const placeholders = /\{\w+\}/u.test(whole);
  const pattern = placeholders ? filledPattern(whole) : null;
  const result: Quotation[] = [];
  for (const file of files) {
    const isDoc = file.path.endsWith('.md');
    const lines = file.text.split(/\r?\n/u);
    lines.forEach((raw, i) => {
      const line = raw.replace(BIDI_CONTROLS, '');
      let fragment: string | undefined;
      if (pattern === null) {
        const long = codePoints(whole) >= 4 && containsWord(line, whole);
        const enclosed = isDoc
          ? line.includes(`「${whole}」`)
          : ["'", '"', '`', '/'].some((q) => line.includes(q + whole + q));
        if (long || enclosed) fragment = whole;
      } else if (pattern.test(line)) fragment = whole;
      else
        fragment = fragments.find((f) => codePoints(f) >= LONG_FRAGMENT && containsWord(line, f));
      if (fragment === undefined) return;
      const trimmed = raw.trim();
      result.push({
        path: file.path,
        line: i + 1,
        excerpt: trimmed.length > 160 ? trimmed.slice(0, 157) + '…' : trimmed,
        fragment,
      });
    });
  }
  return result;
}
