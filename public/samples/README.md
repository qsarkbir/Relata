# Maghrib sample

Title: Scholars and Sufis of the Maghrib in the Fifteenth and Sixteenth Centuries

This dataset records the social network of scholars and Sufis in the Maghrib during the fifteenth and sixteenth centuries. It is derived from _Dawḥat al-nāshir li-maḥāsin man kāna bi-l-Maghrib min mashāyikh al-qarn al-ʿāshir_ by Ibn ʿAskar al-Shafshāwanī (d. 986/1578), and was originally prepared for Palladio to visualize the network on a map.

利用者が公開を承認した `tests/fixtures/io/palladio/maghrib-20231106.json`（D-28）を、`npm run sample:generate` で再生成できるRelataプロジェクトへ変換したものです。

- 人物219、関係204をすべて保持。人物は元のIdで識別し、元表で一意なラベルから関係の参照を解決しています。From→Toの向きを保持し、師弟などの意味を補っていません。
- 元の型番号1〜4は意味を推測せずType 1〜4と表示します。
- YearはD-28に従いヒジュラ暦の年として幅のある日付に変換し、原文を保ちます。年40も含め、データを年代の推測で修正していません。生年・没年の区別は付けていません。
- 地名と座標を保持。空欄は記載なし（unrecorded）です。公開用の見本に架空の人物や関係を追加していません。
- 題名と説明は利用者が承認した英語です。JSON内のsourceでは書名のMarkdown強調記号を除いた平文を保存します。画面の日本語表示では和訳も添えます。
- savedAtの固定値は再生成の再現性のためで、史料や元データの作成日時ではありません。

元のPalladioプロジェクトを直接ブラウザへ読み込む機能はフェーズ4のFR-IN-11で、今回の見本変換はその一般化された実装ではありません。

---

# Fictional correspondence network (tutorial)

Title: A Fictional Correspondence Network: Merchants and Scholars from the Maghrib to the Indian Ocean, c. 885–936 AH (1480–1530 CE)

**This dataset is fictional.** The people and letters are invented for the tutorial ([docs/tutorial-letters.md](../../docs/tutorial-letters.md), UC-3). Only the cities, their approximate coordinates and the historical background are real. Do not cite it as evidence.

チュートリアル用の**架空の**書簡網です（2026-12-01 に利用者が作成を依頼）。`src/io/samples/letters.ts` の人物の一覧と、種を固定した乱数から `npm run sample:generate` で作り直せます（同じ結果になります）。

- `letters/persons.csv`: 人物 38 人（18 都市）。列は id、name（アラビア文字）、transliteration、city、lat、lon、occupation。p38 は居住地の記録が無く、地図に載りません。
- `letters/letters.csv`: 書簡 320 通（差出人 → 受取人）。列は id、sender、recipient、date（ヒジュラ暦の原文）、subject、language。日付は日まで・月まで・年だけ・「c.」・年の範囲・欠落（`□`）・空欄を混ぜています。
- `letters.relata.json`: 上の 2 表を読み込みのウィザードと同じ変換で読んだプロジェクト（`□` は「失われた」、日付の列はヒジュラ暦）。空の画面のカードから 1 クリックで開けます。
- 時代の背景（923/1517 年のオスマン朝のエジプト征服、ポルトガルのインド洋進出、920/1514 年のチャルディランの戦い）に合わせて、書簡を交わす組の期間を区切っています。人物の名前は創作で、同じ時代・都市・職業の著名人と名前の組み合わせが重ならないよう選びました。ありふれた名前なので、同名の人物が史料にいても別人です。
- 同じ都市の人物は同じ座標を持つので、地図では重なります（都市ごとにまとめる表示は要件候補 FR-EX-09）。
