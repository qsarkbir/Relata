import { createStore } from 'zustand/vanilla';

/** 「開く」で選ばれた旧 Palladio のファイル。読み込みのウィザードへ渡すまで持つ。 */
export interface PalladioFile {
  readonly name: string;
  readonly text: string;
}

/** palladioHandoff の状態と操作。 */
export interface PalladioHandoffState {
  readonly pending: PalladioFile | null;
  /** ウィザードへ渡すファイルを置く。 */
  readonly hand: (file: PalladioFile) => void;
  /** 置かれたファイルを受け取り、空にする。無ければ null。 */
  readonly take: () => PalladioFile | null;
}

/**
 * 「開く」から読み込みのウィザードへ、旧 Palladio のファイルを渡す入れ物（FR-IN-11、D-75）。
 *
 * 【なぜ】「開く」は Relata のプロジェクトファイルだけを読む。旧 Palladio のファイルが選ばれたら、
 * 知らせのボタンからウィザードを開き、選び直さなくても済むようにする。ウィザードは開くときに 1 度だけ受け取る。
 */
export const palladioHandoffStore = createStore<PalladioHandoffState>()((set, get) => ({
  pending: null,
  hand: (file) => {
    set({ pending: file });
  },
  take: () => {
    const file = get().pending;
    if (file !== null) set({ pending: null });
    return file;
  },
}));
