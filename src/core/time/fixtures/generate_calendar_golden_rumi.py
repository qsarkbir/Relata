"""ルーミー暦の換算の正解値（golden data）を作る。T4-02、設計書 §5.1・D-70。

作り方（リポジトリの根で実行する。generate_calendar_golden.py と同じ仮想環境を使う）:

    <仮想環境>/bin/python src/core/time/fixtures/generate_calendar_golden_rumi.py
    npx prettier --write src/core/time/fixtures/calendar-golden-rumi.json

【なぜ】convertdate はルーミー暦を持たないので、D-70 の定義（利用者が示した TBIAS の資料の
「ルーミー暦 / 財務暦」）をここに書き下し、ユリウス暦とグレゴリオ暦の換算は convertdate に任せる
（設計書 R-46 (4)）。TypeScript の実装（rumi.ts）とは別の書き方で、月ごとの初日と末日を出す。

D-70 の定義:
  - 1332 年まで: ユリウス暦の月日。3〜12 月は年 ＋ 584、1・2 月は年 ＋ 585 がユリウス暦の年。
  - 1332 年のシュバト月（2 月）は 15 日まで（ユリウス暦 1917 年 2 月 15 日）。
  - 1333 年: マルト月（3 月）〜カーヌーン・エヴェル月（12 月）の 10 か月。グレゴリオ暦 1917 年の月日。
  - 1334 年から: 1 月始まり。年 ＋ 584 がグレゴリオ暦の年。

出力の形（calendar-golden-rumi.json）:
  months: [ルーミー暦の年, 月, 月の日数, 初日の JDN] の配列（1255〜1345 年。年の月の並びの順）
"""
import json
import math
from pathlib import Path

from convertdate import gregorian, julian


def jdn_of(jd):
    # convertdate の to_jd は日の始まり（x.5）を返す。JDN はその日の正午を含む整数。
    return math.floor(jd + 0.5)


def month_rows(year):
    """その年の月ごとに [年, 月, 日数, 初日の JDN] を返す。"""
    rows = []
    if year <= 1332:
        for m in [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2]:
            jy = year + 584 if m >= 3 else year + 585
            first = jdn_of(julian.to_jd(jy, m, 1))
            nm_y, nm_m = (jy + 1, 1) if m == 12 else (jy, m + 1)
            length = jdn_of(julian.to_jd(nm_y, nm_m, 1)) - first
            if year == 1332 and m == 2:
                length = 15
            rows.append([year, m, length, first])
    else:
        months = range(3, 13) if year == 1333 else range(1, 13)
        for m in months:
            gy = year + 584
            first = jdn_of(gregorian.to_jd(gy, m, 1))
            nm_y, nm_m = (gy + 1, 1) if m == 12 else (gy, m + 1)
            length = jdn_of(gregorian.to_jd(nm_y, nm_m, 1)) - first
            rows.append([year, m, length, first])
    return rows


rows = [r for y in range(1255, 1346) for r in month_rows(y)]

# 年の切れ目で日が欠けたり重なったりしないこと（改暦の前後を含む）を、出力の前に確かめる。
for a, b in zip(rows, rows[1:]):
    assert a[3] + a[2] == b[3], (a, b)

path = Path(__file__).with_name("calendar-golden-rumi.json")
path.write_text(json.dumps({"months": rows}, ensure_ascii=False), encoding="utf-8")
print(path, len(rows))
