# プロジェクト規約（全エージェント共通）

**Relata**: 歴史ネットワーク可視化ツール。Palladio（Stanford, BSD-3-Clause）の機能を引き継ぎつつ、TypeScript で作り直す静的ブラウザアプリ。

## 文書
| 文書 | 内容 |
|---|---|
| [docs/requirements.md](docs/requirements.md) | 要件定義書（仕様書を兼ねる）。何をするか。要件 ID（`FR-…`、`NFR-…`）を定める |
| [docs/design.md](docs/design.md) | 設計書（開発計画書を兼ねる）。どう作り、どう進めるか |
| [docs/design-system.md](docs/design-system.md) | デザイン仕様書。色、文字、余白、部品の規則。画面を変えるときに読む |
| [docs/progress.md](docs/progress.md) | 進行表。今どの段階にいて、次に何をするか |
| [docs/filter-audit.md](docs/filter-audit.md) | 旧 Palladio のフィルタ精査 |

- **設計と違うことをするときは、先に設計書を更新するか、統括役に報告する。**
- タスクを受けたら、指定された要件 ID の内容を要件定義書で確かめる。
- 完了報告には、対応した要件 ID を書く。
- 役割と担当範囲は、設計書 §16 と `.claude/agents/` に書いてある。
- **統括役**（メインのセッション）は、タスクの開始時と完了時に進行表を更新する（進行表末尾の「更新の規則」に従う）。利用者に「次は何をすればよい？」と聞かれたら、進行表の「現在地」を見て答える。

## ディレクトリ
- `upstream/`: 旧 Palladio のソース（参照専用）。**変更しない。ビルドにも含めない。**
- `src/core/`: 純粋な TypeScript。**DOM、React、ブラウザ API を import しない。**
- `src/render/`: React に依存しない。
- `config/`: 用途別の TypeScript の設定（`tsconfig.*.json`）と、通常の E2E 以外の Playwright の設定（複数ブラウザ、性能測定）。**新しい用途別の設定はここに置く。** ルートには、ツールやエディタが自動で探す設定（`tsconfig.json`、`eslint.config.js`、`vite.config.ts`、`vitest.config.ts`、`playwright.config.ts`、`package.json`、ドットファイル）だけを残す。`config/` の中の相対パスは `config/` から数える（`../src` など）。
- 詳細は `docs/design.md` §4.2。

## コマンド
- `npm run dev`: 開発サーバー
- `npm run build`: 静的ファイルを `dist/` に出力
- `npm test`: 単体テスト（Vitest）
- `npm run test:e2e`: E2E テスト（Playwright）
- `npm run test:browsers`: Chrome、Edge、Firefox、WebKit での E2E（手元の確認用。CI では動かさない）
- `npm run test:performance`: 性能測定（手元の確認用。CI では動かさない。結果は `performance-results/`）
- `npm run typecheck`: 型検査
- `npm run lint`: ESLint
- `npm run format:check`: 整形の検査（Prettier）

作業を終える前に、`typecheck`、`lint`、`test` がすべて通ることを確かめる。ただし、他のエージェントと同じフォルダで作業しているときは、`npm test` と `npm run lint` を実行せず、設計書 §16.4 の「範囲を絞った確認」に替える（`npm test` は `src/` に一時ファイルを書くため）。全体の確認は統括役が最後に行う。

## TypeScript
- `strict` と `noUncheckedIndexedAccess` を有効にする。
- `any` は使わない。外から来るデータは `unknown` で受け、型ガードで絞り込む。
- 型アサーション（`as`）と非 null アサーション（`!`）は、理由をコメントに書ける場合だけ使う。
- 判別共用体の分岐は、`assertNever` で網羅性を検査する。
- 識別子（変数名、関数名、型名）は英語にする。

## コメント（学習のため、詳しく書く）
コメントは日本語で書く。読み手は **TypeScript を学んでいる研究者**。「何をしているか」だけでなく「なぜそうするか」を書く。

1. **TSDoc**: export する関数・型・クラスには、必ず次を書く。
   - 1 行の要約
   - 必要なら詳しい説明
   - `@param`、`@returns`
   - 使い方が自明でなければ `@example`
2. **`// 【TS】`**: TypeScript の機能を説明するコメント。ジェネリクス、判別共用体、型ガード、`satisfies`、`readonly`、ユーティリティ型（`Partial`、`Record` など）、`as const` などが対象。そのファイルで初めて出てきた箇所に付ける。同じファイルで同じ説明を繰り返さない。
3. **`// 【なぜ】`**: 設計上の理由や、他の案を採らなかった理由。
4. **算法**: 手順ごとにコメントを付け、出典（著者、年、題名）と計算量を書く。
5. 歴史研究の用語や事情（幅のある年代、ヒジュラ暦、アラビア文字の表記の揺れ、同名異人など）がコードに関わる箇所では、その事情を一言書く。主な利用者は西アジア史の研究者。
6. テストの名前には、確かめている要件 ID を入れる（例: `FR-FL-08: 解除すると一覧からも消える`）。

例:

```ts
/**
 * 属性値が欠損しているかを判定する。
 *
 * @param v - 判定する属性値
 * @returns 欠損なら true
 */
// 【TS】`v is ...` は「型ガード」。この関数が true を返した分岐では、
//       TypeScript が v を欠損の型として扱ってくれる。
export function isMissing(v: AttrValue): v is Extract<AttrValue, { kind: 'missing' }> {
  // 【なぜ】undefined ではなく kind で判定する。欠損に「理由」を持たせるため（design.md §5）。
  return v.kind === 'missing';
}
```

## データの扱い
- ノードは ID で識別する。ラベル（名前）で照合しない。
- 欠損は `AttrValue` の `missing` で表す。`undefined`、`null`、`""`、`"undefined"` で表さない。
- 日付は内部でユリウス通日（JDN）の整数として持つ。JavaScript の `Date` は使わない。暦の換算は `src/core/time/` の関数だけで行う（設計書 §5.1）。
- 文字列の照合（検索、ファセット、月名の解析）は、`src/core/text/` の照合キーを通して行う。元の表記は書き換えない（設計書 §5.2）。
- アラビア文字など右から左へ書く文字が、ラベル、表、書き出しで正しく表示されることを前提に作る（NFR-09）。
- フィルタの状態は FilterState の 1 か所だけで持つ。表示用に別の状態を作らない。
- 集計は、絞り込み後の集合から計算し直す。差分で更新しない。
- 利用者のデータをブラウザの外に送らない（外部への通信は地図タイルだけ）。

## git
- コミットは、統括役または利用者が指示したときだけ行う。
- 並行作業は git worktree で分ける。他のエージェントの担当範囲は変更しない。
- リポジトリは公開している（2026-12-03 から）。利用者が公開を承認していない資料（史料の画像、未公開のデータなど）や、手元の環境の情報をコミットしない。
