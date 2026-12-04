"""コミュニティ（Louvain 法）の正解値を networkx で作る（T4-03、FR-MT-06、設計書 D-71）。

使い方（リポジトリの直下で）:
    python tests/golden/community/generate.py
    npx prettier --write tests/golden/community/golden.json

Python と networkx は正解値の生成にだけ使う（設計書 §17）。出力の JSON に networkx の版を記録する。

# 何を確かめるか（D-71、フェーズ 4 実装方針 R-48 (6)）
Louvain 法は実装と乱数で分割が少し変わるので、分割そのものは networkx と比べない。代わりに次を確かめる。
1. `partitions`: 決めた分割のモジュラリティが、networkx の `modularity` と一致する（相対 1e-9）。
   Relata の数え方（向きを無視し、同じ 2 点間のエッジは向きを問わず重みを足して 1 本にする。自己ループは残す）で
   作った無向グラフに対して計算する。解像度 1 以外も含める。
2. `louvain`: networkx の `louvain_communities`（種を変えて 10 回）のモジュラリティの最大値。Relata の分割の
   モジュラリティが、これを大きく下回らないこと（テストでは 0.02 以内）を確かめる。
3. `expected`: 構造のはっきりしたグラフ（クリークを細くつないだ輪）で、期待の分割（クリークごと）。

# グラフの規約（src/core/metrics/community.ts と同じ）
- エッジは (source, target, weight, directed)。向きは無視して、同じ 2 点間の重みを足す。
"""

import json
import sys

import networkx as nx


def undirected(nodes, edges):
    """Relata の数え方で無向グラフにする（向きを無視して重みを足す。自己ループは残す）。"""
    g = nx.Graph()
    g.add_nodes_from(nodes)
    for s, t, w, _directed in edges:
        if g.has_edge(s, t):
            g[s][t]["weight"] += w
        else:
            g.add_edge(s, t, weight=w)
    return g


def ring_of_cliques(k, size):
    nodes = [f"c{i}_{j}" for i in range(k) for j in range(size)]
    edges = []
    for i in range(k):
        for a in range(size):
            for b in range(a + 1, size):
                edges.append((f"c{i}_{a}", f"c{i}_{b}", 1, False))
        # 隣のクリークへ 1 本だけつなぐ（細い橋）。
        edges.append((f"c{i}_{size - 1}", f"c{(i + 1) % k}_0", 1, False))
    expected = [[f"c{i}_{j}" for j in range(size)] for i in range(k)]
    return nodes, edges, expected


def karate():
    k = nx.karate_club_graph()
    nodes = [f"k{n:02d}" for n in k.nodes]
    edges = [(f"k{s:02d}", f"k{t:02d}", 1, False) for s, t in k.edges]
    return nodes, edges


CASES = {}

nodes, edges, expected = ring_of_cliques(4, 5)
CASES["ring_of_cliques"] = {"type": "undirected", "nodes": nodes, "edges": edges, "expected": expected}

nodes, edges = karate()
CASES["karate"] = {"type": "undirected", "nodes": nodes, "edges": edges}

# 重み・自己ループ・孤立ノードつき。2 つの塊。
CASES["weighted_selfloop"] = {
    "type": "undirected",
    "nodes": ["a", "b", "c", "d", "e", "f", "iso"],
    "edges": [
        ("a", "b", 3, False), ("b", "c", 2, False), ("a", "c", 4, False), ("a", "a", 2, False),
        ("c", "d", 1, False), ("d", "e", 5, False), ("e", "f", 2, False), ("d", "f", 3, False),
    ],
}

# 有向: 往復（a→b と b→a）は重みを足して 1 本になる。
CASES["directed_reciprocal"] = {
    "type": "directed",
    "nodes": ["a", "b", "c", "d", "e", "f"],
    "edges": [
        ("a", "b", 1, True), ("b", "a", 2, True), ("b", "c", 1, True), ("c", "a", 1, True),
        ("c", "d", 1, True), ("d", "e", 2, True), ("e", "f", 1, True), ("f", "d", 3, True),
        ("e", "e", 1, True),
    ],
}

# 混在: 無向 a-b（1）と有向 a→b（2）は 1 本（3）になる。
CASES["mixed_overlap"] = {
    "type": "mixed",
    "nodes": ["a", "b", "c", "d", "e"],
    "edges": [
        ("a", "b", 1, False), ("a", "b", 2, True), ("b", "c", 1, True), ("c", "a", 2, False),
        ("c", "d", 1, False), ("d", "e", 2, True),
    ],
}

# 各ケースで調べる、決めた分割（コミュニティごとのノードの一覧）と解像度。
PARTITIONS = {
    "ring_of_cliques": None,  # 期待の分割（expected）と、全体を 1 つにした分割を使う
    "karate": [
        [f"k{n:02d}" for n in range(0, 17)],
        [f"k{n:02d}" for n in range(17, 34)],
    ],
    "weighted_selfloop": [["a", "b", "c"], ["d", "e", "f"], ["iso"]],
    "directed_reciprocal": [["a", "b", "c"], ["d", "e", "f"]],
    "mixed_overlap": [["a", "b", "c"], ["d", "e"]],
}
RESOLUTIONS = [1, 0.5, 2]


def main():
    out = {"networkxVersion": nx.__version__, "cases": {}}
    for name, case in CASES.items():
        g = undirected(case["nodes"], case["edges"])
        partitions = []
        base = PARTITIONS[name]
        candidates = (
            [case["expected"], [case["nodes"]]] if base is None else [base, [case["nodes"]]]
        )
        for parts in candidates:
            for r in RESOLUTIONS:
                partitions.append(
                    {
                        "communities": parts,
                        "resolution": r,
                        "modularity": nx.community.modularity(g, parts, weight="weight", resolution=r),
                    }
                )
        best = {}
        for r in RESOLUTIONS:
            values = [
                nx.community.modularity(
                    g,
                    nx.community.louvain_communities(g, weight="weight", resolution=r, seed=s),
                    weight="weight",
                    resolution=r,
                )
                for s in range(10)
            ]
            best[str(r)] = max(values)
        out["cases"][name] = {
            "type": case["type"],
            "nodes": case["nodes"],
            "edges": [
                {"source": s, "target": t, "weight": w, "directed": d} for s, t, w, d in case["edges"]
            ],
            **({"expected": case["expected"]} if "expected" in case else {}),
            "partitions": partitions,
            "louvainBest": best,
        }
    path = sys.argv[1] if len(sys.argv) > 1 else "tests/golden/community/golden.json"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main()
