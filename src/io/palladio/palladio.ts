/**
 * 旧 Palladio のプロジェクトファイル（JSON）を、読み込みウィザードに渡せる表に直す（FR-IN-11、D-75）。
 *
 * 旧 Palladio（Stanford、BSD-3-Clause）のファイルは、次の形をしている（`upstream` の
 * `src/components/palladio-data-download/palladio-data-download.js` の書き出し、
 * `src/js/services/load.js` の読み込み）。
 *
 * - `files`: 表の一覧。各表は `label`、`uniqueId`、`fields`（項目の一覧。`key`、`type`、`mvDelimiter`、
 *   `hierDelimiter`、`uniqueKey`）、`data`（行の配列。各行は「項目名 → 文字列」のオブジェクト）を持つ。
 * - `links`: 表どうしの結び付け。`source`（元の表と項目）の値を、`lookup`（参照先の表と項目）で引く。
 * - `vis`、`layout`、`metadata`: 画面の設定と、題名などの説明。
 *
 * 旧 Palladio は、結び付けで参照先の表の項目を元の表の行に書き写し、1 つの大きな表にしてから
 * グラフや地図を描いていた（`src/js/services/data.js` の `process`）。Relata ではこの書き写しを
 * 再現せず、表の役割（ノードの表、エッジの表）を見分けて、既存のウィザードの列の設定を前もって埋める。
 *
 * この層は画面に依存しない。列の用途は、画面の用途の名前と同じ文字列で「提案」として返し、
 * ウィザードの側（`src/views/import/model.ts`）が編集できる設定に直す。
 */
import { isPlainObject } from '../../core/model';
import type { ValueType } from '../../core/model';
import type { TextTable } from '../table';
import { ioError } from '../text';

/** 列の用途の提案。ウィザードの用途（`ColumnRole`）と同じ名前のうち、ここで使うものだけ。 */
// 【TS】文字列リテラルの合併型。決まった文字列だけを許し、綴りの誤りを型検査で見つけられる。
export type PalladioColumnRole =
  | 'ignore'
  | 'id'
  | 'label'
  | 'source'
  | 'target'
  | 'lat'
  | 'lon'
  | 'attr'
  | 'sourceAttr'
  | 'targetAttr'
  | 'edgeAttr';

/** 1 列の提案。省略した項目は、ウィザードの既定（見出しと中身からの推定）に任せる。 */
export interface PalladioColumnHint {
  /** 列の用途 */
  readonly role?: PalladioColumnRole;
  /** 値の型。旧 Palladio の項目の型（`date`、`number`、`latlong`）から決める */
  readonly type?: ValueType;
  /** 複数の値の区切り（旧 Palladio の `mvDelimiter`） */
  readonly separator?: string;
}

/** ウィザードに渡す 1 つの表と、列ごとの提案。 */
export interface PalladioTable {
  /** 旧 Palladio での表の名前（`label`） */
  readonly name: string;
  /** 文字列の表。`hints` と列の順が同じ */
  readonly table: TextTable;
  readonly hints: readonly PalladioColumnHint[];
}

/**
 * 変換しなかったもの。画面で一覧にして示す（D-75「変換しなかったものを一覧で示す」）。
 *
 * - `view`: 画面の設定（グラフ、地図、表、一覧、フィルタ、年表など）。`name` は旧 Palladio の種類の名前
 * - `metadata`: 題名の他の説明（作者、日付、説明文）
 * - `url-file`: URL から読む表。データがファイルに無く、外部への通信もしないので読めない
 * - `unlinked-file`: どの結び付けにも使われていない表
 * - `unused-link`: 使わなかった結び付け（2 段の結び付けなど）
 * - `hierarchy`: 階層の区切り（`hierDelimiter`）。値はそのまま 1 つの文字列として読む
 * - `non-unique-lookup`: 参照先の項目の値が一意でない。最初の行の値を使った
 */
// 【TS】判別共用体。`kind` の値で、どの項目を持つかが決まる。switch で分けると型が絞り込まれる。
export type PalladioSkipped =
  | { readonly kind: 'view'; readonly name: string }
  | { readonly kind: 'metadata'; readonly name: string }
  | { readonly kind: 'url-file'; readonly file: string }
  | { readonly kind: 'unlinked-file'; readonly file: string }
  | { readonly kind: 'unused-link'; readonly file: string; readonly field: string }
  | { readonly kind: 'hierarchy'; readonly file: string; readonly field: string }
  | { readonly kind: 'non-unique-lookup'; readonly file: string; readonly field: string };

/**
 * 変換の結果。
 *
 * - `pair`: 「関係の表」と「人物などの表」が結び付いているとき。ノードの表とエッジの表の 2 表で読む
 * - `single`: それ以外。旧 Palladio と同じく、結び付けた項目を列として書き写した 1 表で読む
 */
export type PalladioImport =
  | {
      readonly mode: 'pair';
      readonly title: string;
      readonly nodes: PalladioTable;
      readonly edges: PalladioTable;
      readonly skipped: readonly PalladioSkipped[];
    }
  | {
      readonly mode: 'single';
      readonly title: string;
      readonly table: PalladioTable;
      readonly skipped: readonly PalladioSkipped[];
    };

/** 旧 Palladio の項目（読むものだけ）。 */
interface Field {
  readonly key: string;
  readonly type: string;
  readonly mvDelimiter: string;
  readonly hierDelimiter: string;
  readonly uniqueKey: boolean;
}
/** 旧 Palladio の表（読むものだけ）。 */
interface PFile {
  readonly id: number;
  readonly name: string;
  readonly fields: readonly Field[];
  readonly rows: readonly (readonly string[])[];
  readonly fromUrl: boolean;
}
/** 旧 Palladio の結び付け（読むものだけ）。 */
interface Link {
  readonly sourceFile: number;
  readonly sourceField: string;
  readonly lookupFile: number;
  readonly lookupField: string;
}

/**
 * 値が旧 Palladio のプロジェクトファイルらしいかを判定する。
 *
 * 【なぜ】「開く」で選ばれたファイルが Relata の形式でないとき、旧 Palladio のファイルなら
 * 読み込みのウィザードへ案内するため。Relata のファイルは `formatVersion` を持ち、
 * 旧 Palladio のファイルは `files` と `links` の配列を持つ（`version` は旧 Palladio の版の文字列）。
 * @param value - JSON として解析した値
 * @returns 旧 Palladio のファイルらしければ true
 */
export function isPalladioProject(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    !('formatVersion' in value) &&
    Array.isArray(value.files) &&
    Array.isArray(value.links)
  );
}

/**
 * JSON の文字列が旧 Palladio のプロジェクトファイルらしいかを判定する。解析できなければ false。
 * @param text - ファイルの中身
 * @returns 旧 Palladio のファイルらしければ true
 */
export function isPalladioProjectText(text: string): boolean {
  try {
    // 【なぜ】JSON.parse の戻り値は any。unknown の変数に受けて、型ガードで調べてから使う。
    const value: unknown = JSON.parse(text);
    return isPalladioProject(value);
  } catch {
    return false;
  }
}

/**
 * セルの値を文字列にする。旧 Palladio は文字列で保存するが、手で直したファイルの数値も受ける。
 * @param value - セルの値
 * @param where - 誤りの知らせに使う場所
 * @returns 文字列。値が無ければ空文字
 */
function cellText(value: unknown, where: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw ioError(TypeError, 'io.palladio.notString', { where });
}

/**
 * 項目を読む。
 * @param value - `fields` の要素
 * @param where - 誤りの知らせに使う場所
 * @returns 読む項目だけを持つ形
 */
function readField(value: unknown, where: string): Field {
  if (!isPlainObject(value) || typeof value.key !== 'string')
    throw ioError(TypeError, 'io.palladio.noKey', { where });
  return {
    key: value.key,
    type: typeof value.type === 'string' ? value.type : 'text',
    // 【なぜ】旧 Palladio は区切りが無いとき項目を持たないか、空文字にする。どちらも「区切りなし」。
    mvDelimiter: typeof value.mvDelimiter === 'string' ? value.mvDelimiter : '',
    hierDelimiter: typeof value.hierDelimiter === 'string' ? value.hierDelimiter : '',
    uniqueKey: value.uniqueKey === true,
  };
}

/**
 * 表を読む。行は項目の順の文字列の配列にする。
 * @param value - `files` の要素
 * @param index - `files` の中の位置
 * @returns 読む項目だけを持つ形
 */
function readFile(value: unknown, index: number): PFile {
  const where = `files[${String(index)}]`;
  if (!isPlainObject(value)) throw ioError(TypeError, 'io.palladio.notObject', { where });
  if (!Array.isArray(value.fields)) throw ioError(TypeError, 'io.palladio.noFields', { where });
  const fieldValues: unknown[] = value.fields;
  const fields = fieldValues.map((field, at) => readField(field, `${where}.fields[${String(at)}]`));
  const keys = new Set<string>();
  for (const field of fields) {
    if (keys.has(field.key))
      throw ioError(RangeError, 'io.palladio.duplicateField', { where, key: field.key });
    keys.add(field.key);
  }
  const data: unknown[] = Array.isArray(value.data) ? value.data : [];
  const rows = data.map((row, at) => {
    const rowWhere = `${where}.data[${String(at)}]`;
    if (!isPlainObject(row)) throw ioError(TypeError, 'io.palladio.notObject', { where: rowWhere });
    // 【なぜ】Object.hasOwn で自分の項目だけを読む。`__proto__` などの名前の項目でも、継承した値を拾わない。
    return fields.map((field) =>
      Object.hasOwn(row, field.key) ? cellText(row[field.key], `${rowWhere}.${field.key}`) : '',
    );
  });
  const id =
    typeof value.uniqueId === 'number'
      ? value.uniqueId
      : typeof value.id === 'number'
        ? value.id
        : index;
  return {
    id,
    name:
      typeof value.label === 'string' && value.label !== ''
        ? value.label
        : `file ${String(index + 1)}`,
    fields,
    rows,
    fromUrl: value.loadFromURL === true && typeof value.url === 'string' && value.url !== '',
  };
}

/**
 * 結び付けの片側（`{ file: { uniqueId }, field: { key } }`）を読む。
 * @param value - `source` または `lookup`
 * @param where - 誤りの知らせに使う場所
 * @returns 表の番号と項目名
 */
function readEnd(value: unknown, where: string): { file: number; field: string } {
  if (
    !isPlainObject(value) ||
    !isPlainObject(value.file) ||
    typeof value.file.uniqueId !== 'number' ||
    !isPlainObject(value.field) ||
    typeof value.field.key !== 'string'
  )
    throw ioError(TypeError, 'io.palladio.badEnd', { where });
  return { file: value.file.uniqueId, field: value.field.key };
}

/**
 * 結び付けを読む。
 * @param value - `links` の要素
 * @param index - `links` の中の位置
 * @returns 元と参照先の表と項目
 */
function readLink(value: unknown, index: number): Link {
  const where = `links[${String(index)}]`;
  if (!isPlainObject(value)) throw ioError(TypeError, 'io.palladio.notObject', { where });
  const source = readEnd(value.source, `${where}.source`);
  const lookup = readEnd(value.lookup, `${where}.lookup`);
  return {
    sourceFile: source.file,
    sourceField: source.field,
    lookupFile: lookup.file,
    lookupField: lookup.field,
  };
}

/**
 * 旧 Palladio の項目の型を、Relata の値の型の提案にする。`text` と `url` は推定に任せる。
 * @param field - 項目
 * @returns 値の型。推定に任せるなら undefined
 */
function valueType(field: Field): ValueType | undefined {
  if (field.type === 'number') return 'number';
  if (field.type === 'date') return 'date';
  return undefined;
}

/**
 * 緯度経度（`"35.1,-5.2"`）を 2 つに分ける。コンマが 1 つでない値は、両方の列にそのまま残す。
 *
 * 【なぜ】数としての検査はここでせず、読み込みの検査（座標の警告）に任せる。形の違う値を黙って欠損に
 * せず、利用者に見せるため。`-.45` のように整数部を省いた値も、実際のファイルにある（D-28 の見本）。
 * @param cell - 緯度経度のセル
 * @returns 緯度と経度の文字列
 */
function splitLatLong(cell: string): [string, string] {
  if (cell.trim() === '') return ['', ''];
  const parts = cell.split(',');
  const [lat, lon] = parts;
  if (parts.length !== 2 || lat === undefined || lon === undefined) return [cell, cell];
  return [lat.trim(), lon.trim()];
}

/** 列を組み立てる途中の形。見出し、値、提案を同じ添字で持つ。 */
interface Builder {
  readonly headers: string[];
  readonly columns: string[][];
  readonly hints: PalladioColumnHint[];
}

/**
 * 空の組み立て途中の表を作る。
 * @returns 列の無い形
 */
function emptyBuilder(): Builder {
  return { headers: [], columns: [], hints: [] };
}

/**
 * 列を 1 つ足す。
 * @param builder - 足す先
 * @param header - 見出し
 * @param values - 行ごとの値
 * @param hint - 列の提案
 * @returns 足した列の位置
 */
function addColumn(
  builder: Builder,
  header: string,
  values: string[],
  hint: PalladioColumnHint,
): number {
  builder.headers.push(header);
  builder.columns.push(values);
  builder.hints.push(hint);
  return builder.headers.length - 1;
}

/**
 * 表の項目を列にして足す。緯度経度は 2 列に分ける（D-75）。
 * @param builder - 足す先
 * @param file - 項目を持つ表
 * @param rowsOf - 項目の位置から、行ごとの値を返す関数
 * @param roleOf - 項目ごとの用途（緯度経度の列には使わない）。undefined なら提案しない
 * @param attrRole - 位置に使わない緯度経度の列の用途
 * @param prefix - 見出しの前に付ける文字列
 * @param useLatLon - 最初の緯度経度を地図の位置（lat、lon）にするか
 */
function addFields(
  builder: Builder,
  file: PFile,
  rowsOf: (index: number) => string[],
  roleOf: (field: Field) => PalladioColumnRole | undefined,
  attrRole: PalladioColumnRole,
  prefix: string,
  useLatLon: boolean,
): void {
  let latLonUsed = !useLatLon;
  for (const [index, field] of file.fields.entries()) {
    const values = rowsOf(index);
    const header = prefix + field.key;
    if (field.type === 'latlong') {
      const pairs = values.map(splitLatLong);
      const roles: [PalladioColumnRole, PalladioColumnRole] = latLonUsed
        ? [attrRole, attrRole]
        : ['lat', 'lon'];
      latLonUsed = true;
      // 【なぜ】見出しは英語の lat、lon を添える。ウィザードの用途の推定（見出しの名前）にも合う。
      addColumn(
        builder,
        `${header} (lat)`,
        pairs.map((pair) => pair[0]),
        { role: roles[0], type: 'number' },
      );
      addColumn(
        builder,
        `${header} (lon)`,
        pairs.map((pair) => pair[1]),
        { role: roles[1], type: 'number' },
      );
      continue;
    }
    const role = roleOf(field);
    const type = valueType(field);
    addColumn(builder, header, values, {
      ...(role !== undefined && { role }),
      ...(type !== undefined && { type }),
      ...(field.mvDelimiter !== '' && { separator: field.mvDelimiter }),
    });
  }
}

/**
 * 組み立て途中の形を、行の配列の表にする。
 * @param name - 表の名前
 * @param builder - 列の形
 * @param rowCount - 行の数
 * @returns ウィザードに渡す表
 */
function toTable(name: string, builder: Builder, rowCount: number): PalladioTable {
  const rows: string[][] = [];
  for (let row = 0; row < rowCount; row++)
    rows.push(builder.columns.map((column) => column[row] ?? ''));
  return { name, table: { headers: builder.headers, rows, warnings: [] }, hints: builder.hints };
}

/**
 * 項目の値の列を取り出す。
 * @param file - 表
 * @param key - 項目名
 * @returns 行ごとの値。項目が無ければ空文字の列
 */
function columnOf(file: PFile, key: string): string[] {
  const index = file.fields.findIndex((field) => field.key === key);
  return file.rows.map((row) => (index < 0 ? '' : (row[index] ?? '')));
}

/**
 * 項目の値が空でなく、すべて異なるか。`uniqueKey` の印だけを信じず、中身で確かめる。
 * @param values - 値の列
 * @returns 一意なら true（行が無ければ false）
 */
function isUniqueColumn(values: readonly string[]): boolean {
  if (values.length === 0) return false;
  const seen = new Set<string>();
  for (const value of values) {
    if (value.trim() === '' || seen.has(value)) return false;
    seen.add(value);
  }
  return true;
}

/**
 * 参照先の表を引く Map を作る。値が重複していれば、旧 Palladio と同じく後の行で上書きせず、
 * 最初の行を使い、重複を `skipped` に記録する。
 *
 * 【なぜ】旧 Palladio の `d3.map().set` は後の行で上書きするが、どちらを採っても推測になる。
 * 一覧に出して利用者に知らせることを優先する（同名異人の可能性があるため）。
 * @param file - 参照先の表
 * @param key - 引く項目
 * @param skipped - 変換しなかったものの一覧（重複を足す）
 * @returns 値から行の位置への Map
 */
function lookupMap(file: PFile, key: string, skipped: PalladioSkipped[]): Map<string, number> {
  const map = new Map<string, number>();
  let duplicated = false;
  for (const [row, value] of columnOf(file, key).entries()) {
    if (map.has(value)) duplicated = true;
    else map.set(value, row);
  }
  if (duplicated) skipped.push({ kind: 'non-unique-lookup', file: file.name, field: key });
  return map;
}

/**
 * 旧 Palladio のプロジェクトファイルを、ウィザードに渡す表と列の提案に直す（FR-IN-11、D-75）。
 *
 * 手順:
 * 1. `files` と `links` を読み、形を検査する。
 * 2. 「元の表の 2 つの項目が、同じ参照先の表の同じ項目を引く」結び付けだけがあり、参照先の項目の値が
 *    一意なら、2 表（参照先の表 → ノードの表、元の表 → エッジの表）にする。参照先に、引く項目とは別の
 *    一意な項目（`Id` など）があれば、それをノードの ID にし、エッジの両端をその ID に書き換えた列を足す。
 * 3. それ以外は、旧 Palladio と同じ規則で中心の表を決め（結び付けの元になっている表）、結び付けた
 *    項目を「元の項目名: 参照先の項目名」の列として書き写した 1 表にする。
 * 4. 画面の設定、URL から読む表、使わなかった表と結び付けを `skipped` に集める。
 *
 * 計算量: O(セルの数)。参照は Map で平均 O(1)。
 *
 * 【歴史の事情】人名で参照する表（関係の表の From・To が人名）は、同名異人がいると引き違える。
 * 参照先の項目の値が一意でないときは 2 表にせず、1 表にして警告に出す。
 * @param value - JSON として解析した旧 Palladio のファイル
 * @returns ウィザードに渡す表と、変換しなかったものの一覧。形が不正なら TypeError または RangeError
 * @example
 * const result = convertPalladioProject(JSON.parse(text));
 * if (result.mode === 'pair') console.log(result.nodes.table.headers);
 */
export function convertPalladioProject(value: unknown): PalladioImport {
  if (!isPalladioProject(value) || !isPlainObject(value))
    throw ioError(TypeError, 'io.palladio.notPalladio');
  // 【なぜ】isPalladioProject で配列であることを確かめたが、型は unknown のままなので、ここで受け直す。
  const fileValues: unknown[] = Array.isArray(value.files) ? value.files : [];
  const linkValues: unknown[] = Array.isArray(value.links) ? value.links : [];
  const files = fileValues.map(readFile);
  const links = linkValues.map(readLink);
  const skipped: PalladioSkipped[] = [];
  const byId = new Map<number, PFile>();
  for (const file of files) {
    if (byId.has(file.id))
      throw ioError(RangeError, 'io.palladio.duplicateTable', { id: String(file.id) });
    byId.set(file.id, file);
  }
  for (const link of links) {
    const source = byId.get(link.sourceFile);
    const lookup = byId.get(link.lookupFile);
    if (source === undefined || lookup === undefined)
      throw ioError(RangeError, 'io.palladio.linkTableMissing');
    if (!source.fields.some((field) => field.key === link.sourceField))
      throw ioError(RangeError, 'io.palladio.linkFieldMissing', { key: link.sourceField });
    if (!lookup.fields.some((field) => field.key === link.lookupField))
      throw ioError(RangeError, 'io.palladio.linkFieldMissing', { key: link.lookupField });
  }
  const usable = files.filter((file) => {
    if (!file.fromUrl) return true;
    skipped.push({ kind: 'url-file', file: file.name });
    return false;
  });
  if (usable.length === 0) throw ioError(RangeError, 'io.palladio.noTables');
  for (const file of usable)
    for (const field of file.fields)
      if (field.hierDelimiter !== '')
        skipped.push({ kind: 'hierarchy', file: file.name, field: field.key });
  collectViews(value, skipped);
  const title = metadataTitle(value, skipped);
  const usableIds = new Set(usable.map((file) => file.id));
  const validLinks = links.filter(
    (link) => usableIds.has(link.sourceFile) && usableIds.has(link.lookupFile),
  );
  const pair = pairOf(validLinks, byId);
  if (pair !== null) {
    const result = buildPair(pair.edges, pair.nodes, pair.links, skipped);
    for (const file of usable)
      if (file !== pair.edges && file !== pair.nodes)
        skipped.push({ kind: 'unlinked-file', file: file.name });
    for (const link of links)
      if (!pair.links.includes(link))
        skipped.push({
          kind: 'unused-link',
          file: nameOf(byId, link.sourceFile),
          field: link.sourceField,
        });
    return { mode: 'pair', title, ...result, skipped };
  }
  // 中心の表: 旧 Palladio と同じく、結び付けの参照先になっている間は、その元の表へ移る（data.js の process）。
  let central: PFile | undefined = usable[0];
  for (const link of validLinks)
    if (central === undefined || central.id === link.lookupFile)
      central = byId.get(link.sourceFile);
  if (central === undefined) throw ioError(RangeError, 'io.palladio.noTables');
  const centralLinks = validLinks.filter((link) => link.sourceFile === central.id);
  const table = buildSingle(central, centralLinks, byId, value, skipped);
  const used = new Set([central.id, ...centralLinks.map((link) => link.lookupFile)]);
  for (const file of usable)
    if (!used.has(file.id)) skipped.push({ kind: 'unlinked-file', file: file.name });
  for (const link of links)
    if (!centralLinks.includes(link))
      skipped.push({
        kind: 'unused-link',
        file: nameOf(byId, link.sourceFile),
        field: link.sourceField,
      });
  return { mode: 'single', title, table, skipped };
}

/**
 * 表の名前を引く。
 * @param byId - 番号から表への Map
 * @param id - 表の番号
 * @returns 名前。表が無ければ番号の文字列
 */
function nameOf(byId: ReadonlyMap<number, PFile>, id: number): string {
  return byId.get(id)?.name ?? String(id);
}

/**
 * 画面の設定の種類を集める。同じ種類が複数あっても 1 度だけ挙げる。
 * @param value - ファイル全体
 * @param skipped - 変換しなかったものの一覧（種類を足す）
 */
function collectViews(value: Record<string, unknown>, skipped: PalladioSkipped[]): void {
  const names = new Set<string>();
  const vis: unknown[] = Array.isArray(value.vis) ? value.vis : [];
  for (const entry of vis)
    if (isPlainObject(entry) && typeof entry.type === 'string') names.add(entry.type);
  for (const name of names) skipped.push({ kind: 'view', name });
}

/**
 * 題名を取り出し、題名以外の説明があれば `skipped` に記録する。
 * @param value - ファイル全体
 * @param skipped - 変換しなかったものの一覧
 * @returns 題名。無ければ空文字
 */
function metadataTitle(value: Record<string, unknown>, skipped: PalladioSkipped[]): string {
  if (!isPlainObject(value.metadata)) return '';
  const metadata = value.metadata;
  for (const name of ['author', 'date', 'description'])
    if (typeof metadata[name] === 'string' && metadata[name] !== '')
      skipped.push({ kind: 'metadata', name });
  return typeof metadata.title === 'string' ? metadata.title : '';
}

/**
 * 2 表にできる結び付けを探す。条件: 結び付けがちょうど 2 つ、元の表が同じで項目が異なり、
 * 参照先の表と項目が同じ（元の表とは別の表）、参照先の項目の値が空でなく一意。
 * @param links - 読める表どうしの結び付け
 * @param byId - 番号から表への Map
 * @returns エッジの表、ノードの表、使う結び付け。2 表にできなければ null
 */
function pairOf(
  links: readonly Link[],
  byId: ReadonlyMap<number, PFile>,
): { edges: PFile; nodes: PFile; links: readonly Link[] } | null {
  const [first, second] = links;
  if (links.length !== 2 || first === undefined || second === undefined) return null;
  if (
    first.sourceFile !== second.sourceFile ||
    first.sourceField === second.sourceField ||
    first.lookupFile !== second.lookupFile ||
    first.lookupField !== second.lookupField ||
    first.sourceFile === first.lookupFile
  )
    return null;
  const edges = byId.get(first.sourceFile);
  const nodes = byId.get(first.lookupFile);
  if (edges === undefined || nodes === undefined) return null;
  if (!isUniqueColumn(columnOf(nodes, first.lookupField))) return null;
  return { edges, nodes, links: [first, second] };
}

/**
 * 2 表を作る。ノード ID の列を選び、エッジの両端をその ID に直した列を足す。
 * @param edgeFile - 関係の表（結び付けの元）
 * @param nodeFile - 人物などの表（参照先）
 * @param links - 使う 2 つの結び付け
 * @param skipped - 変換しなかったものの一覧
 * @returns ノードの表とエッジの表
 */
function buildPair(
  edgeFile: PFile,
  nodeFile: PFile,
  links: readonly Link[],
  skipped: PalladioSkipped[],
): { nodes: PalladioTable; edges: PalladioTable } {
  const lookupKey = links[0]?.lookupField ?? '';
  // 【なぜ】引く項目（人名など）とは別に一意な項目（Id など）があれば、それを ID にする。
  //   元の ID を保つと、Relata の他の書き出しや注記と照らし合わせやすい（buildSample と同じ考え）。
  const idField =
    nodeFile.fields.find(
      (field) =>
        field.key !== lookupKey &&
        field.type !== 'latlong' &&
        field.uniqueKey &&
        isUniqueColumn(columnOf(nodeFile, field.key)),
    ) ?? nodeFile.fields.find((field) => field.key === lookupKey);
  const idKey = idField?.key ?? lookupKey;
  const nodes = emptyBuilder();
  addFields(
    nodes,
    nodeFile,
    (index) => nodeFile.rows.map((row) => row[index] ?? ''),
    // 【なぜ】その他の項目は用途を提案しない。ウィザードが見出しから推定する（Type → ノードの型など）。
    (field) => (field.key === idKey ? 'id' : field.key === lookupKey ? 'label' : undefined),
    'attr',
    '',
    true,
  );
  if (idKey === lookupKey) {
    // 引く項目を ID にするときは、同じ値をラベルにも使う。
    const index = nodes.headers.indexOf(lookupKey);
    const column = nodes.columns[index];
    if (index >= 0 && column !== undefined)
      addColumn(nodes, `${lookupKey} (label)`, [...column], { role: 'label' });
  }
  const map = lookupMap(nodeFile, lookupKey, skipped);
  const ids = columnOf(nodeFile, idKey);
  const edges = emptyBuilder();
  const linkFields = links.map((link) => link.sourceField);
  const edgeIdField = edgeFile.fields.find(
    (field) =>
      !linkFields.includes(field.key) &&
      field.type !== 'latlong' &&
      field.uniqueKey &&
      isUniqueColumn(columnOf(edgeFile, field.key)),
  );
  addFields(
    edges,
    edgeFile,
    (index) => edgeFile.rows.map((row) => row[index] ?? ''),
    (field) =>
      field.key === edgeIdField?.key
        ? 'id'
        : linkFields.includes(field.key)
          ? idKey === lookupKey
            ? field.key === linkFields[0]
              ? 'source'
              : 'target'
            : 'ignore'
          : undefined,
    'attr',
    '',
    false,
  );
  if (idKey !== lookupKey) {
    for (const [position, field] of linkFields.entries()) {
      // 【なぜ】見つからない名前は書き換えずに残す。ウィザードの検査で「参照先のないノード」として示すため。
      const values = columnOf(edgeFile, field).map((name) => {
        const row = map.get(name);
        return row === undefined ? name : (ids[row] ?? name);
      });
      addColumn(edges, `${field} (${idKey})`, values, {
        role: position === 0 ? 'source' : 'target',
      });
    }
  }
  return {
    nodes: toTable(nodeFile.name, nodes, nodeFile.rows.length),
    edges: toTable(edgeFile.name, edges, edgeFile.rows.length),
  };
}

/**
 * 旧 Palladio のグラフの設定から、始点と終点の項目名を読む。
 * @param value - ファイル全体
 * @returns 始点と終点の項目名。読めない側は持たない
 */
function graphDimensions(value: Record<string, unknown>): { source?: string; target?: string } {
  const vis: unknown[] = Array.isArray(value.vis) ? value.vis : [];
  for (const entry of vis) {
    if (!isPlainObject(entry) || entry.type !== 'graphView' || !isPlainObject(entry.importJson))
      continue;
    const json = entry.importJson;
    return {
      ...(typeof json.sourceDimension === 'string' && { source: json.sourceDimension }),
      ...(typeof json.targetDimension === 'string' && { target: json.targetDimension }),
    };
  }
  return {};
}

/**
 * 1 表を作る。結び付けた参照先の項目を「元の項目名: 参照先の項目名」の列として書き写す。
 * @param central - 中心の表
 * @param links - 中心の表から出る結び付け
 * @param byId - 番号から表への Map
 * @param value - ファイル全体（グラフの設定を読む）
 * @param skipped - 変換しなかったものの一覧
 * @returns ウィザードに渡す 1 表
 */
function buildSingle(
  central: PFile,
  links: readonly Link[],
  byId: ReadonlyMap<number, PFile>,
  value: Record<string, unknown>,
  skipped: PalladioSkipped[],
): PalladioTable {
  const dims = graphDimensions(value);
  const builder = emptyBuilder();
  // 【なぜ】始点・終点は、旧 Palladio のグラフで選んでいた項目を使う。無ければ見出しの推定（From、To）に任せる。
  const endpointRole = (key: string): PalladioColumnRole | undefined =>
    key === dims.source ? 'source' : key === dims.target ? 'target' : undefined;
  for (const [index, field] of central.fields.entries()) {
    const values = central.rows.map((row) => row[index] ?? '');
    if (field.type === 'latlong') {
      addFields(
        builder,
        { ...central, fields: [field] },
        () => values,
        () => 'edgeAttr',
        'edgeAttr',
        '',
        false,
      );
      continue;
    }
    const role = endpointRole(field.key);
    const type = valueType(field);
    addColumn(builder, field.key, values, {
      ...(role !== undefined && { role }),
      ...(type !== undefined && { type }),
      ...(field.mvDelimiter !== '' && { separator: field.mvDelimiter }),
    });
  }
  for (const link of links) {
    const lookup = byId.get(link.lookupFile);
    if (lookup === undefined) continue;
    const map = lookupMap(lookup, link.lookupField, skipped);
    const keys = columnOf(central, link.sourceField);
    const role: PalladioColumnRole =
      link.sourceField === dims.source
        ? 'sourceAttr'
        : link.sourceField === dims.target
          ? 'targetAttr'
          : 'edgeAttr';
    const fields = lookup.fields.filter((field) => field.key !== link.lookupField);
    addFields(
      builder,
      { ...lookup, fields },
      (index) => {
        const picked = fields[index];
        const column = picked === undefined ? -1 : lookup.fields.indexOf(picked);
        // 【なぜ】旧 Palladio と同じく、参照先が見つからない行は空にする（data.js の doLookup）。
        return keys.map((key) => {
          const row = map.get(key);
          return row === undefined ? '' : (lookup.rows[row]?.[column] ?? '');
        });
      },
      () => role,
      role,
      `${link.sourceField}: `,
      false,
    );
  }
  return toTable(central.name, builder, central.rows.length);
}
