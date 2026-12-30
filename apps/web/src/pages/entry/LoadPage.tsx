import { useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import EntryHeader from "./EntryHeader";
import { formatEntryTime, gameStatusLabel } from "./format";
import GameList from "./GameList";
import type {
  ChooseGameHandler,
  LoadPageData,
  RestoreSnapshotHandler,
  RestoreSnapshotRequest,
} from "./types";

type Props = {
  data: LoadPageData;
  onBack: () => void;
  onChooseGame: ChooseGameHandler;
  onBackToGames: () => void;
  onRestore: RestoreSnapshotHandler;
};

/** 读取旧存档：先选局，再选快照并确认；放弃源局由服务端自动做。 */
export default function LoadPage({ data, onBack, onChooseGame, onBackToGames, onRestore }: Props) {
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  function chooseGame(game: RestoreSnapshotRequest["game"]) {
    setSelectedId(undefined);
    setError(undefined);
    onChooseGame(game);
  }

  async function restore(game: RestoreSnapshotRequest["game"], snapshotId: string) {
    if (data.step !== "pick-snapshot") {
      return;
    }
    const snapshot = data.snapshots?.find((entry) => entry.snapshotId === snapshotId);
    if (snapshot === undefined || pending) {
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      await onRestore({ game, snapshot });
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setPending(false);
    }
  }

  const isPickGame = data.step === "pick-game";
  return (
    <main className="entry-page">
      <div className="entry-shell">
        <EntryHeader
          eyebrow="AI TRPG · 读取旧存档"
          title="读取旧存档"
          subtitle={
            isPickGame
              ? "选择一局，再从它的快照里挑一份旧存档。"
              : "选一份旧快照，分出一条新的时间线。"
          }
        />

        <div className="entry-body entry-body--wide">
          {isPickGame ? (
            data.gamesError !== undefined ? (
              <p className="form-error" role="alert">
                {data.gamesError}
              </p>
            ) : data.games === undefined ? (
              <p className="muted">读取中…</p>
            ) : data.games.length === 0 ? (
              <p className="muted">还没有可读取存档的局。</p>
            ) : (
              <GameList games={data.games} actionLabel="选择" onChoose={chooseGame} />
            )
          ) : (
            <>
              <dl className="facts">
                <div>
                  <dt>源局</dt>
                  <dd>{data.game.name}</dd>
                </div>
                <div>
                  <dt>进度</dt>
                  <dd>
                    第 {data.game.roundClock} 行动轮 · 第 {data.game.turnClock} 刻 ·{" "}
                    {gameStatusLabel(data.game.status)}
                  </dd>
                </div>
                <div>
                  <dt>更新于</dt>
                  <dd>{formatEntryTime(data.game.updatedAt)}</dd>
                </div>
              </dl>

              <p className="form-error form-error--note entry-load-note">
                读取旧存档会放弃源局并另建一局新时间线；源局数据与快照仍保留。
              </p>

              {data.snapshotsError !== undefined ? (
                <p className="form-error" role="alert">
                  {data.snapshotsError}
                </p>
              ) : data.snapshots === undefined ? (
                <p className="muted">读取中…</p>
              ) : data.snapshots.length === 0 ? (
                <p className="muted">这一局还没有快照。</p>
              ) : (
                <ul className="entry-list entry-list--cards">
                  {data.snapshots.map((snapshot) => (
                    <li key={snapshot.snapshotId} className="entry-row">
                      <div className="entry-row__main">
                        <span className="entry-row__title">{snapshot.snapshotId}</span>
                        <span className="entry-row__meta">
                          {formatEntryTime(snapshot.createdAt)}
                          {snapshot.action === null ? "" : ` · ${snapshot.action}`}
                          {snapshot.dbVersion === null ? "" : ` · v${snapshot.dbVersion}`}
                          {` · ${snapshot.parts} 份文件`}
                        </span>
                      </div>
                      <div className="entry-row__actions">
                        <button
                          type="button"
                          className="button"
                          aria-label={`选择快照 ${snapshot.snapshotId}`}
                          aria-pressed={selectedId === snapshot.snapshotId}
                          onClick={() => setSelectedId(snapshot.snapshotId)}
                        >
                          {selectedId === snapshot.snapshotId ? "已选" : "选择"}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="entry-confirm">
                <p className="muted">
                  {selectedId === undefined
                    ? "先在上面选一份快照。"
                    : `将读取快照 ${selectedId}，源局会被自动放弃。`}
                </p>
                {error === undefined ? null : (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="button"
                  className="button entry-primary-button"
                  disabled={selectedId === undefined || pending}
                  onClick={() => {
                    if (selectedId !== undefined) {
                      void restore(data.game, selectedId);
                    }
                  }}
                >
                  {pending ? "读档中…" : "读取此存档"}
                </button>
              </div>
            </>
          )}

          <div className="entry-footer">
            <button
              type="button"
              className="button button--ghost"
              onClick={isPickGame ? onBack : onBackToGames}
            >
              {isPickGame ? "返回大厅" : "重新选局"}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
