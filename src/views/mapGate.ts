import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { Dataset } from '../core/model';

/**
 * 「利用者のタイルの地図を、開いた人が許すまで読まない」ための待ちの状態（一時的な UI 状態。保存しない）。
 *
 * 【なぜ】ファイルの作者が、地図のタブを開いた状態で保存し、背景に自分のサーバーのタイルを指定すると、
 * 開いただけで、開いた人の IP と時刻と表示範囲がそのサーバーに伝わる。ファイルを開いたとき、背景が
 * `custom` なら、地図を自動では読まず、ホスト名を見せて、開いた人が押したときだけ読む（D-51 補足）。
 * 自動保存の復元は、待ったまま（まだ許していない）で閉じたときだけ、もう一度待つ。待っているホスト名は
 * ブラウザに覚えておく（`GateMemory`）。以前は復元のときは待たず、許していないタイルを読んでいた
 * （2026-12-12 のレビュー H-01、利用者の決定）。
 */
export interface MapGateState {
  /** 待っているときの、タイルのホスト名と、そのデータ。無ければ null。データが替われば無効（`held` を使う）。 */
  readonly hold: { readonly host: string; readonly dataset: Dataset } | null;
  /**
   * 待たせる。
   *
   * @param host - タイルのホスト名
   * @param dataset - 読み込んだデータ
   */
  readonly holdFor: (host: string, dataset: Dataset) => void;
  /** 待ちを解く（地図の読み込みを許す）。 */
  readonly release: () => void;
  /**
   * 前のページで、このホストのタイルを待ったまま（許さないまま）だったかを返す。自動保存の復元で使う。
   *
   * @param host - タイルのホスト名
   * @returns 待ったままだった、または覚えを読めないときは true（読めないときは、安全な側に倒して待つ）
   */
  readonly heldBefore: (host: string) => boolean;
}

/**
 * 待っているホスト名の覚え（ページを閉じても残す）。本番は localStorage、テストでは偽物。
 */
export interface GateMemory {
  /** 覚えているホスト名。無ければ null、読めなければ undefined。 */
  readonly read: () => string | null | undefined;
  /** 覚える（null で消す）。失敗しても例外にしない。 */
  readonly write: (host: string | null) => void;
}

/** localStorage のキー。ホスト名だけを入れる（URL の鍵は入れない。D-52）。 */
const GATE_STORAGE_KEY = 'relata.mapGate.heldHost';

/**
 * localStorage を使う覚え。
 *
 * 【なぜ】プライベートモードなどでは localStorage に触れただけで例外になる。そのときは「読めない」を返す。
 *
 * @returns 覚え
 */
export function localGateMemory(): GateMemory {
  return {
    read: () => {
      try {
        return typeof window === 'undefined'
          ? undefined
          : window.localStorage.getItem(GATE_STORAGE_KEY);
      } catch {
        return undefined;
      }
    },
    write: (host) => {
      try {
        if (typeof window === 'undefined') return;
        if (host === null) window.localStorage.removeItem(GATE_STORAGE_KEY);
        else window.localStorage.setItem(GATE_STORAGE_KEY, host);
      } catch {
        // 覚えられなくても動作は続ける（復元のときは「読めない」として待つ）。
      }
    },
  };
}

/**
 * ページの中だけで覚える覚え（単体テストの既定）。
 *
 * @returns 覚え
 */
function nullGateMemory(): GateMemory {
  let held: string | null = null;
  return {
    read: () => held,
    write: (host) => {
      held = host;
    },
  };
}

/**
 * 待ちのストアを作る。
 *
 * @param memory - 待っているホスト名の覚え（省略するとメモリの中だけ）
 * @returns ストア
 */
export function createMapGateStore(memory: GateMemory = nullGateMemory()) {
  return createStore<MapGateState>()((set) => ({
    hold: null,
    holdFor: (host, dataset) => {
      memory.write(host);
      set({ hold: { host, dataset } });
    },
    release: () => {
      memory.write(null);
      set({ hold: null });
    },
    heldBefore: (host) => {
      const held = memory.read();
      return held === undefined || held === host;
    },
  }));
}

/** アプリ全体の待ちの状態。 */
export const mapGateStore = createMapGateStore(localGateMemory());

/**
 * 今のデータの地図が、利用者のタイルの許可待ちか。待ちは、読み込んだそのデータにだけ効く（別のデータに替われば無効）。
 *
 * @param dataset - 今のデータ
 * @returns 待っているときの待ちの中身。待っていなければ null
 */
export function useMapHold(dataset: Dataset | null): MapGateState['hold'] {
  const hold = useStore(mapGateStore, (s) => s.hold);
  return hold !== null && hold.dataset === dataset ? hold : null;
}

/**
 * タイルの URL からホスト名を取り出す。雛形（`{z}` など）を含んでいてよい。
 *
 * @param url - 利用者のタイルの URL
 * @returns ホスト名。取り出せなければ null
 */
export function tileHost(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    return host === '' ? null : host;
  } catch {
    return null;
  }
}
