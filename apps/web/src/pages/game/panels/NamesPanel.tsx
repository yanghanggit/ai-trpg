import type { GameView } from "../../../features/games/useGameView";

/**
 * 「称呼」：投影里的 `names`（`ViewerName`），一行一条。
 *
 * 编号是身份，名字只是我叫他什么；来源（内容预设 / 改名）不回显。
 */
export default function NamesPanel({ view }: { view: GameView }) {
  const { names } = view;

  if (names.length === 0) {
    return <p className="muted">还没有任何称呼。</p>;
  }

  return (
    <ul className="names">
      {names.map((entry) => (
        <li key={entry.token} className="names__row">
          <code className="names__token">{entry.token}</code>
          <span className="names__name">{entry.name}</span>
          <span className="names__form">{entry.form}</span>
        </li>
      ))}
    </ul>
  );
}
