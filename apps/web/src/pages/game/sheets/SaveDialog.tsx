import type { GameSnapshotSummary } from "../../../features/games/useGameSnapshots";
import { formatEntryTime } from "../../entry/format";
import Dialog from "./Dialog";

export type SaveDialogProps = {
  gameName: string;
  snapshots: readonly GameSnapshotSummary[] | undefined;
  loading: boolean;
  listError: string | null;
  saving: boolean;
  saveError: string | null;
  saved: boolean;
  onSave: () => void;
  onClose: () => void;
};

/** 存档浮窗；读档走玩家大厅。 */
export default function SaveDialog({
  gameName,
  snapshots,
  loading,
  listError,
  saving,
  saveError,
  saved,
  onSave,
  onClose,
}: SaveDialogProps) {
  return (
    <Dialog title="存档" variant="grid" onClose={onClose}>
      <div className="saves">
        <div className="saves__head">
          <button type="button" className="button" disabled={saving} onClick={onSave}>
            {saving ? "正在存档…" : "存档"}
          </button>
          {!saving && saved ? <span className="saves__done">已存档</span> : null}
        </div>
        {saveError === null ? null : (
          <p className="form-error" role="alert">
            {saveError}
          </p>
        )}
        <h3 className="saves__title">已有存档</h3>
        {listError !== null ? (
          <p className="form-error" role="alert">
            {listError}
          </p>
        ) : loading ? (
          <p className="muted">读取存档列表…</p>
        ) : snapshots === undefined || snapshots.length === 0 ? (
          <p className="muted">这一局还没有存档。</p>
        ) : (
          <ul className="saves__list">
            {snapshots.map((snapshot) => (
              <li key={snapshot.snapshotId} className="saves__row">
                <span className="saves__name">{gameName}</span>
                <span className="saves__time">{formatEntryTime(snapshot.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
