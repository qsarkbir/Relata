// 実際のTS変換処理をViteで読む。別の暦変換やID規則を生成スクリプトに写さない。
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { format, resolveConfig } from 'prettier';

const server = await createServer({
  server: { middlewareMode: true, watch: null },
  appType: 'custom',
});
try {
  const { buildMaghribSample } = await server.ssrLoadModule('/src/io/samples/buildSample.ts');
  const { buildLettersSample, buildLettersTables } = await server.ssrLoadModule(
    '/src/io/samples/letters.ts',
  );
  const { serializeProject } = await server.ssrLoadModule('/src/io/project/index.ts');
  const source = JSON.parse(
    await readFile(
      new URL('../tests/fixtures/io/palladio/maghrib-20231106.json', import.meta.url),
      'utf8',
    ),
  );
  const out = (name) => new URL(`../public/samples/${name}`, import.meta.url);
  await mkdir(out('letters/'), { recursive: true });
  // 再生成時に差分を出さない固定日時。元データの作成日時を意味しない。
  const project = buildMaghribSample(source);
  await writeFile(
    out('maghrib.relata.json'),
    await format(serializeProject(project, '2026-11-21T00:00:00.000Z'), { parser: 'json' }),
  );
  process.stdout.write(
    `Maghrib: ${project.dataset.nodes.length} nodes, ${project.dataset.edges.length} edges\n`,
  );
  // 書簡網: チュートリアルで読み込む 2 表（CSV）と、1 クリックで開くプロジェクト。
  const tables = buildLettersTables();
  await writeFile(out('letters/persons.csv'), tables.persons);
  await writeFile(out('letters/letters.csv'), tables.letters);
  const letters = buildLettersSample(tables);
  // 【なぜ】リポジトリの整形の設定（行の幅など）に合わせる。合わせないと、作り直したファイルが
  // 整形の検査（prettier --check）に通らない。
  const lettersPath = out('letters.relata.json');
  await writeFile(
    lettersPath,
    await format(serializeProject(letters, '2026-12-01T00:00:00.000Z'), {
      ...(await resolveConfig(lettersPath)),
      parser: 'json',
    }),
  );
  process.stdout.write(
    `Letters: ${letters.dataset.nodes.length} nodes, ${letters.dataset.edges.length} edges\n`,
  );
} finally {
  await server.close();
}
