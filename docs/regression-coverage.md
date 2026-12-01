# 旧 Palladio の問題と回帰テストの対応

更新: 2026-11-21。T1-23 の対象は MVP のデータ・フィルタ・集計・指標・保存の処理。
[精査メモ](filter-audit.md)は旧版のソースの精査であり、この表は Relata 側で同じ種類の問題が再発しないことを確認する。

`src/app/filter-regressions.test.ts` は、単体の関数だけでなく、操作の順序をまたいでストア→フィルタ→グラフ→指標、保存→再読込を通す。期待値は見本の人数・辺・金額から手で求めたもの。実装を写した計算を期待値には使わない。

| 精査項目 | 確認すること | 主なテスト | 状態 |
|---|---|---|---|
| #1、#5 集計列切替・差分の残留 | 10+20 の額を 2+7 の別列へ切替、片方を除外、全除外、解除。重みが混ざらず、辺が消え、元の額に戻る | `src/app/filter-regressions.test.ts`「FR-GR-01 / audit #1, #5」、`src/core/graph/build.test.ts` | MVP 確認済み |
| #2、#3 一覧と適用結果のずれ | 空白・括弧・カンマを含む属性名、保存由来の ID で、集計・ファセット再作成後も状態を保つ。個別解除、Undo、一括解除に追随する | 統合回帰「FR-FL-08 / audit #2, #3」、`tests/e2e/filter-panel.spec.ts` の一覧・解除・Undo/Redo | MVP 確認済み |
| #4 例外・待ち行列による恒久停止 | 古い計算の中止後に異なる絞り込みを計算。遅い結果・古い Worker の失敗が新しい結果に混ざらず、現在の Worker の失敗後にも再実行できる | 統合回帰「FR-MT-03 / audit #4」、`src/workers/metrics.client.test.ts` | Worker の窓口を確認済み。画面の指標要求の切替は T1-20 で接続・検証 |
| #6 ノードとエッジのフィルタ | ノードだけの条件、エッジだけの条件、両端・片端、孤立ノードを別々に切り替える | 統合回帰「FR-FL-01 / audit #6」、`src/core/filter/apply.test.ts`、フィルタパネル E2E | MVP 確認済み |
| #7 同名ノードの合流 | 同名異人と同名の人物・地名を ID で別々に保持 | 統合回帰「FR-DM-01 / FR-DM-08 / audit #7, #9」、`src/core/model/ids.test.ts` | MVP 確認済み |
| #8 指標が向きを無視 | 集約した有向グラフを snapshot 経由で指標へ渡し、a の入0/出1、c の入1/出0、相互性0を確認 | 統合回帰「FR-DM-03 / FR-MT-01 / audit #8」、`src/core/metrics/compute.test.ts` と NetworkX 正解値 | MVP 確認済み |
| #9 端点のカンマ区切りによる衝突 | `a,b`→`c` と `a`→`b,c` を別々の辺とし、金額1と2を保持 | 統合回帰「FR-DM-01 / FR-DM-08 / audit #7, #9」、`src/core/graph/build.test.ts` | MVP 確認済み |
| #10 欠損の文字列化・黙った除外 | lost と unrecorded と実データの文字列 `undefined` を保存後のファセットでも区別。期間の重なり、欠損除外数、含む指定を確認 | 統合回帰の「FR-DM-04 / FR-FL-06 / audit #10」と「FR-FL-06 / audit #10」、`src/core/filter/facets.test.ts` | MVP のデータ処理を確認済み。時間の画面操作はフェーズ2 |
| #11 地図からの絞り込み | 地図の範囲をフィルタへ変換し、他のビューと連動する | `src/app/filter-regressions.test.ts`、`src/map/viewport.test.ts`、`tests/e2e/map-range.spec.ts`、`tests/e2e/uc3.spec.ts` | T3-06 で矩形の確定・中断、他の条件との組み合わせ、表・グラフとの連動、履歴、日付変更線、欠損と射影、保存・再読込を確認。T3-07 で UC-3 の一連の操作（書簡の表の読み込みから、範囲で絞り込み、表・グラフの連動、書き出し、保存・再読込まで）を確認 |

## 関連 issue の扱い

| 旧版の issue | Relata の確認・対応 | 残る範囲 |
|---|---|---|
| palladio #166 リセット・適用中一覧 | #2、#3 の統合回帰と一覧・一括解除の既存 E2E | なし（MVP のフィルタパネル） |
| palladio #192 ボタンが効かない | `tests/e2e/filter-panel.spec.ts` で選択・解除・キーボード操作を確認 | 後続のビューに操作を追加するときはそのビューの E2E も必要 |
| app #3、#9 集計値が合わない | #1、#5 の額の再集計、`apply.test.ts` の全体・表示件数、`facets.test.ts` の条件内/全体の件数 | なし（MVP の集計処理） |
| palladio #104 画面の往復で状態が消える | 統合回帰「FR-PJ-01 / FR-FL-08 / #104」で保存・再読込後もフィルタ、該当 ID、部品側の選択を保持。`tests/e2e/project.spec.ts` でブラウザ再読込後の復元を確認 | 複数ビューの実際の往復は T1-19・T2-07 の画面接続時に確認 |
| palladio #81 時間のグルーピング | 期間の重なりと欠損の扱いは #10 で確認 | 時間 UI のグルーピングは **T2-05**。今回の範囲検索のテストで解消済みとは扱わない |
| palladio #167 地点の有無がファセットを混乱させる | 座標の有無は `GeoValue`（point / missing）として通常の文字列属性とは別に保持する | 地点の有無と地図の連動・範囲選択の回帰は **T3-03・T3-06** |

## 実行

- `npm exec -- vitest run src/app/filter-regressions.test.ts` — 操作をまたぐ統合回帰。
- `npm test` — 上の単体・Worker・状態・プロジェクトのテストを含む全件。
- `npm run build`、`npm run test:e2e` — ビルドしたアプリの既存 E2E。画面の未実装部分を成功扱いにする skip やダミーのテストは追加しない。

フェーズ2・3の対象を実装したときは、この表の「残る範囲」を実際のテストのパスと確認内容に更新する。
