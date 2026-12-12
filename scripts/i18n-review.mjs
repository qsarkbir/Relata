// 文言の一括見直し（T4-14、FR-UI-01、NFR-09）のコマンド。
//
//   npm run i18n:export [-- 出力.csv]           辞書を CSV に書き出す（既定 i18n-review.csv）
//   npm run i18n:import -- 直した.csv            検査だけを行い、報告を書く（辞書は変えない）
//   npm run i18n:import -- 直した.csv --apply    検査に通れば、辞書（ja.ts、en.ts）を書き換える
//
// 報告（既定 i18n-review-report.md）には、変更の一覧、問題、変える前の文言を引用している
// E2E テスト・単体テスト・文書の箇所を書く。取り込みの後に、それらを手で直す。
//
// 【なぜ】処理の本体は scripts/i18n-review/*.ts（型検査と単体テストの対象）に置き、このファイルは
// ファイルの読み書きだけを行う。TS を Node で読むために、generate-sample.mjs と同じく Vite の
// ssrLoadModule を使う（別の CSV の規則を写さず、src/io の関数をそのまま使える）。
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const root = resolve(import.meta.dirname, '..');
const DICTIONARY_FILES = {
  ja: 'src/i18n/messages/ja.ts',
  en: 'src/i18n/messages/en.ts',
};

const [command, ...rest] = process.argv.slice(2);
const apply = rest.includes('--apply');
const positional = rest.filter((a) => !a.startsWith('--'));
const reportArg = rest.find((a) => a.startsWith('--report='));
const reportPath = resolve(reportArg?.slice('--report='.length) ?? 'i18n-review-report.md');

/** 根の下のファイルを、拡張子と除外の条件で集める。パスは根からの相対で / 区切り。 */
async function collect(dir, accept) {
  const entries = await readdir(resolve(root, dir), { recursive: true, withFileTypes: true });
  const files = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const path = relative(root, resolve(e.parentPath, e.name)).split('\\').join('/');
    if (accept(path)) files.push({ path, text: await readFile(resolve(root, path), 'utf8') });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** Markdown の表のセルに入れられるようにする。 */
const cell = (s) => s.replaceAll('|', '\\|').replaceAll(/\r?\n/g, '↵');

const server = await createServer({
  root,
  server: { middlewareMode: true, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
let exitCode = 0;
try {
  const { ja } = await server.ssrLoadModule('/src/i18n/messages/ja.ts');
  const { en } = await server.ssrLoadModule('/src/i18n/messages/en.ts');
  const review = await server.ssrLoadModule('/scripts/i18n-review/review.ts');
  const refs = await server.ssrLoadModule('/scripts/i18n-review/references.ts');
  const source = await server.ssrLoadModule('/scripts/i18n-review/source.ts');

  if (command === 'export') {
    const out = resolve(positional[0] ?? 'i18n-review.csv');
    // 辞書とテストを除いた src/ のコードから、キーの使い場所を探す。
    const code = await collect(
      'src',
      (p) =>
        /\.(ts|tsx)$/.test(p) && !p.startsWith('src/i18n/messages/') && !/\.test\.tsx?$/.test(p),
    );
    const usages = refs.findKeyUsages(
      Object.keys(ja),
      code.map((f) => ({ ...f, path: f.path.replace(/^src\//, '') })),
    );
    await writeFile(out, review.buildReviewCsv(ja, en, usages));
    console.log(
      `${Object.keys(ja).length} 件のキーを ${relative(process.cwd(), out)} に書き出しました。`,
    );
  } else if (command === 'import') {
    const input = positional[0];
    if (input === undefined) throw new Error('取り込む CSV を指定してください。');
    const bytes = await readFile(resolve(input));
    let text;
    try {
      // 【なぜ】UTF-8 として厳密に復号する。Excel の「CSV（コンマ区切り）」は Shift_JIS で保存するので、
      // 黙って文字化けした文言を取り込まないよう、止めて保存し直してもらう。
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error(
        'CSV を UTF-8 として読めません。Excel なら「CSV UTF-8（コンマ区切り）」で保存し直してください。',
      );
    }
    const result = review.checkReviewCsv(text, ja, en);
    const errors = result.issues.filter((i) => i.level === 'error');

    // 変える前の文言を引用しているテストと文書を探す。
    const quoting = [
      ...(await collect('tests', (p) => /\.(ts|tsx)$/.test(p))),
      ...(await collect('src', (p) => /\.test\.tsx?$/.test(p))),
      ...(await collect('docs', (p) => p.endsWith('.md'))),
      // 【なぜ】根は node_modules を含むので、再帰せずに直下の README だけを読む。
      ...(await Promise.all(
        (await readdir(root))
          .filter((name) => /^README.*\.md$/.test(name))
          .map(async (path) => ({ path, text: await readFile(resolve(root, path), 'utf8') })),
      )),
    ];
    const lines = [
      '# 文言の見直しの取り込み報告（T4-14）',
      '',
      `- CSV: ${relative(root, resolve(input))}`,
      `- 変更: ${result.changes.length} 件（日本語 ${result.changes.filter((c) => c.locale === 'ja').length}、英語 ${result.changes.filter((c) => c.locale === 'en').length}）`,
      `- 問題: ${errors.length} 件、確かめてほしいこと: ${result.issues.length - errors.length} 件`,
      `- CSV に無かったキー: ${result.missingKeys} 件（変えないものとして扱いました）`,
      `- 辞書: ${apply && errors.length === 0 ? '書き換えました' : '変えていません'}`,
      '',
    ];
    if (result.issues.length > 0) {
      lines.push(
        '## 問題と確かめてほしいこと',
        '',
        '| 種類 | 行 | キー | 内容 |',
        '|---|---|---|---|',
      );
      for (const i of result.issues) {
        lines.push(
          `| ${i.level === 'error' ? '問題' : '確認'} | ${i.row ?? ''} | ${cell(i.key ?? '')} | ${cell(i.message)} |`,
        );
      }
      lines.push('');
    }
    if (result.changes.length > 0) {
      lines.push('## 変更', '', '| キー | 言語 | 前 | 後 | メモ |', '|---|---|---|---|---|');
      for (const c of result.changes) {
        lines.push(
          `| ${cell(c.key)} | ${c.locale} | ${cell(c.before)} | ${cell(c.after)} | ${cell(c.memo)} |`,
        );
      }
      lines.push('');
      lines.push('## 変える前の文言を引用している箇所', '');
      lines.push(
        '取り込みの後に、E2E テスト・単体テスト・文書を直す（過去の記録の文書は直さなくてよい）。',
        '',
      );
      for (const c of result.changes) {
        const found = refs.findQuotations(c.before, quoting);
        if (found.length === 0) continue;
        lines.push(`### ${c.key}（${c.locale}）`, '');
        for (const q of found)
          lines.push(
            `- ${q.path}:${q.line} 「${q.fragment}」: \`${q.excerpt.replaceAll('`', "'")}\``,
          );
        lines.push('');
      }
    }
    if (result.memos.length > 0) {
      lines.push('## 文言を変えずにメモだけがある行', '', '| キー | メモ |', '|---|---|');
      for (const m of result.memos) lines.push(`| ${cell(m.key)} | ${cell(m.memo)} |`);
      lines.push('');
    }
    await writeFile(reportPath, lines.join('\n'));
    console.log(lines.slice(2, 8).join('\n'));
    console.log(`報告: ${relative(process.cwd(), reportPath)}`);

    if (errors.length > 0) {
      exitCode = 1;
      console.error('問題があるので、辞書は書き換えません。');
    } else if (apply) {
      for (const locale of ['ja', 'en']) {
        const changes = new Map(
          result.changes
            .filter((c) => c.locale === locale)
            .map((c) => [c.key, { expected: c.before, next: c.after }]),
        );
        if (changes.size === 0) continue;
        const file = resolve(root, DICTIONARY_FILES[locale]);
        const rewritten = source.rewriteDictionary(await readFile(file, 'utf8'), changes);
        // 【なぜ】長くなった文言の折り返しなどを、リポジトリの整形の規則（Prettier）に合わせる。
        const formatted = await format(rewritten.source, {
          ...(await resolveConfig(file)),
          filepath: file,
        });
        await writeFile(file, formatted);
        console.log(
          `${DICTIONARY_FILES[locale]}: ${rewritten.changed.length} 件を書き換えました。`,
        );
      }
    }
  } else {
    console.error(
      '使い方: node scripts/i18n-review.mjs export [出力.csv] | import 直した.csv [--apply]',
    );
    exitCode = 2;
  }
} finally {
  await server.close();
}
process.exitCode = exitCode;
