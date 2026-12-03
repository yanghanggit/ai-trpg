import { useDroppable } from "@dnd-kit/core";
import type { GameView } from "../../../features/games/useGameView";
import { DECK_ROW_MARKS, type DeckRows, HAND_ROW_DROP_PREFIX } from "./deck";

/**
 * 左下角的本人面板：左边「本人」按钮开菜单，右边四个竖排按钮。
 *
 * 最上面是牌库入口；下面三行是牌库的当前行。点行只切手牌，不打开牌库——
 * 打开牌库要按最上面那一个。
 *
 * 属性读数不在这里（也不在菜单里）；生命压成肖像上的小读数，够看一眼。
 */
export default function SelfPanel({
  viewer,
  rows,
  activeRow,
  onOpenMenu,
  onOpenDeck,
  onSelectRow,
}: {
  viewer: GameView["viewer"];
  rows: DeckRows;
  activeRow: number;
  onOpenMenu: () => void;
  onOpenDeck: () => void;
  onSelectRow: (row: number) => void;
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
        <button
          type="button"
          className="self-row self-row--deck"
          aria-label="打开牌库"
          title="打开牌库"
          onClick={onOpenDeck}
        >
          <span className="self-row__mark" aria-hidden="true">
            ▤
          </span>
          <span className="self-row__count">牌库</span>
        </button>
        {rows.map((names, index) => {
          const mark = DECK_ROW_MARKS[index] ?? String(index + 1);
          return (
            <RowDropButton
              key={mark}
              index={index}
              mark={mark}
              count={names.length}
              active={index === activeRow}
              onSelect={() => onSelectRow(index)}
            />
          );
        })}
      </div>
    </div>
  );
}

/**
 * 一行按钮：点一下切手牌；拖着手牌经过时它是落点——手牌会立刻切到这一行，
 * 让人看得见牌要落到哪儿。行号与张数只读投影，不在这里改。
 */
function RowDropButton({
  index,
  mark,
  count,
  active,
  onSelect,
}: {
  index: number;
  mark: string;
  count: number;
  active: boolean;
  onSelect: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `${HAND_ROW_DROP_PREFIX}${index}` });
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`self-row${active ? " self-row--active" : ""}${isOver ? " self-row--over" : ""}`}
      aria-label={`第 ${mark} 行，${count} 张`}
      title={`第 ${mark} 行`}
      onClick={onSelect}
    >
      <span className="self-row__mark">{mark}</span>
      <span className="self-row__count">{count}</span>
    </button>
  );
}
