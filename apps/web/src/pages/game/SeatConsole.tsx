import { useDroppable } from "@dnd-kit/core";
import type { ReactNode } from "react";
import { DECK_ROW_MARKS, type DeckRows, HAND_ROW_DROP_PREFIX } from "./deck/deck";

/**
 * 右下角那一块：上面一排是牌库入口与三个手牌行，下面是运行键。
 *
 * 三样东西本来都是「现在就按的」，所以放在同一处：换行、开牌库、推一步。
 * 一排键与运行键同宽，边缘对齐成一条竖线，右下角因此是一块方形的控制区，
 * 而不是一颗孤零零的大圆键加一处不知该放哪的牌库入口。
 */
export default function SeatConsole({
  rows,
  activeRow,
  onOpenDeck,
  onSelectRow,
  play,
}: {
  rows: DeckRows;
  activeRow: number;
  onOpenDeck: () => void;
  onSelectRow: (row: number) => void;
  /** 运行键由页面画（它带着回合文案与按下涟漪），这里只给位置。 */
  play: ReactNode;
}) {
  return (
    <div className="seat-console">
      <div className="seat-console__keys">
        <button
          type="button"
          className="seat-key seat-key--deck"
          aria-label="打开牌库"
          title="打开牌库"
          onClick={onOpenDeck}
        >
          <span className="seat-key__mark" aria-hidden="true">
            ▤
          </span>
          <span className="seat-key__count">牌库</span>
        </button>
        {rows.map((names, index) => (
          <RowKey
            // biome-ignore lint/suspicious/noArrayIndexKey: 行就是下标本身，行号不会重排
            key={index}
            index={index}
            count={names.length}
            active={index === activeRow}
            onSelect={() => onSelectRow(index)}
          />
        ))}
      </div>
      {play}
    </div>
  );
}

/**
 * 一行的键：点一下切手牌；拖着手牌经过时它是落点——手牌会立刻切到那一行，
 * 让人看得见牌要落到哪儿。行号与张数只读投影，不在这里改。
 */
function RowKey({
  index,
  count,
  active,
  onSelect,
}: {
  index: number;
  count: number;
  active: boolean;
  onSelect: () => void;
}) {
  const mark = DECK_ROW_MARKS[index] ?? String(index + 1);
  const { setNodeRef, isOver } = useDroppable({ id: `${HAND_ROW_DROP_PREFIX}${index}` });
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`seat-key${active ? " seat-key--active" : ""}${isOver ? " seat-key--over" : ""}`}
      aria-label={`第 ${mark} 行，${count} 张`}
      title={`第 ${mark} 行`}
      onClick={onSelect}
    >
      <span className="seat-key__mark" aria-hidden="true">
        {mark}
      </span>
      <span className="seat-key__count">{count}</span>
    </button>
  );
}
