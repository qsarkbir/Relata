"""ユリウス暦と太陽ヒジュラ暦の換算の正解値（golden data）を作る。T4-01、設計書 §5.1・D-68・D-69。

作り方（リポジトリの根で実行する。generate_calendar_golden.py と同じ仮想環境を使う）:

    <仮想環境>/bin/python src/core/time/fixtures/generate_calendar_golden_t4.py
    npx prettier --write src/core/time/fixtures/calendar-golden-t4.json

convertdate の persian は、春分の時刻を Meeus の算法で計算する天文暦なので、実行に 1 分ほどかかる。

【なぜ】TypeScript の実装（ユリウス暦は Reingold & Dershowitz、太陽ヒジュラ暦は Borkowski の算術の方法）
とは別の実装（convertdate）で正解値を作る。太陽ヒジュラ暦は、算術の方法と天文暦で新年が 1 日食い違う年が
あるので、日ごとの行は両者が一致する範囲（1277〜1502 年）から取り、新年の日は 1〜1700 年のすべてを出す
（食い違う年はテストの側で一覧にして確かめる）。乱数は種を固定し、何度作っても同じ結果にする。

出力の形（calendar-golden-t4.json）:
  julian, solarHijri: [JDN, 年, 月, 日] の配列（年は天文学的な数え方。紀元前 1 年 ＝ 0 年）
  julianLeapYears: ユリウス暦の閏年（-50〜100 年）
  solarHijriNowruz: [年, その年の 1 月 1 日の JDN]（1〜1700 年。convertdate の天文暦）
"""
import json
import math
import random
from pathlib import Path

from convertdate import julian, persian


def jdn_of(jd):
    # convertdate の to_jd は日の始まり（x.5）を返す。JDN はその日の正午を含む整数。
    return math.floor(jd + 0.5)


def julian_row(jdn):
    y, m, d = julian.from_jd(jdn - 0.5)
    assert jdn_of(julian.to_jd(y, m, d)) == jdn
    return [jdn, y, m, d]


def persian_row(jdn):
    y, m, d = persian.from_jd(jdn - 0.5)
    assert jdn_of(persian.to_jd(y, m, d)) == jdn
    return [jdn, y, m, d]


def window(fn, start_jdn, days):
    return [fn(j) for j in range(start_jdn, start_jdn + days)]


rng = random.Random(20261204)

# --- ユリウス暦 ---
j0 = jdn_of(julian.to_jd(-3, 1, 1))
jul = window(julian_row, j0, 366 * 7)  # 紀元前 4 年（-3）〜 紀元 3 年（0 年をまたぐ）
jul += window(julian_row, jdn_of(julian.to_jd(1582, 9, 20)), 40)  # 1582 年 10 月の改暦の前後
jul += window(julian_row, jdn_of(julian.to_jd(1699, 12, 20)), 450)  # 1700 年（ユリウス暦では閏年）
jul += window(julian_row, jdn_of(julian.to_jd(-44, 2, 20)), 30)  # 紀元前 45 年（-44。閏年）
lo, hi = jdn_of(julian.to_jd(-4000, 1, 1)), jdn_of(julian.to_jd(4000, 12, 31))
jul += [julian_row(rng.randint(lo, hi)) for _ in range(1500)]
jul_leap = [y for y in range(-50, 101) if julian.leap(y)]

# --- 太陽ヒジュラ暦 ---
sh = window(persian_row, jdn_of(persian.to_jd(1303, 12, 1)), 400)  # 1304 年（公式の採用）の前後
sh += window(persian_row, jdn_of(persian.to_jd(1402, 12, 1)), 800)  # 1403 年（閏年）の前後
sh += window(persian_row, jdn_of(persian.to_jd(1320, 6, 25)), 20)  # 6 月と 7 月の境（31 日 → 30 日）
lo, hi = jdn_of(persian.to_jd(1277, 1, 1)), jdn_of(persian.to_jd(1502, 12, 1))
sh += [persian_row(rng.randint(lo, hi)) for _ in range(1500)]
nowruz = [[y, jdn_of(persian.to_jd(y, 1, 1))] for y in range(1, 1701)]

out = {
    "julian": jul,
    "julianLeapYears": jul_leap,
    "solarHijri": sh,
    "solarHijriNowruz": nowruz,
}
path = Path(__file__).with_name("calendar-golden-t4.json")
path.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
print(path, len(jul), len(sh), len(nowruz))
