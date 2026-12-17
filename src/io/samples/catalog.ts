/** サンプルの一覧（FR-IN-09）。空の画面のカードと、生成スクリプトが使う。 */

/** 利用者が公開を承認したサンプル（D-28）。 */
export const MAGHRIB_SAMPLE = {
  id: 'maghrib',
  title: 'Scholars and Sufis of the Maghrib in the Fifteenth and Sixteenth Centuries',
  description:
    'This dataset records the social network of scholars and Sufis in the Maghrib during the fifteenth and sixteenth centuries. It is derived from Dawḥat al-nāshir li-maḥāsin man kāna bi-l-Maghrib min mashāyikh al-qarn al-ʿāshir by Ibn ʿAskar al-Shafshāwanī (d. 986/1578), and was originally prepared for Palladio to visualize the network on a map.',
  path: 'samples/maghrib.relata.json',
  /** 選択画面の小さな図（scripts/sample-thumbnails.mjs が実際のデータから作る）。 */
  thumbnail: 'samples/maghrib.thumb.svg',
  /** ノードとエッジの数（選択画面に出す。ファイルと食い違わないことを catalog.test.ts で確かめる）。 */
  size: { nodes: 219, edges: 204 },
} as const;

/**
 * チュートリアル用の、架空の書簡網（UC-3。2026-12-01 に利用者が作成を依頼）。
 *
 * 【なぜ】人物と書簡は架空なので、題名と説明の両方に「Fictional」と書き、史実と取り違えないようにする。
 */
export const LETTERS_SAMPLE = {
  id: 'letters',
  title:
    'A Fictional Correspondence Network: Merchants and Scholars from the Maghrib to the Indian Ocean, c. 885–936 AH (1480–1530 CE)',
  description:
    'A fictional tutorial dataset. The people and letters are invented; only the cities, their coordinates and the historical background (the Ottoman conquest of Egypt in 923/1517, Portuguese expansion into the Indian Ocean, the Battle of Chaldiran in 920/1514) are real. It contains 38 people in 18 cities and 320 dated letters, with dates written in the Hijri calendar as in the sources, including approximate dates, ranges and lost dates.',
  path: 'samples/letters.relata.json',
  thumbnail: 'samples/letters.thumb.svg',
  size: { nodes: 38, edges: 320 },
  /** 読み込みのウィザードの練習に使う 2 表（CSV。サイトに同梱）。 */
  tables: { persons: 'samples/letters/persons.csv', letters: 'samples/letters/letters.csv' },
} as const;

/** 空の画面に並べるサンプル（上から順に）。 */
export const SAMPLES = [MAGHRIB_SAMPLE, LETTERS_SAMPLE] as const;

// 【TS】`(typeof SAMPLES)[number]` は「配列の要素の型」。2 つの見本のどちらか。
/** サンプル 1 件。 */
export type Sample = (typeof SAMPLES)[number];
