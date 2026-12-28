import type { StoreApi } from 'zustand/vanilla';
import { parseProject, serializeProject } from '../io/project';
import { selectFilterState, takeSnapshot } from '../state';
import type { DataState, FilterStoreState, PreviousAutosave, UiState } from '../state';
import { loadProjectText } from '../views/projectLoad';
import type { ProjectLoadTargets } from '../views/projectLoad';

/** 自動保存の保存先。本番は IndexedDB、テストでは偽物。 */
export interface AutosaveStorage {
  /** 保存してある文字列。無ければ null。使えない環境では reject。 */
  readonly load: () => Promise<string | null>;
  /**
   * 保存する。保存先の今の中身が空か `expected` と同じときだけ上書きする。
   *
   * 【なぜ】「読んで確かめる」と「書く」を別々に行うと、その間に別のタブが保存した作業を上書きしうる。
   * 比べることと書くことを、保存先の中で切り離せない 1 つの操作にする（PR #102 のレビュー）。
   *
   * @param text - 保存する文字列
   * @param expected - 呼ぶ側が確かめた、保存先の中身（空だったなら null）
   * @returns 保存したら true、中身が違っていて書かなかったら false
   */
  readonly save: (text: string, expected: string | null) => Promise<boolean>;
  /**
   * 消す。`expected` を渡すと、保存先の今の中身が同じときだけ消す（理由は `save` と同じ）。
   *
   * @param expected - 呼ぶ側が確かめた、保存先の中身。省略すると、中身によらず消す
   * @returns 消したら（または、すでに空なら）true、中身が違っていて残したら false
   */
  readonly clear: (expected?: string) => Promise<boolean>;
}

/** 自動保存の待ち時間（ミリ秒。FR-PJ-02、§10）。 */
export const AUTOSAVE_DELAY_MS = 1000;

/**
 * 自動保存の問題の種類（D-33 (4)、(6)）。種類ごとに、利用者へ一度だけ知らせる。
 */
export type AutosaveProblem =
  /** 保存先が使えない（IndexedDB が無い、開けない、今の中身を読めない）。 */
  | 'unavailable'
  /** 容量が足りない。 */
  | 'quota'
  /** 保存する文字列を作れなかった。 */
  | 'serialize'
  /** 保存してあったものがこのアプリより新しい版なので、自動保存を止めた。 */
  | 'stopped'
  /** 別のタブが後から自動保存したので、このタブの自動保存を止めた（上書きしない）。 */
  | 'conflict'
  /** プロジェクトを閉じたときに残した保存を、別のタブがまだ使っているので、上書きを見合わせている（D-89）。 */
  | 'waiting'
  /** 起動時に確かめられなかった前回の保存が見つかったので、利用者が選ぶまで上書きを見合わせている（D-95）。 */
  | 'found';

/** createAutosave の部品。 */
export interface AutosaveDeps {
  readonly targets: ProjectLoadTargets;
  readonly storage: AutosaveStorage;
  /** 保存日時（ISO 8601）を返す。呼ぶ側が時計を渡す。 */
  readonly now: () => string;
  /** 問題を知らせる。同じ種類は一度だけ呼ぶ。 */
  readonly onProblem: (problem: AutosaveProblem) => void;
  /** 同じアプリが別のタブでも開いているか（省略すると、開いていないとみなす）。 */
  readonly otherTabsOpen?: () => Promise<boolean>;
  /** 復元の進行表示に使う uiStore（省略すると出さない）。 */
  readonly ui?: StoreApi<UiState>;
  readonly delayMs?: number;
}

/** 自動保存の操作。 */
export interface Autosave {
  /**
   * 前回の保存があるかだけを調べる。読み込みはしない（スタート画面の「前回の続き」のため。D-95）。
   *
   * 復元しないまま次のデータを保存するときの守り（別のタブの作業、より新しい版の保存を上書きしない）も、
   * ここで見た中身を基準に働く。
   *
   * @returns あれば 'found'、無ければ 'none'。読めなければ、問題を知らせて 'unknown'
   */
  readonly inspect: () => Promise<PreviousAutosave>;
  /**
   * 前回の保存があれば読み込む。失敗してもアプリを止めない。
   * 読み取りが戻った時点で、すでにデータが入っていたら（利用者が先にファイルを開いたら）適用しない。
   */
  readonly restore: () => Promise<void>;
  /** 見合わせていた上書きを、利用者の選択で行う（問題 'found' への答え。D-95）。 */
  readonly overwrite: () => Promise<void>;
  /** 変更の見張りを始める。最初から張ってよい（復元の適用中の変更は無視する）。返す関数で止める。 */
  readonly start: () => () => void;
  /** 待っている保存があれば、今すぐ行う（タブを閉じる前など）。 */
  readonly flush: () => Promise<void>;
  /**
   * 保存してあるものを消す。進行中の保存の完了を待ってから消す。
   *
   * @returns 消せたら true、失敗したら false（呼ぶ側が毎回知らせる）
   */
  readonly clear: () => Promise<boolean>;
  /**
   * プロジェクトを閉じた後に、その自動保存を消す（D-33 (9)、D-89）。
   *
   * {@link clear} と違い、別のタブが使っているかもしれない保存や、より新しい版の保存は消さない。
   *
   * @returns 結果（{@link DiscardResult}）
   */
  readonly discard: () => Promise<DiscardResult>;
}

/**
 * {@link Autosave.discard} の結果。
 *
 * - `done`: 消した、または消すものが無かった
 * - `kept`: 別のタブが使っているので残した
 * - `failed`: 消せなかった
 */
export type DiscardResult = 'done' | 'kept' | 'failed';

/**
 * 保存の失敗を種類に分ける。
 *
 * @param e - 投げられた値
 * @returns 容量の不足なら 'quota'、それ以外は 'unavailable'
 */
function classify(e: unknown): AutosaveProblem {
  // 【TS】`instanceof` で型を絞ってから `name` を読む。`DOMException` はブラウザ（と Node）が持つ例外の型。
  return typeof DOMException !== 'undefined' &&
    e instanceof DOMException &&
    e.name === 'QuotaExceededError'
    ? 'quota'
    : 'unavailable';
}

/**
 * 自動保存を作る（FR-PJ-02）。データ・読み込みの設定・フィルタが変わってから 1 秒後に保存する。
 *
 * 【なぜ】変化のたびにタイマーを張り直す（デバウンス）。フィルタを続けて操作している間は書かず、
 * 手が止まってから 1 回だけ書く。データが無いとき（起動直後など）は何も書かない
 * （前回の保存を空の状態で上書きしないため）。
 *
 * @param deps - 出力先、保存先、時計、通知
 * @returns 自動保存の操作
 */
export function createAutosave(deps: AutosaveDeps): Autosave {
  const delay = deps.delayMs ?? AUTOSAVE_DELAY_MS;
  const { data, filter } = deps.targets;
  // 【TS】`ReturnType<typeof setTimeout>` は「setTimeout が返す型」。ブラウザでは数、Node では別の型になるので、
  //       型を直に書かず、関数の戻り値の型から導く。
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inflight: Promise<void> | undefined;
  let stopped = false;
  let applying = false;
  const told = new Set<AutosaveProblem>();
  // 【なぜ】このタブが最後に見た保存の中身（復元で読んだもの、このタブが書いたもの）。undefined は「まだ
  //   知らない」（読んでいる途中、読めなかったとき）で、そのときは読めるまで書かない。書く前に保存先を読み、ここと違えば、
  //   別のタブが後から保存したとみなして上書きしない（2026-12-12 のレビュー C-01、利用者の決定）。
  //   以前は「最後に変更したタブのものだけが残る」と知らせるだけで、別のタブの作業を黙って上書きした。
  let lastSeen: string | null | undefined;
  // 【なぜ】閉じたときに、別のタブのために残した保存か。中身は lastSeen と同じなので、上の照合だけでは
  //   「自分の保存」とみなされ、次のデータで上書きしてしまう（PR #93 の再レビュー）。
  let keptForOthers = false;
  // 【なぜ】起動時に見つけたが、利用者が「前回の続き」を選ばず、まだ復元していない保存か（D-95）。復元して
  //   いないので、より新しい版の保存かどうかも、別のタブの作業かどうかも、まだ確かめていない。
  let unrestored = false;
  // 【なぜ】起動時には読めず、保存の直前の読み直しで初めて見つかった保存か。利用者は、前回の保存があることも、
  //   上書きされることもまだ知らされていないので、選ぶまで上書きしない（PR #102 のレビュー）。
  let undecided = false;
  // 【なぜ】起動時の読み取りが終わる前に保存が始まることがある（読み取りが遅い間に利用者がデータを開いた
  //   とき）。その保存は、読み取りの結果を待ってから、何を上書きするのかを確かめる（PR #102 のレビュー）。
  let firstRead: Promise<string | null> | undefined;
  const othersOpen = async (): Promise<boolean> => (await deps.otherTabsOpen?.()) ?? false;
  const isStopped = (): boolean => stopped;

  // 保存先を読み、その中身を照合の基準として覚える。まだ復元していないので、前回の保存として守る。
  const readBaseline = (): Promise<string | null> => {
    const reading = deps.storage.load().then((text) => {
      lastSeen = text;
      unrestored = text !== null;
      return text;
    });
    firstRead = reading;
    return reading;
  };

  // 【なぜ】失敗は黙らせない。ただし毎回知らせると邪魔なので、種類ごとに一度だけ。動作は続ける。
  //   保存に成功したら覚えを消す。いったん直った後にまた失敗したら、もう一度知らせる
  //   （一度知らせた種類を黙らせ続けると、新しい失敗に気づけない。2026-12-12 のレビュー H-02）。
  const problem = (p: AutosaveProblem): void => {
    if (told.has(p)) return;
    told.add(p);
    deps.onProblem(p);
  };

  // 別のタブが後から保存していたので、このタブの自動保存を止める。
  // 【なぜ】以後このタブは書かない。書き直せば、別のタブの作業を消してしまう。
  //   このタブの作業は「保存」でファイルに残してもらう。待っている保存も捨てる。
  const stopForConflict = (): void => {
    stopped = true;
    clearTimeout(timer);
    timer = undefined;
    problem('conflict');
  };

  const write = async (): Promise<void> => {
    // 起動時の読み取りが続いていれば待つ。失敗は、下で読み直すので、ここでは見送る。
    await firstRead?.catch(() => null);
    if (isStopped()) return;
    const snapshot = takeSnapshot(data, filter, {
      ...(deps.targets.graph === undefined ? {} : { graph: deps.targets.graph }),
      ...(deps.targets.workspace === undefined ? {} : { workspace: deps.targets.workspace }),
      ...(deps.targets.display === undefined ? {} : { display: deps.targets.display }),
      ...(deps.targets.timeline === undefined ? {} : { timeline: deps.targets.timeline }),
      ...(deps.targets.time === undefined ? {} : { time: deps.targets.time }),
      ...(deps.targets.map === undefined ? {} : { map: deps.targets.map }),
      ...(deps.targets.metrics === undefined ? {} : { metrics: deps.targets.metrics }),
    });
    if (snapshot === null) return;
    let text: string;
    try {
      text = serializeProject(snapshot, deps.now());
    } catch {
      problem('serialize');
      return;
    }
    // 上書きする前に、保存先の今の中身を確かめる。
    // 【なぜ】読めないときは書かない。中身が分からないまま書くと、別のタブの作業や、より新しい版の保存を
    //   消しうる。知らせておき、次の変更でまた確かめる（PR #102 のレビュー）。
    let current: string | null;
    try {
      if (lastSeen === undefined) {
        current = await readBaseline();
        undecided = current !== null;
      } else {
        current = await deps.storage.load();
      }
    } catch (e) {
      problem(classify(e));
      return;
    }
    // 【なぜ】関数を通して読む。await の間に変わりうる値を、TypeScript が「false のまま」と誤って絞り込むため。
    if (isStopped()) return;
    // 保存先が空（消した後）なら、照合せずに書いてよい。
    if (current !== null) {
      if (current !== lastSeen) {
        stopForConflict();
        return;
      }
      // 【なぜ】残した保存と、まだ復元していない保存は、別のタブが開いている間は上書きしない。自動保存は
      //   止めずに見合わせるだけにし、別のタブが閉じた後の次の変更から、また保存する。
      if ((keptForOthers || unrestored) && (await othersOpen())) {
        problem('waiting');
        return;
      }
      if (isStopped()) return;
      // 【なぜ】復元していれば、新しい版の保存はそのときに見つかって止まる（D-33 (6)）。復元していない保存は、
      //   上書きする直前にここで確かめる。起動のたびに大きな保存を解析しないよう、必要になるまで待つ。
      if (unrestored) {
        const previous = parseProject(current);
        if (!previous.ok && previous.kind === 'newer-version') {
          stopped = true;
          clearTimeout(timer);
          timer = undefined;
          problem('stopped');
          return;
        }
      }
      if (undecided) {
        problem('found');
        return;
      }
    }
    try {
      // 【なぜ】確かめた後に別のタブが保存していたら、書かれずに false が返る。
      if (!(await deps.storage.save(text, current))) {
        stopForConflict();
        return;
      }
      lastSeen = text;
      keptForOthers = false;
      unrestored = false;
      undecided = false;
      told.clear();
    } catch (e) {
      problem(classify(e));
    }
  };

  // 保存を始め、進行中の保存として覚えておく。終わったら（次の保存が始まっていなければ）忘れる。
  // 【なぜ】`clear` が進行中の保存の完了を待つため。タイマーからも flush からも、ここを通す。
  const startWrite = (): Promise<void> => {
    // 【なぜ】前の保存が終わってから始める。並べて走らせると、後の保存は、前の保存が書いた自分の中身を
    //   「別のタブが書いたもの」と取り違える。
    const p = inflight === undefined ? write() : inflight.then(write, write);
    inflight = p;
    void p.finally(() => {
      if (inflight === p) inflight = undefined;
    });
    return p;
  };

  const schedule = (): void => {
    if (stopped || applying) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void startWrite();
    }, delay);
  };

  return {
    inspect: async () => {
      try {
        return (await readBaseline()) === null ? 'none' : 'found';
      } catch {
        problem('unavailable');
        return 'unknown';
      }
    },
    restore: async () => {
      const before = data.getState().dataset;
      // 利用者が選び直した復元（問題 'found' への答え）で読めなければ、もう一度知らせる。
      told.delete('unavailable');
      told.delete('found');
      const taskId = deps.ui?.getState().startTask({ key: 'project.task.restore' });
      try {
        let text: string | null;
        try {
          // 保存先の今の中身を覚える（適用しないときも。照合の基準にする）。
          text = await readBaseline();
        } catch {
          problem('unavailable');
          return;
        }
        if (text === null) return;
        // 【なぜ】読み取りの間に利用者がファイルを開いていたら、その作業を優先する（D-33 (2)）。
        if (data.getState().dataset !== before) return;
        // 【なぜ】復元の適用が「変更」として保存し直されないよう、適用の間だけ見張りを無視する。
        applying = true;
        unrestored = false;
        undecided = false;
        try {
          // 通常の読み込みと同じ道を通す。壊れた保存は失敗として知らせるだけで、アプリは止まらない。
          const result = loadProjectText(text, 'autosave', deps.targets);
          if (!result.ok && result.kind === 'newer-version') {
            // 【なぜ】新しい版の保存を、古いアプリが上書きして壊さないため（D-33 (6)）。
            stopped = true;
            problem('stopped');
          }
        } finally {
          applying = false;
        }
      } finally {
        if (taskId !== undefined) deps.ui?.getState().endTask(taskId);
      }
    },
    overwrite: async () => {
      undecided = false;
      await startWrite();
    },
    start: () => {
      const unsubData = data.subscribe((s: DataState, prev: DataState) => {
        // 【なぜ】前の知らせは、次のデータを読み込むと画面から消える。自動保存を見合わせている間は、データが
        //   替わるたびに知らせ直さないと、保存されていないことに気づけない（PR #93 の 3 回目のレビュー）。
        if (s.dataset !== prev.dataset) {
          told.delete('waiting');
          told.delete('found');
        }
        if (s.dataset !== prev.dataset || s.importSettings !== prev.importSettings) schedule();
      });
      const unsubFilter = filter.subscribe((s: FilterStoreState, prev: FilterStoreState) => {
        if (selectFilterState(s) !== selectFilterState(prev)) schedule();
      });
      const unsubGraph = deps.targets.graph?.subscribe((s, prev) => {
        if (s.view !== prev.view) schedule();
      });
      const unsubWorkspace = deps.targets.workspace?.subscribe((s, prev) => {
        if (s.table !== prev.table || s.workspace !== prev.workspace) schedule();
      });
      const unsubTimeline = deps.targets.timeline?.subscribe((s, prev) => {
        if (s.timeline !== prev.timeline) schedule();
      });
      const unsubTime = deps.targets.time?.subscribe((s, prev) => {
        // 【なぜ】再生中は 1 コマごとに時刻が変わる。そのたびに保存の予約を取り直さず、止まったとき
        //   （一時停止、終わりへの到達）に 1 度だけ予約する。再生中かどうか自体は保存しない。
        if (s.playing) return;
        if (
          prev.playing ||
          s.at !== prev.at ||
          s.mode !== prev.mode ||
          s.windowYears !== prev.windowYears ||
          s.speed !== prev.speed
        )
          schedule();
      });
      const unsubMap = deps.targets.map?.subscribe((s, prev) => {
        if (s.map !== prev.map || s.geoSource !== prev.geoSource) schedule();
      });
      const unsubDisplay = deps.targets.display?.subscribe((s, prev) => {
        if (s.calendar !== prev.calendar) schedule();
      });
      const unsubMetrics = deps.targets.metrics?.subscribe((s, prev) => {
        if (s.settings !== prev.settings) schedule();
      });
      return () => {
        unsubWorkspace?.();
        unsubMap?.();
        unsubDisplay?.();
        unsubMetrics?.();
        unsubTimeline?.();
        unsubTime?.();
        unsubGraph?.();
        unsubData();
        unsubFilter();
        if (timer !== undefined) clearTimeout(timer);
        timer = undefined;
      };
    },
    flush: async () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = undefined;
      await startWrite();
    },
    clear: async () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      // 【なぜ】進行中の保存が消した後に書き込むと、「消した」のに残る。完了を待ってから消す（D-33 (4)）。
      //       待っている間に次の保存が始まることがある（待ちの間の変更、flush）。最初の 1 つだけを
      //       待つと、その次の保存が消した後に終わって残るので、進行中の保存が無くなるまで待つ。
      while (inflight !== undefined) {
        await inflight;
      }
      try {
        await deps.storage.clear();
        lastSeen = null;
        unrestored = false;
        undecided = false;
        return true;
      } catch {
        return false;
      }
    },
    discard: async () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      // 閉じる前に始まっていた保存が、消した後に書き込まないよう、終わるのを待つ。
      while (inflight !== undefined) {
        await inflight;
      }
      // 【なぜ】止まっているときの保存先は、別のタブの作業か、より新しい版の保存。どちらも消さない。
      //   止まったことは、止まったときに知らせてある。
      if (isStopped()) return 'done';
      let current: string | null;
      try {
        current = await deps.storage.load();
      } catch {
        // 読めない保存先からは、次に開いたときも復元されない（使えないことは、すでに知らせてある）。
        return 'done';
      }
      if (current === null) return 'done';
      // 【なぜ】最後に見た中身と違えば、別のタブが後から保存した作業なので残す（C-01 と同じ規則）。
      if (current !== lastSeen) return 'kept';
      // 【なぜ】中身が同じでも、別のタブが開いていれば残す。2 つめのタブは起動時に 1 つめの保存を復元するので、
      //   両方のタブの「最後に見た中身」が同じになる。片方で閉じて消すと、もう片方の作業が、
      //   再読み込みで戻らなくなる（PR #93 のレビュー）。
      if (await othersOpen()) {
        keptForOthers = true;
        return 'kept';
      }
      // 【なぜ】まだ復元も上書きもしていない前回の保存は、いま閉じたプロジェクトのものではないので残す（D-95）。
      if (unrestored) return 'done';
      // 【なぜ】待っている間に次のデータを開いていたら消さない。1 秒後の保存が上書きする。
      if (data.getState().dataset !== null) return 'done';
      try {
        // 【なぜ】別のタブの有無を調べている間に、そのタブが保存して閉じていたら残す。
        if (!(await deps.storage.clear(current))) return 'kept';
        lastSeen = null;
        return 'done';
      } catch {
        return 'failed';
      }
    },
  };
}
