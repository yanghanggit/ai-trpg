import EntryHeader from "./EntryHeader";
import GameList from "./GameList";
import type { ContinueHandler, ContinuePageData } from "./types";

type Props = {
  data: ContinuePageData;
  onBack: () => void;
  onContinue: ContinueHandler;
};

/** 继续游戏：从进行中局里选一局。 */
export default function ContinuePage({ data, onBack, onContinue }: Props) {
  const games = data.games;
  return (
    <main className="entry-page">
      <div className="entry-shell">
        <EntryHeader
          eyebrow="AI TRPG · 继续游戏"
          title="继续游戏"
          subtitle="从你名下的进行中局里选一局，接着上次的回合继续。"
        />

        <div className="entry-body entry-body--wide">
          {data.gamesError !== undefined ? (
            <p className="form-error" role="alert">
              {data.gamesError}
            </p>
          ) : games === undefined ? (
            <p className="muted">读取中…</p>
          ) : games.length === 0 ? (
            <p className="muted">还没有可继续的局。</p>
          ) : (
            <GameList games={games} actionLabel="继续" onChoose={onContinue} />
          )}

          <div className="entry-footer">
            <button type="button" className="button button--ghost" onClick={onBack}>
              返回大厅
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
