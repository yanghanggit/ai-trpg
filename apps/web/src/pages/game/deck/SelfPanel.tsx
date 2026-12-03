import type { GameView } from "../../../features/games/useGameView";
import { DECK_ROW_MARKS, type DeckRows } from "./deck";

/**
 * 左下角的本人面板：左边「本人」按钮开菜单，右边三行是牌库的当前行。
 *
 * 属性读数不在这里（也不在菜单里）；生命压成肖像上的小读数，够看一眼。
 * 点某一行 → 由外层把当前行设成它并打开牌库页。
 */
export default function SelfPanel({
  viewer,
  rows,
  activeRow,
  onOpenMenu,
  onOpenRow,
}: {
  viewer: GameView["viewer"];
  rows: DeckRows;
  activeRow: number;
  onOpenMenu: () => void;
  onOpenRow: (row: number) => void;
}) {
  const maxHp = viewer.stats.find((stat) => stat.key === "maxHp")?.value ?? 0;

  return (
    <div className="self-panel">
      <button
        type="button"
        className="self-panel__self"
        aria-label="本人与菜单"
        onClick={onOpenMenu}
      >
        <span className="self-panel__label">本人</span>
        <span className="self-panel__hp">
          {viewer.hp}
          <span className="self-panel__max">/{maxHp}</span>
        </span>
      </button>

      <div className="self-panel__rows">
        {rows.map((names, index) => {
          const mark = DECK_ROW_MARKS[index] ?? String(index + 1);
          return (
            <button
              key={mark}
              type="button"
              className={`self-row${index === activeRow ? " self-row--active" : ""}`}
              aria-label={`第 ${mark} 行，${names.length} 张`}
              onClick={() => onOpenRow(index)}
            >
              <span className="self-row__mark">{mark}</span>
              <span className="self-row__count">{names.length}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
