# GEXF・GraphML の試験データ（合成）

FR-IN-10（GEXF と GraphML の読み込み）の E2E で使う。どちらも試験のために作った合成のデータで、実在の史料ではない（人名と地名は例として使っているだけで、年代や関係は史実と照合していない）。

- `scholars.gexf`: Gephi の書き出しに似せた GEXF 1.3。ノードの座標（`viz:position`）、期間（`start`・`end`、`spells`）、有向と無向のエッジの混在、アラビア文字のラベルを含む。
- `scholars.graphml`: yEd・NetworkX の書き出しに似せた GraphML。属性の既定値（`default`）、yFiles のラベルと座標、グラフ全体の属性を含む。
