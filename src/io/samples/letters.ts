/**
 * チュートリアル用の見本「架空の書簡網」を作る（FR-IN-09、UC-3）。
 *
 * 人物と書簡は**架空**。都市と座標、時代の背景（1517 年のオスマン朝のエジプト征服、16 世紀初めの
 * ポルトガルのインド洋進出、1514 年のチャルディランの戦い）だけを実在のものに合わせる。
 * 書簡は乱数の種を固定して作るので、何度作り直しても同じ表になる。
 *
 * 【なぜ】このファイルはアプリの画面からは import しない（生成スクリプト `npm run sample:generate`
 * とテストだけが使う）。人物の一覧と生成の手順を、配布する見本の大きさに含めないため。
 *
 * 【歴史の事情】日付はヒジュラ暦の原文の形で書く。日まで分かるもの、月まで、年だけ、「頃」、
 * 年の範囲、史料の欠落（□）、記載なし（空欄）を混ぜ、実際の史料の年代の揺れを再現する。
 */
import { DEFAULT_FILTER_STATE } from '../../core/filter';
import { HIJRI_MONTH_LABELS } from '../../core/time';
import type { ProjectParts } from '../project';
import { importTables, parseTextTable } from '../table';
import type { TableMapping } from '../table';
import { LETTERS_SAMPLE } from './catalog';

/** 職業。 */
type Occupation = 'merchant' | 'scholar' | 'official' | 'qadi';

/** 人物 1 人（架空）。 */
interface Person {
  readonly id: string;
  /** アラビア文字の名前（ペルシア語・オスマン語の名前はその綴り）。 */
  readonly name: string;
  /** ラテン文字の転写。 */
  readonly transliteration: string;
  /** 居住地。空なら記録なし（地図に載らない人物）。 */
  readonly city: string;
  readonly occupation: Occupation;
}

/** 都市の座標（実在の都市のおよその中心。緯度、経度）。 */
// 【TS】`Readonly<Record<K, V>>` は「キーが K、値が V の、書き換えない対応表」。
const CITIES: Readonly<Record<string, readonly [number, number]>> = {
  Fez: [34.0331, -5.0003],
  Tlemcen: [34.8828, -1.3167],
  Tunis: [36.8065, 10.1815],
  Tripoli: [32.8872, 13.1913],
  Alexandria: [31.2001, 29.9187],
  Cairo: [30.0444, 31.2357],
  Jerusalem: [31.7683, 35.2137],
  Damascus: [33.5138, 36.2765],
  Aleppo: [36.2021, 37.1343],
  Istanbul: [41.0082, 28.9784],
  Bursa: [40.1885, 29.061],
  Tabriz: [38.08, 46.2919],
  Baghdad: [33.3152, 44.3661],
  Mecca: [21.3891, 39.8579],
  Jidda: [21.4858, 39.1925],
  Aden: [12.7855, 45.0187],
  Hormuz: [27.07, 56.46],
  Calicut: [11.2588, 75.7804],
};

// 【なぜ】名前は架空。同じ時代・都市・職業の著名人と、ラカブ（尊称）・名・ナサブ（父の名）・ニスバ（由来名）の
// 組み合わせが重ならないよう選んだ（T3-07 のレビューで、実在の学者と重なる 2 人などを改めた）。
// ありふれた名前なので、同名の人物が史料にいても別人である。ペルシア語・オスマン語の名前には
// ی、گ、چ を使い、アラビア語の ي との表記の揺れも残す（照合キーで同一視される。設計書 §5.2）。
// 【TS】`readonly [string, string, string, string, Occupation]` は「5 つの値の組（タプル）」。
//       職業の位置を `Occupation` にしておくと、4 種以外の文字列を書いたときに型エラーになる。
const PERSON_ROWS: readonly (readonly [string, string, string, string, Occupation])[] = [
  ['p01', 'محمد بن علي الزرهوني', 'Muḥammad b. ʿAlī al-Zarhūnī', 'Fez', 'merchant'],
  ['p02', 'عبد الرحمن بن موسى الصنهاجي', 'ʿAbd al-Raḥmān b. Mūsā al-Ṣanhājī', 'Fez', 'scholar'],
  ['p03', 'أحمد بن قاسم الفخار', 'Aḥmad b. Qāsim al-Fakhkhār', 'Fez', 'merchant'],
  ['p04', 'يوسف بن إبراهيم الرقاق', 'Yūsuf b. Ibrāhīm al-Raqqāq', 'Tlemcen', 'merchant'],
  ['p05', 'يحيى بن عيسى المديوني', 'Yaḥyā b. ʿĪsā al-Madyūnī', 'Tlemcen', 'scholar'],
  ['p06', 'عمر بن سليمان الجربي', 'ʿUmar b. Sulaymān al-Jarbī', 'Tunis', 'merchant'],
  ['p07', 'إبراهيم بن عبد الله القيرواني', 'Ibrāhīm b. ʿAbd Allāh al-Qayrawānī', 'Tunis', 'qadi'],
  ['p08', 'خليل بن حسن الطرابلسي', 'Khalīl b. Ḥasan al-Ṭarābulusī', 'Tripoli', 'merchant'],
  ['p09', 'علي بن يوسف الإسكندري', 'ʿAlī b. Yūsuf al-Iskandarī', 'Alexandria', 'merchant'],
  ['p10', 'طوغان الجمالي', 'Ṭūghān al-Jamālī', 'Alexandria', 'official'],
  [
    'p11',
    'شمس الدين محمد بن أبي بكر الدمياطي',
    'Shams al-Dīn Muḥammad b. Abī Bakr al-Dimyāṭī',
    'Cairo',
    'merchant',
  ],
  [
    'p12',
    'زين الدين عبد القادر بن أحمد المنوفي',
    'Zayn al-Dīn ʿAbd al-Qādir b. Aḥmad al-Manūfī',
    'Cairo',
    'scholar',
  ],
  ['p13', 'أزدمر الأشرفي', 'Azdamur al-Ashrafī', 'Cairo', 'official'],
  ['p14', 'ناصر الدين بن عمر الكارمي', 'Nāṣir al-Dīn b. ʿUmar al-Kārimī', 'Cairo', 'merchant'],
  [
    'p15',
    'بدر الدين حسن بن محمد الحنفي',
    'Badr al-Dīn Ḥasan b. Muḥammad al-Ḥanafī',
    'Cairo',
    'qadi',
  ],
  [
    'p16',
    'تقي الدين عمر بن سالم البيري',
    'Taqī al-Dīn ʿUmar b. Sālim al-Bīrī',
    'Jerusalem',
    'scholar',
  ],
  ['p17', 'عيسى بن موسى البعلي', 'ʿĪsā b. Mūsā al-Baʿlī', 'Damascus', 'merchant'],
  [
    'p18',
    'علاء الدين علي بن خليل الدمشقي',
    'ʿAlāʾ al-Dīn ʿAlī b. Khalīl al-Dimashqī',
    'Damascus',
    'scholar',
  ],
  ['p19', 'سودون العلائي', 'Sūdūn al-ʿAlāʾī', 'Damascus', 'official'],
  ['p20', 'عبد الكريم بن داود الحلبي', 'ʿAbd al-Karīm b. Dāwūd al-Ḥalabī', 'Aleppo', 'merchant'],
  ['p21', 'إلياس بن يوحنا', 'Ilyās b. Yūḥannā', 'Aleppo', 'merchant'],
  ['p22', 'محمود بگ', 'Maḥmūd Beg', 'Istanbul', 'official'],
  ['p23', 'حسین چلبی', 'Ḥüseyin Çelebi', 'Istanbul', 'official'],
  ['p24', 'مصطفى بن حمزه', 'Muṣṭafā b. Ḥamza', 'Istanbul', 'scholar'],
  ['p25', 'خواجه درویش', 'Khwāja Darvīsh', 'Istanbul', 'merchant'],
  ['p26', 'حاجی احمد بورسوی', 'Ḥācī Aḥmed Bursevī', 'Bursa', 'merchant'],
  ['p27', 'خواجه علی تبریزی', 'Khwāja ʿAlī Tabrīzī', 'Tabriz', 'merchant'],
  ['p28', 'مولانا حسن گیلانی', 'Mawlānā Ḥasan Gīlānī', 'Tabriz', 'scholar'],
  ['p29', 'عبد الله بن جعفر البغدادي', 'ʿAbd Allāh b. Jaʿfar al-Baghdādī', 'Baghdad', 'merchant'],
  ['p30', 'نور الدين علي الكرخي', 'Nūr al-Dīn ʿAlī al-Karkhī', 'Baghdad', 'scholar'],
  [
    'p31',
    'جمال الدين محمد بن عبد الله المكي',
    'Jamāl al-Dīn Muḥammad b. ʿAbd Allāh al-Makkī',
    'Mecca',
    'scholar',
  ],
  ['p32', 'مرجان الطواشي', 'Marjān al-Ṭawāshī', 'Mecca', 'official'],
  ['p33', 'سالم بن مبارك الحضرمي', 'Sālim b. Mubārak al-Ḥaḍramī', 'Jidda', 'merchant'],
  ['p34', 'عمر بن أحمد العدني', 'ʿUmar b. Aḥmad al-ʿAdanī', 'Aden', 'merchant'],
  ['p35', 'عبد الله بن سعيد باجابر', 'ʿAbd Allāh b. Saʿīd Bā Jābir', 'Aden', 'merchant'],
  ['p36', 'خواجه محمود هرمزی', 'Khwāja Maḥmūd Hurmuzī', 'Hormuz', 'merchant'],
  ['p37', 'إبراهيم بن محمد الكاليكوتي', 'Ibrāhīm b. Muḥammad al-Kālīkūtī', 'Calicut', 'merchant'],
  // 居住地の記録が無い人物（地図に載らない。FR-MP-05 の練習）。
  ['p38', 'أبو الفضل الغريب', 'Abū al-Faḍl al-Gharīb', '', 'scholar'],
];
const PERSONS: readonly Person[] = PERSON_ROWS.map(
  ([id, name, transliteration, city, occupation]) => ({
    id,
    name,
    transliteration,
    city,
    occupation,
  }),
);

/**
 * 書簡を交わす 2 人と、その頻度・期間（ヒジュラ暦の年）。
 *
 * 【歴史の事情】背景に合わせて、期間を区切る（人物と書簡は架空）:
 * - マムルーク朝の官人（p10 は征服後も残る、p13、p19、p32 の前半）は 922 年（1516 年）まで。
 * - 923 年（1517 年）のエジプト征服の後、イスタンブルとカイロ・ダマスクス・メッカの書簡が増える。
 * - インド洋（ホルムズ、カリカット）の商人の書簡は、ポルトガルの進出（913 年 ＝ 1507 年ごろ）の後に減る。
 * - ブルサとタブリーズの絹の取引は、チャルディランの戦い（920 年 ＝ 1514 年）の後に途絶える。
 */
const CORRESPONDENCE: readonly (readonly [string, string, number, number, number])[] = [
  // マグリブからエジプトへの幹線
  ['p01', 'p11', 4, 885, 936],
  ['p03', 'p06', 3, 885, 936],
  ['p03', 'p14', 2, 885, 936],
  ['p02', 'p05', 3, 885, 936],
  ['p02', 'p12', 3, 885, 936],
  ['p05', 'p07', 2, 885, 936],
  ['p04', 'p01', 2, 885, 936],
  ['p04', 'p08', 2, 885, 936],
  ['p06', 'p08', 2, 885, 936],
  ['p06', 'p09', 3, 885, 936],
  ['p08', 'p09', 3, 885, 936],
  ['p08', 'p11', 2, 885, 936],
  ['p07', 'p15', 2, 885, 936],
  // エジプトの中
  ['p09', 'p11', 4, 885, 936],
  ['p10', 'p13', 3, 885, 922],
  ['p11', 'p14', 3, 885, 936],
  // エジプトとシリア
  ['p11', 'p17', 3, 885, 936],
  ['p12', 'p16', 3, 885, 936],
  ['p12', 'p18', 3, 885, 936],
  ['p13', 'p19', 3, 885, 922],
  ['p17', 'p20', 3, 885, 936],
  ['p17', 'p21', 2, 885, 936],
  ['p16', 'p18', 2, 885, 936],
  // ヒジャーズ、紅海、インド洋
  ['p11', 'p33', 4, 885, 936],
  ['p14', 'p33', 2, 885, 936],
  ['p33', 'p34', 3, 885, 936],
  ['p34', 'p35', 2, 885, 936],
  ['p35', 'p36', 3, 885, 912],
  ['p35', 'p36', 1, 913, 936],
  ['p34', 'p37', 3, 885, 912],
  ['p34', 'p37', 1, 913, 936],
  ['p36', 'p37', 2, 885, 912],
  ['p31', 'p12', 3, 885, 936],
  ['p31', 'p02', 1, 885, 936],
  ['p32', 'p13', 2, 885, 922],
  // イラクとイラン
  ['p20', 'p27', 3, 885, 936],
  ['p27', 'p29', 2, 885, 936],
  ['p28', 'p30', 2, 885, 936],
  ['p29', 'p36', 2, 885, 936],
  ['p30', 'p18', 1, 885, 936],
  ['p27', 'p36', 2, 885, 936],
  // アナトリアとイスタンブル
  ['p22', 'p23', 3, 885, 936],
  ['p25', 'p26', 3, 885, 936],
  ['p26', 'p20', 3, 885, 936],
  ['p26', 'p27', 2, 885, 920],
  ['p24', 'p18', 1, 885, 922],
  ['p24', 'p18', 3, 923, 936],
  // 征服の後（923 年〜）
  ['p32', 'p22', 3, 923, 936],
  ['p22', 'p10', 3, 923, 936],
  ['p23', 'p15', 3, 923, 936],
  ['p25', 'p11', 4, 923, 936],
  ['p25', 'p17', 2, 923, 936],
  ['p24', 'p12', 2, 923, 936],
  // 居住地の分からない人物
  ['p38', 'p12', 1, 885, 936],
  ['p38', 'p31', 1, 885, 936],
];

/** 書簡の数。 */
const LETTER_COUNT = 320;
/** ヒジュラ暦の年の範囲（885〜936 年 ＝ 西暦 1480〜1530 年ごろ）。 */
const FIRST_YEAR = 885;
const LAST_YEAR = 936;
/** 乱数の種。変えると書簡の表がすべて変わる（公開した見本と食い違う）ので変えない。 */
const SEED = 1517;

/**
 * 種から決まる乱数（mulberry32）。0 以上 1 未満の数を返す関数を作る。
 *
 * 出典: Tommy Ettinger, mulberry32（2017、パブリックドメイン）。1 回 O(1)。
 * 【なぜ】`Math.random` は種を決められず、作り直すたびに表が変わるため使わない。
 *
 * @param seed - 種（32 ビットの整数）
 * @returns 呼ぶたびに次の乱数を返す関数
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 重みに比例して 1 つ選ぶ（O(候補の数)）。
// 【TS】`<T>` はジェネリクス（型の引数）。候補がどんな型でも使え、返り値は候補と同じ型になる。
function pickWeighted<T>(random: () => number, items: readonly T[], weight: (t: T) => number): T {
  const total = items.reduce((sum, t) => sum + weight(t), 0);
  let r = random() * total;
  for (const item of items) {
    r -= weight(item);
    if (r < 0) return item;
  }
  const last = items[items.length - 1];
  if (last === undefined) throw new RangeError('選ぶ候補がありません');
  return last;
}

// 重み付きの候補から、文字列を 1 つ選ぶ。
function pickFrom(random: () => number, table: readonly (readonly [string, number])[]): string {
  return pickWeighted(random, table, ([, w]) => w)[0];
}

const personById = new Map(PERSONS.map((p) => [p.id, p]));

function personOf(id: string): Person {
  const p = personById.get(id);
  if (p === undefined) throw new RangeError(`人物がありません: ${id}`);
  return p;
}

// 主題。2 人の職業から確からしい主題を選ぶ。
function subjectOf(random: () => number, a: Person, b: Person): string {
  const jobs = new Set([a.occupation, b.occupation]);
  const merchant = jobs.has('merchant');
  if (jobs.has('official'))
    return pickFrom(random, [
      ['politics', 6],
      [merchant ? 'commerce' : 'scholarship', 2],
      ['family', 2],
    ]);
  if (jobs.has('scholar') || jobs.has('qadi'))
    return pickFrom(random, [
      ['scholarship', 13],
      ['family', 4],
      [merchant ? 'commerce' : 'politics', 3],
    ]);
  return pickFrom(random, [
    ['commerce', 3],
    ['family', 1],
  ]);
}

// 言語。差出人の居住地で決める（カリカットの商人はアラビア語とペルシア語を使い分ける）。
function languageOf(random: () => number, sender: Person): string {
  switch (sender.city) {
    case 'Istanbul':
    case 'Bursa':
      return 'Ottoman Turkish';
    case 'Tabriz':
    case 'Hormuz':
      return 'Persian';
    case 'Calicut':
      return random() < 0.5 ? 'Persian' : 'Arabic';
    default:
      return 'Arabic';
  }
}

// 日付の原文。精度を混ぜる（日まで 45%、月まで 25%、年だけ 15%、頃 7%、範囲 4%、欠落 2%、空欄 2%）。
function dateText(random: () => number, year: number): string {
  const month = HIJRI_MONTH_LABELS[Math.floor(random() * 12)] ?? 'Rajab';
  // 【なぜ】ヒジュラ暦の月は 29 日か 30 日なので、どの月にもある 1〜29 日から選ぶ。
  const day = 1 + Math.floor(random() * 29);
  const kind = pickFrom(random, [
    ['day', 45],
    ['month', 25],
    ['year', 15],
    ['circa', 7],
    ['range', 4],
    ['lost', 2],
    ['none', 2],
  ]);
  switch (kind) {
    case 'day':
      return `${String(day)} ${month} ${String(year)}`;
    case 'month':
      return `${month} ${String(year)}`;
    case 'year':
      return String(year);
    case 'circa':
      return `c. ${String(year)}`;
    case 'range':
      return `${String(year)}-${String(Math.min(LAST_YEAR, year + 1 + Math.floor(random() * 2)))}`;
    case 'lost':
      // 史料が破損して日付が読めない（欠損の記号。読み込みで「失われた」と対応づける）。
      return '□';
    default:
      return '';
  }
}

// CSV の 1 セルを書く（カンマ、引用符、改行を含むときだけ引用する。RFC 4180）。
function cell(value: string): string {
  return /[",\n\r]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function csv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(cell).join(',')).join('\n') + '\n';
}

/** 見本の 2 表（CSV の文字列）。 */
export interface LettersTables {
  /** 人物の表。列は id、name、transliteration、city、lat、lon、occupation。 */
  readonly persons: string;
  /** 書簡の表。列は id、sender、recipient、date（ヒジュラ暦の原文）、subject、language。 */
  readonly letters: string;
}

/**
 * 見本の人物の表と書簡の表を、CSV の文字列で作る。種が固定なので、結果は毎回同じ。
 *
 * 手順（書簡の数を L、書簡を交わす組の数を C として O(L·C)）:
 * 1. 年を一様に選ぶ（885〜936 年）。
 * 2. その年に書簡を交わしている組から、頻度に比例して 1 組選ぶ。
 * 3. 向き（どちらが差出人か）を半々で決め、主題・言語・日付の原文を決める。
 * 4. 日付の順（年、同じ年なら作った順）に並べ、L001 から番号を付ける。
 *
 * @returns 人物の表と書簡の表
 */
export function buildLettersTables(): LettersTables {
  const random = mulberry32(SEED);
  const persons = csv([
    ['id', 'name', 'transliteration', 'city', 'lat', 'lon', 'occupation'],
    ...PERSONS.map((p) => {
      const coordinate = CITIES[p.city];
      return [
        p.id,
        p.name,
        p.transliteration,
        p.city,
        coordinate === undefined ? '' : String(coordinate[0]),
        coordinate === undefined ? '' : String(coordinate[1]),
        p.occupation,
      ];
    }),
  ]);
  const drafts: { year: number; order: number; row: string[] }[] = [];
  for (let i = 0; i < LETTER_COUNT; i++) {
    const year = FIRST_YEAR + Math.floor(random() * (LAST_YEAR - FIRST_YEAR + 1));
    const active = CORRESPONDENCE.filter(([, , , from, to]) => from <= year && year <= to);
    const [a, b] = pickWeighted(random, active, ([, , w]) => w);
    const [senderId, recipientId] = random() < 0.5 ? [a, b] : [b, a];
    const sender = personOf(senderId);
    const recipient = personOf(recipientId);
    drafts.push({
      year,
      order: i,
      row: [
        senderId,
        recipientId,
        dateText(random, year),
        subjectOf(random, sender, recipient),
        languageOf(random, sender),
      ],
    });
  }
  drafts.sort((x, y) => x.year - y.year || x.order - y.order);
  const letters = csv([
    ['id', 'sender', 'recipient', 'date', 'subject', 'language'],
    ...drafts.map((d, i) => [`L${String(i + 1).padStart(3, '0')}`, ...d.row]),
  ]);
  return { persons, letters };
}

/** 書簡の表の欠損の記号。「□」は史料の破損で読めない（失われた）値。 */
// 【TS】`as const` で、理由を `string` でなく `'lost'` という文字列リテラルの型にする（`MissingReason` に合う）。
export const LETTERS_MISSING_TOKENS = [{ token: '□', reason: 'lost' }] as const;

/**
 * 見本の 2 表を、Relata のプロジェクトにする（読み込みのウィザードと同じ変換を通す）。
 *
 * @param tables - `buildLettersTables` の結果
 * @returns 見本のプロジェクト。変換に問題があれば例外
 */
export function buildLettersSample(tables: LettersTables): ProjectParts {
  const nodeMapping: TableMapping = {
    fields: { id: 0, label: 1, lat: 4, lon: 5 },
    attributes: [
      { column: 2, key: 'transliteration', label: 'transliteration', type: 'string' },
      { column: 3, key: 'city', label: 'city', type: 'category' },
      { column: 6, key: 'occupation', label: 'occupation', type: 'category' },
    ],
    missingTokens: LETTERS_MISSING_TOKENS,
  };
  const edgeMapping: TableMapping = {
    fields: { id: 0, source: 1, target: 2, date: 3 },
    attributes: [
      { column: 4, key: 'subject', label: 'subject', type: 'category' },
      { column: 5, key: 'language', label: 'language', type: 'category' },
    ],
    missingTokens: LETTERS_MISSING_TOKENS,
    fieldOptions: { date: { type: 'date', calendar: 'hijri' } },
  };
  const result = importTables(
    parseTextTable(tables.persons),
    parseTextTable(tables.letters),
    nodeMapping,
    edgeMapping,
    'directed',
    LETTERS_SAMPLE.title,
  );
  if (result.dataset === null || result.warnings.some((w) => w.severity === 'error'))
    throw new RangeError(`見本の変換に問題があります: ${JSON.stringify(result.warnings)}`);
  return {
    dataset: {
      ...result.dataset,
      meta: { title: LETTERS_SAMPLE.title, source: LETTERS_SAMPLE.description },
    },
    importSettings: {
      missingTokens: LETTERS_MISSING_TOKENS,
      encoding: 'utf-8',
      columnCalendars: [{ column: 'date', table: 'edge', calendar: 'hijri' }],
    },
    view: { filter: DEFAULT_FILTER_STATE },
  };
}
