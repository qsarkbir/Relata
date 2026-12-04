/**
 * ヒジュラ暦、太陽ヒジュラ暦、ルーミー暦の月名（FR-TM-06、FR-TM-08、要件 §6.4「月の名前」、D-29、D-69、D-70）。
 *
 * アラビア文字の表記と、転写（IJMES 式、補助記号の有無、よくある綴りの揺れ）の両方を受け付ける。
 * 照合は照合キー（`matchKey`、D-20）を通して行うので、Ramaḍān、Ramadan、ʿ の有無、
 * アラビア文字の補助記号や ة と ه の違いは、ここでは区別されない。
 *
 * 【歴史の事情】同じ月でも、アラビア語圏（Ramaḍān）、ペルシア語圏（Ramażān）、
 * オスマン語・トルコ語（Ramazan）などで綴りが違う。「Dhū al-Qaʿda」のような「al-」を含む名前は、
 * 「Dhu'l-Qa'da」「Dhul Qaada」のように、ハイフンや空白の入れ方も揺れる。
 * 太陽ヒジュラ暦は、イランではペルシアの月名（Farvardīn、فروردین…）、アフガニスタンでは
 * 黄道十二宮の名（Ḥamal、حمل…）を使う。どちらも 1 月から 12 月まで同じ長さの月を指す。
 * ルーミー暦は、オスマン語の月名（مارت، نیسان…）と現代トルコ語の転写（Mart、Nisan…）を使う。
 * そのうちシリア語由来の月名（Nisan、Haziran、Teşrin-i Evvel など）は、レバントのアラビア語では
 * グレゴリオ暦の月名でもある。
 */
import type { CalendarId } from '../model';
import { matchKey } from '../text';

/**
 * 月名を置き換える印の前後（私用領域の文字）。
 * 【なぜ】利用者の入力に `#9#` のような文字列があっても、印と衝突しないようにする。
 */
export const MONTH_OPEN = '\uE000';
export const MONTH_CLOSE = '\uE001';

/** IJMES 式の月名（表示用。FR-TM-09）。添字 0 が 1 月。 */
export const HIJRI_MONTH_LABELS = [
  'Muḥarram',
  'Ṣafar',
  'Rabīʿ al-Awwal',
  'Rabīʿ al-Thānī',
  'Jumādā al-Ūlā',
  'Jumādā al-Thāniya',
  'Rajab',
  'Shaʿbān',
  'Ramaḍān',
  'Shawwāl',
  'Dhū al-Qaʿda',
  'Dhū al-Ḥijja',
] as const;

// 月ごとの綴り。添字 0 が 1 月。単語は空白で区切って書く（ハイフンと空白は照合で同じに扱う）。
// 【TS】`readonly (readonly string[])[]` は「中身も変えられない文字列の配列」の配列。
//       外側と内側の両方に readonly を付けないと、内側の配列は書き換えられてしまう。
const HIJRI_SPELLINGS: readonly (readonly string[])[] = [
  ['Muḥarram', 'Moharram', 'Muharrem', 'محرم'],
  ['Ṣafar', 'Saphar', 'Safer', 'صفر'],
  [
    'Rabīʿ al-Awwal',
    'Rabi I',
    'Rabi al-Ula',
    'Rabiʿ ul Awwal',
    'Rabia al-Awwal',
    'Rabi al-Avval',
    'Rabi 1',
    'Rebiülevvel',
    'Rebiyülevvel',
    'ربيع الأول',
    'ربيع الاول',
  ],
  [
    'Rabīʿ al-Thānī',
    'Rabīʿ al-Ākhir',
    'Rabi II',
    'Rabi al-Tani',
    'Rabi al-Akhar',
    'Rabiʿ ul Akhir',
    'Rabi 2',
    'Rebiülahir',
    'Rebiyülahir',
    'Rabi ul Thani',
    'ربيع الثاني',
    'ربيع الآخر',
    'ربيع الاخر',
  ],
  [
    'Jumādā al-Ūlā',
    'Jumada I',
    'Jumada al-Awwal',
    'Jumada l-Ula',
    'Jumada ul Ula',
    'Jamadi al-Awwal',
    'Jumada 1',
    'Cemaziyelevvel',
    'Cemaziyülevvel',
    'جمادى الأولى',
    'جمادى الاولى',
    'جمادي الاولي',
  ],
  [
    'Jumādā al-Thāniya',
    'Jumādā al-Ākhira',
    'Jumada II',
    'Jumada al-Thani',
    'Jumada al-Tani',
    'Jumada al-Akhira',
    'Jumada al-Akhir',
    'Jumada 2',
    'Cemaziyelahir',
    'Cemaziyülahir',
    'Jumada al-Akhirah',
    'Jumada l-Akhira',
    'Jumada ul Akhira',
    'Jumada al-Thaniyah',
    'Jamadi al-Thani',
    'جمادى الآخرة',
    'جمادى الثانية',
    'جمادى الاخرة',
    'جمادي الاخرة',
  ],
  ['Rajab', 'Recep', 'رجب'],
  ['Shaʿbān', 'Shaaban', 'Shabaan', 'Şaban', 'شعبان'],
  ['Ramaḍān', 'Ramadhan', 'Ramazan', 'Ramzan', 'Ramadaan', 'Ramathan', 'رمضان'],
  ['Shawwāl', 'Shawal', 'Shavval', 'Shawwaal', 'Şevval', 'شوال'],
  [
    'Dhū al-Qaʿda',
    'Dhu al-Qadah',
    'Dhu l-Qada',
    'Dhu l-Qadah',
    'Dhul Qada',
    'Dhul Qadah',
    'Dhu al-Qida',
    'Dhul Qida',
    'Zu al-Qada',
    'Zul Qada',
    'Zilqada',
    'Zilkad',
    'Zilkade',
    'ذو القعدة',
    'ذي القعدة',
  ],
  [
    'Dhū al-Ḥijja',
    'Dhu al-Hijjah',
    'Dhu l-Hijja',
    'Dhu l-Hijjah',
    'Dhul Hijja',
    'Dhul Hijjah',
    'Zu al-Hijja',
    'Zul Hijja',
    'Zilhijja',
    'Zilhajj',
    'Zilhicce',
    'ذو الحجة',
    'ذي الحجة',
  ],
];

// 太陽ヒジュラ暦の月ごとの綴り。添字 0 が 1 月（ファルヴァルディーン月 ＝ ハマル月）。
// ペルシアの月名（ペルシア文字、転写の揺れ）と、アフガニスタンの黄道十二宮の名（ダリー語の表記、転写）。
// 【歴史の事情】5 月は「Mordād」のほか、古い形の「Amordād」も使われる。
const SOLAR_HIJRI_SPELLINGS: readonly (readonly string[])[] = [
  ['Farvardīn', 'Farvardin', 'Farwardin', 'فروردین', 'Ḥamal', 'Hamal', 'حمل'],
  [
    'Ordībehešt',
    'Ordibehesht',
    'Ordibehest',
    'Urdibihisht',
    'اردیبهشت',
    'Sawr',
    'Saur',
    'Thawr',
    'ثور',
  ],
  ['Khordād', 'Khordad', 'Xordad', 'Khurdad', 'خرداد', 'Jawzā', 'Jawza', 'Jauza', 'Jowza', 'جوزا'],
  ['Tīr', 'Tir', 'تیر', 'Saraṭān', 'Saratan', 'سرطان'],
  ['Mordād', 'Mordad', 'Murdad', 'Amordad', 'Amurdad', 'مرداد', 'امرداد', 'Asad', 'اسد'],
  [
    'Shahrīvar',
    'Shahrivar',
    'Shahriwar',
    'Šahrivar',
    'شهریور',
    'Sonbola',
    'Sunbula',
    'Sunbulah',
    'سنبله',
  ],
  ['Mehr', 'Mihr', 'مهر', 'Mīzān', 'Mizan', 'میزان'],
  ['Ābān', 'Aban', 'آبان', 'ʿAqrab', 'Aqrab', 'عقرب'],
  ['Āẕar', 'Azar', 'Adhar', 'آذر', 'Qaws', 'Qaus', 'قوس'],
  ['Dey', 'Dei', 'دی', 'Jadī', 'Jadi', 'Jady', 'جدی'],
  ['Bahman', 'بهمن', 'Dalw', 'Dalv', 'دلو'],
  ['Esfand', 'Isfand', 'اسفند', 'Ḥūt', 'Hut', 'Hoot', 'حوت'],
];

// ルーミー暦の月ごとの綴り。添字 0 が 1 月（カーヌーン・サーニー月）。月の番号はユリウス暦と同じで、
// 年は 3 月（マルト月）に始まる（calendars/rumi.ts）。オスマン語（アラビア文字）、トルコ語の転写、
// レバントのアラビア語の表記（تشرين الأول など）と、シリア語由来の別名（Ayyar、Tammuz、Ab、Aylul）。
// 【歴史の事情】オスマン語では「تشرین اول」のように「ال」を付けずに書くことが多い。
//   トルコ語の転写は「Kânûn-ı Sânî」「Kanunusani」のように、語の区切りと母音の綴りが揺れる。
//   3 月を表すアラビア語の「آذار」は、太陽ヒジュラ暦の月名「آذر」（Āẕar）と照合キーで同じになるので入れない。
const RUMI_SPELLINGS: readonly (readonly string[])[] = [
  [
    'Kânûn-ı Sânî',
    'Kanun-i Sani',
    'Kanunusani',
    'Kanunisani',
    'Kanun al-Thani',
    'كانون ثانی',
    'كانون الثاني',
  ],
  ['Şubat', 'Shubat', 'Subat', 'شباط'],
  ['Mart', 'مارت'],
  ['Nisan', 'Nīsān', 'نیسان'],
  ['Mayıs', 'Mayis', 'مایس', 'Ayyar', 'Ayyār', 'ایار'],
  ['Haziran', 'Ḥazīrān', 'حزیران'],
  ['Temmuz', 'Tammuz', 'Tammūz', 'تموز'],
  ['Ağustos', 'Agustos', 'Ağostos', 'اغستوس', 'اغسطس', 'Ab', 'Āb', 'آب'],
  ['Eylül', 'Eylul', 'Aylul', 'Aylūl', 'ایلول'],
  [
    'Teşrin-i Evvel',
    'Tesrin-i Evvel',
    'Teşrinievvel',
    'Teşrin-i Ula',
    'Tishrin al-Awwal',
    'تشرین اول',
    'تشرين الأول',
  ],
  [
    'Teşrin-i Sânî',
    'Teşrin-i Sani',
    'Teşrinisani',
    'Tishrin al-Thani',
    'تشرین ثانی',
    'تشرين الثاني',
  ],
  [
    'Kânûn-ı Evvel',
    'Kanun-i Evvel',
    'Kanunuevvel',
    'Kanunievvel',
    'Kanun al-Awwal',
    'كانون اول',
    'كانون الأول',
  ],
];

/**
 * 月名の印に入れる暦の記号。`h` はヒジュラ暦、`s` は太陽ヒジュラ暦、`r` はルーミー暦。
 *
 * 【なぜ】月名は暦を決める印にもなる（「15 Ramaḍān 1050」はヒジュラ暦、「1 Farvardīn 1304」は
 * 太陽ヒジュラ暦）。置き換えた後も、どちらの暦の月名だったかを解析（parse.ts）に伝えるため。
 */
// 【TS】`Record<K, V>` で、月名を持つ暦のすべてに記号を書かないと型エラーになる（ルーミー暦を足すとき）。
export const MONTH_CALENDAR_CODE: Readonly<Record<MonthNameCalendar, string>> = {
  hijri: 'h',
  'solar-hijri': 's',
  rumi: 'r',
};

/** 月名を持つ暦の一覧（ヒジュラ暦、太陽ヒジュラ暦、ルーミー暦）。 */
export const MONTH_NAME_CALENDARS = [
  'hijri',
  'solar-hijri',
  'rumi',
] as const satisfies readonly CalendarId[];

/** 月名を持つ暦。 */
// 【TS】`(typeof X)[number]` は「配列 X の要素の型」。ここでは `'hijri' | 'solar-hijri' | 'rumi'`。
export type MonthNameCalendar = (typeof MONTH_NAME_CALENDARS)[number];

/**
 * 月名の印の中の、暦の記号の正規表現の断片（`[hs]` など）。記号の表から作る。
 *
 * 【なぜ】解析（parse.ts）の正規表現に記号を直に書くと、暦を足したときに直し忘れ、その暦の月名を
 * 読めなくなる。記号の表から作れば、表を足すだけで済む。
 */
export const MONTH_CODE_CLASS = `[${MONTH_NAME_CALENDARS.map((c) => MONTH_CALENDAR_CODE[c]).join('')}]`;

/**
 * 月名の印の暦の記号から、暦を引く。
 *
 * @param code - 暦の記号（`h`、`s`）
 * @returns 暦。記号でなければ undefined
 */
export function monthCalendarFromCode(code: string): MonthNameCalendar | undefined {
  return MONTH_NAME_CALENDARS.find((c) => MONTH_CALENDAR_CODE[c] === code);
}

interface MonthPattern {
  readonly calendar: MonthNameCalendar;
  readonly month: number;
  /** 単語ごとに照合キーにしたもの（ハイフンや空白で分けた単語） */
  readonly words: readonly string[];
  /** 長さの降順に試すための、単語の合計の長さ */
  readonly length: number;
}

/**
 * 正規表現の特別な文字をエスケープする。
 *
 * @param s - 文字列
 * @returns そのまま照合できる正規表現の断片
 */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

// 【なぜ】照合キーに通してから単語に分ける。matchKey が ʿ や補助記号、アラビア文字の揺れを
// そろえるので、表の側と入力の側で同じ形になる。
/**
 * 綴りの表を、照合用の型にする。
 *
 * @param calendar - 暦
 * @param spellings - 月ごとの綴り（添字 0 が 1 月）
 * @returns 綴りごとの照合用の型
 */
function toPatterns(
  calendar: MonthNameCalendar,
  spellings: readonly (readonly string[])[],
): MonthPattern[] {
  return spellings.flatMap((names, i) =>
    names.map((name) => {
      const words = matchKey(name)
        .split(/[\s-]+/u)
        .filter((w) => w !== '');
      return { calendar, month: i + 1, words, length: words.join('').length };
    }),
  );
}

const PATTERNS: readonly MonthPattern[] = [
  ...toPatterns('hijri', HIJRI_SPELLINGS),
  ...toPatterns('solar-hijri', SOLAR_HIJRI_SPELLINGS),
  ...toPatterns('rumi', RUMI_SPELLINGS),
].sort((a, b) => b.length - a.length);

/**
 * 文字の境界。月名の前後に文字（どの文字体系でも）か結合記号が続く場合は、別の単語の一部とみなす。
 *
 * 【なぜ】照合キーは ü、ş、ç、ı などを a〜z にそろえるが、ß、ø、œ、ł や、キリル文字、ギリシア文字は
 * そのまま残る。a〜z とアラビア文字だけを文字とみなすと、「Ramazanß」の途中を境界と取り違える。
 * Unicode の文字（`\p{L}`）と結合記号（`\p{M}`）で判定する。数字は含めない（「Ramadan1050」は読む）。
 */
const LETTER = '\\p{L}\\p{M}';

const MARKER_IN_INPUT = new RegExp(`[${MONTH_OPEN}${MONTH_CLOSE}]`, 'gu');

interface CompiledPattern {
  readonly calendar: MonthNameCalendar;
  readonly code: string;
  readonly month: number;
  readonly re: RegExp;
}

const COMPILED: readonly CompiledPattern[] = PATTERNS.map((p) => {
  // 【なぜ】「Rabi 1」のように数字で終わる綴りは、後ろに数字が続くとき（「Rabi 1050」）は月名ではない。
  const endsWithDigit = /\d$/u.test(p.words.join(''));
  const after = endsWithDigit ? `${LETTER}\\d` : LETTER;
  return {
    calendar: p.calendar,
    code: MONTH_CALENDAR_CODE[p.calendar],
    month: p.month,
    re: new RegExp(
      `(?<![${LETTER}])${p.words.map(escapeRegExp).join('[\\s-]*')}(?![${after}])`,
      'gu',
    ),
  };
});

/** 月名の置き換えの選択肢。 */
export interface ReplaceMonthOptions {
  /**
   * ルーミー暦の月名も置き換えるか。既定は false。
   *
   * 【なぜ】ルーミー暦の月名は、現代トルコ語やレバントのアラビア語のグレゴリオ暦の月名と同じ綴り
   * （Mart、Nisan、تشرين الأول など）なので、ルーミー暦の列か、ルーミー暦の印があるときだけ読む（D-70、T4-02）。
   * 印の無い西暦の列で読むと、西暦の年がルーミー暦の年として黙って 584 年ずれるため。
   */
  readonly rumi?: boolean;
}

/**
 * 照合キーにした文章の中の月名（ヒジュラ暦、太陽ヒジュラ暦、選択肢によりルーミー暦）を、暦の記号と月の番号を挟んだ印
 * （私用領域の文字で挟む。例: ヒジュラ暦の 9 月は `h9`、太陽ヒジュラ暦の 1 月は `s1`）に置き換える。
 *
 * 長い綴りから先に置き換える（「jumada ii」を「jumada i」より先に）。解析（parse.ts）が、
 * 月名の中のハイフン（al-Qaʿda）を範囲の記号と取り違えないために、最初に呼ぶ。
 * 計算量は、綴りの数を P、文字列の長さを n として O(P·n)。
 *
 * @param key - `matchKey` を通した文字列
 * @param options - ルーミー暦の月名も置き換えるか
 * @returns 月名を印に置き換えた文字列（前後に空白を足す）
 */
export function replaceMonthNames(key: string, options: ReplaceMonthOptions = {}): string {
  // 【なぜ】印に使う私用領域の文字が入力にもともとあると、月名の印と取り違える。空白に替えて無効にする。
  let s = key.replace(MARKER_IN_INPUT, ' ');
  const rumi = options.rumi ?? false;
  for (const { calendar, code, month, re } of COMPILED) {
    if (calendar === 'rumi' && !rumi) continue;
    s = s.replace(re, ` ${MONTH_OPEN}${code}${String(month)}${MONTH_CLOSE} `);
  }
  return s.replace(/\s+/gu, ' ').trim();
}

/**
 * 月名だけの文字列から、暦の記号と月の番号を引く。
 *
 * @param name - 月名
 * @param calendar - 暦
 * @returns 1〜12。その暦の月名でなければ undefined
 */
function monthFromName(name: string, calendar: MonthNameCalendar): number | undefined {
  const replaced = replaceMonthNames(matchKey(name), { rumi: calendar === 'rumi' });
  const m = new RegExp(
    `^${MONTH_OPEN}${MONTH_CALENDAR_CODE[calendar]}(\\d+)${MONTH_CLOSE}$`,
    'u',
  ).exec(replaced);
  return m?.[1] === undefined ? undefined : Number(m[1]);
}

/**
 * ヒジュラ暦の月名から月の番号（1〜12）を引く。
 *
 * @param name - 月名（アラビア文字でも転写でもよい）
 * @returns 1〜12。月名でなければ undefined
 *
 * @example
 * ```ts
 * hijriMonthFromName('Ramaḍān'); // 9
 * hijriMonthFromName('رمضان'); // 9
 * hijriMonthFromName('Ramadan 1050'); // undefined（月名だけを渡す）
 * ```
 */
export function hijriMonthFromName(name: string): number | undefined {
  return monthFromName(name, 'hijri');
}

/**
 * 太陽ヒジュラ暦の月名（ペルシアの月名、アフガニスタンの黄道十二宮の名）から月の番号（1〜12）を引く。
 *
 * @param name - 月名（ペルシア文字でも転写でもよい）
 * @returns 1〜12。月名でなければ undefined
 *
 * @example
 * ```ts
 * solarHijriMonthFromName('Farvardīn'); // 1
 * solarHijriMonthFromName('اسفند'); // 12
 * solarHijriMonthFromName('Ḥamal'); // 1（アフガニスタン）
 * ```
 */
export function solarHijriMonthFromName(name: string): number | undefined {
  return monthFromName(name, 'solar-hijri');
}

/**
 * ルーミー暦の月名（オスマン語、トルコ語の転写、シリア語由来の別名）から月の番号（1〜12）を引く。
 *
 * 月の番号はユリウス暦と同じ（1 ＝ カーヌーン・サーニー月、3 ＝ マルト月）。
 *
 * @param name - 月名（アラビア文字でも転写でもよい）
 * @returns 1〜12。月名でなければ undefined
 *
 * @example
 * ```ts
 * rumiMonthFromName('Mart'); // 3
 * rumiMonthFromName('شباط'); // 2
 * rumiMonthFromName('Teşrin-i Evvel'); // 10
 * ```
 */
export function rumiMonthFromName(name: string): number | undefined {
  return monthFromName(name, 'rumi');
}

/**
 * 照合キーにした文字列に、ルーミー暦の印（`R`、`R.`、`Rumi`、`رومی`、`ルーミー暦`）があるか。
 *
 * 【なぜ】ルーミー暦の月名は、印があるときだけ読む（`ReplaceMonthOptions.rumi`）。月名を置き換える前に
 * 印を探すので、日付の前後どちらの位置でもよい語として探す。印の位置の厳密な検査は解析（parse.ts）がする。
 *
 * @param key - `matchKey` を通した文字列
 * @returns 印があれば true
 */
export function hasRumiMark(key: string): boolean {
  return /ルーミー暦|(?<![\p{L}\p{M}])(?:rumi|رومي|r)(?![\p{L}\p{M}])/u.test(key);
}
