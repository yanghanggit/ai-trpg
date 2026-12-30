import { formatEntryTime, gameStatusLabel } from "./format";
import type { EntryGameSummary } from "./types";

type Props = {
  games: EntryGameSummary[];
  actionLabel: string;
  onChoose: (game: EntryGameSummary) => void;
};

/** 局列表：继续与读档共用。 */
export default function GameList({ games, actionLabel, onChoose }: Props) {
  return (
    <ul className="entry-list">
      {games.map((game) => (
        <li key={game.slug} className="entry-row">
          <div className="entry-row__main">
            <span className="entry-row__title">{game.name}</span>
            <span className="entry-row__meta">
              {game.contentVersion} · 第 {game.roundClock} 行动轮 · 第 {game.turnClock} 刻 ·{" "}
              {gameStatusLabel(game.status)} · 更新于 {formatEntryTime(game.updatedAt)}
            </span>
          </div>
          <div className="entry-row__actions">
            <button
              type="button"
              className="button button--ghost"
              onClick={() => onChoose(game)}
              aria-label={`${actionLabel} ${game.name}`}
            >
              {actionLabel}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
