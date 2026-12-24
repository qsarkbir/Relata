/** BroadcastChannel の、使う部分だけの型（テストで偽物に替えられる）。 */
export interface TabChannel {
  postMessage: (message: unknown) => void;
  onmessage: ((event: MessageEvent) => void) | null;
  close: () => void;
}

/**
 * 同じアプリが別のタブでも開かれていることを検出する（D-33 (5)）。
 *
 * 開いたときに 'hello' を送り、'hello' を受けたら 'present' を返す。どちらかを受けたら `onOtherTab` を呼ぶ。
 * 【なぜ】自動保存は 1 つの場所に書くので、別のタブの保存で上書きされることを知らせるため。
 * データは送らない（合図だけ。NFR-02）。
 *
 * @param create - チャンネルを作る関数。`BroadcastChannel` が無い環境では undefined を返す
 * @param onOtherTab - 別のタブを見つけたとき（何度でも呼ばれうる）
 * @returns 止める関数
 */
export function watchOtherTabs(
  create: (name: string) => TabChannel | undefined,
  onOtherTab: () => void,
): () => void {
  let channel: TabChannel | undefined;
  try {
    channel = create('relata-tabs');
  } catch {
    channel = undefined;
  }
  if (channel === undefined) return () => undefined;
  const ch = channel;
  ch.onmessage = (event) => {
    if (event.data === 'hello') ch.postMessage('present');
    if (event.data === 'hello' || event.data === 'present') onOtherTab();
  };
  ch.postMessage('hello');
  return () => {
    ch.close();
  };
}

/** {@link createTabPresence} が使う Web Locks の部分だけの型（テストで偽物に替えられる）。 */
export interface TabLocks {
  request: (
    name: string,
    options: { mode: 'shared' },
    callback: () => Promise<void>,
  ) => Promise<unknown>;
  query: () => Promise<{ held?: readonly { name?: string }[] }>;
}

/** ほかのタブの有無。 */
export interface TabPresence {
  /** 今、同じアプリが別のタブでも開いているか。 */
  readonly othersOpen: () => Promise<boolean>;
  /** 別のタブを見つけたことを覚える（{@link watchOtherTabs} から呼ぶ。Web Locks が使えないときの判断に使う）。 */
  readonly noteOther: () => void;
}

const TAB_LOCK = 'relata-open-tab';

/**
 * 「このタブが開いている」という印を置き、ほかのタブが今も開いているかを調べられるようにする（D-89）。
 *
 * 【なぜ】{@link watchOtherTabs} の合図では、見つけたタブがその後に閉じたことが分からない。Web Locks の共有の
 * ロックをタブごとに 1 つ持つと、タブを閉じたり落ちたりしたときにブラウザが外すので、数えるだけで済む。
 * 使えない環境では、一度でも別のタブを見つけていれば、開いているとみなす（自動保存を残す側に倒す）。
 *
 * @param locks - `navigator.locks`。無い環境では undefined
 * @returns ほかのタブの有無
 */
export function createTabPresence(locks: TabLocks | undefined): TabPresence {
  let seen = false;
  let holding = false;
  // 終わらない Promise を返すと、タブが閉じるまでロックを持ち続ける。
  const hold = (): Promise<void> => {
    holding = true;
    return new Promise<void>(() => undefined);
  };
  // 【なぜ】失敗しても、上の「見つけたか」で判断できるので、知らせずに続ける。
  locks?.request(TAB_LOCK, { mode: 'shared' }, hold).catch(() => undefined);
  return {
    noteOther: () => {
      seen = true;
    },
    othersOpen: async () => {
      if (locks === undefined || !holding) return seen;
      try {
        const { held = [] } = await locks.query();
        // 自分の分の 1 つを除いて、まだあれば別のタブ。
        return held.filter((lock) => lock.name === TAB_LOCK).length > 1;
      } catch {
        return seen;
      }
    },
  };
}
