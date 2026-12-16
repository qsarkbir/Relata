import { useData, useT } from './hooks';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Icon } from './ui/icons';

/**
 * 置き換えの後に開くもの。
 *
 * - `project`: プロジェクトファイル（名前はファイル名）
 * - `sample`: サンプル（名前は見本の名前）
 * - `table`: 表データの読み込み（名前はプロジェクト名）
 */
export interface ReplaceTarget {
  readonly name: string;
  readonly kind: 'project' | 'sample' | 'table';
}

/** ConfirmOpenDialog の props。 */
export interface ConfirmOpenDialogProps {
  /** 開こうとしているもの。確認の対象が無ければ null（ダイアログは閉じる）。 */
  readonly target: ReplaceTarget | null;
  /** 「置き換えて開く」を選んだ。 */
  readonly onConfirm: () => void;
  /** 「キャンセル」を選んだ、または Esc・× で閉じた。確定したときは呼ばれない。 */
  readonly onCancel: () => void;
}

/**
 * 「今のデータを置き換えてよいか」の確認（D-33 (1)。UI 改善 第二弾 §6.3）。
 *
 * プロジェクトを開く、サンプルを開く、表データを読み込む、の 3 つで共通に使う。今のデータの名前と、
 * 置き換えた後の名前を並べて示す。
 *
 * 【なぜ】ファイルに保存していない作業は、置き換えると戻らない。自動保存は最後の 1 つだけで、置き換えの
 * 後はそちらも新しいデータで上書きされる。これは隠さず、本文に必ず書く。
 *
 * @param props - 開くもの、操作
 * @returns 確認のダイアログ
 */
export function ConfirmOpenDialog({ target, onConfirm, onCancel }: ConfirmOpenDialogProps) {
  const t = useT();
  const current = useData((s) => s.dataset?.meta.title ?? '');
  return (
    <ConfirmDialog
      open={target !== null}
      title={t('replace.title')}
      confirmLabel={t(target?.kind === 'table' ? 'replace.confirmImport' : 'replace.confirmOpen')}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <dl className="rl-compare">
        <dt>{t('replace.current')}</dt>
        <dd>
          <bdi>{current}</bdi>
        </dd>
        <dt>{t('replace.next')}</dt>
        <dd>
          <bdi>{target?.name ?? ''}</bdi>
        </dd>
      </dl>
      <div className="rl-callout">
        <Icon name="warning" />
        <p>{t('replace.warning')}</p>
      </div>
    </ConfirmDialog>
  );
}
