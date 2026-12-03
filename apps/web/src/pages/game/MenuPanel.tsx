import { useDroppable } from "@dnd-kit/core";
import { DECK_ROW_MARKS, type DeckRows, HAND_ROW_DROP_PREFIX } from "./deck/deck";

/**
 * 左下角的总菜单入口面板：左边是菜单（菜单页里才是动作 / 相识 / 行迹），
 * 右边四个竖排按钮是牌库入口与三个容器。
 *
 * 它不是「本人」面板——身份与读数不在这里，也不在别处常驻：本人明细从手牌上的
 * 主角卡点开。面板只回答「进哪个总入口」。
 *
 * 最上面是牌库入口；下面三行是牌库的当前行。点行只切手牌，不打开牌库——
 * 打开牌库要按最上面那一个。
 */
export default function MenuPanel({
  rows,
  activeRow,
  onOpenMenu,
  onOpenDeck,
  onSelectRow,
}: {
  rows: DeckRows;
  activeRow: number;
  onOpenMenu: () => void;
  onOpenDeck: () => void;
  onSelectRow: (row: number) => void;
}) {
  return (
    <div className="menu-panel">
      <button type="button" className="menu-panel__entry" aria-label="菜单" onClick={onOpenMenu}>
        <span className="menu-panel__icon" aria-hidden="true">
          ☰
        </span>
        <span className="menu-panel__label">菜单</span>
      </button>

      <div className="menu-panel__rows">
        <button
          type="button"
          className="menu-panel__row menu-panel__row--deck"
          aria-label="打开牌库"
          title="打开牌库"
          onClick={onOpenDeck}
        >
          <span className="menu-panel__mark" aria-hidden="true">
            ▤
          </span>
          <span className="menu-panel__count">牌库</span>
        </button>
        {rows.map((names, index) => {
          const mark = DECK_ROW_MARKS[index] ?? String(index + 1);
          return (
            <MenuRowButton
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
function MenuRowButton({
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
      className={`menu-panel__row${active ? " menu-panel__row--active" : ""}${
        isOver ? " menu-panel__row--over" : ""
      }`}
      aria-label={`第 ${mark} 行，${count} 张`}
      title={`第 ${mark} 行`}
      onClick={onSelect}
    >
      <span className="menu-panel__mark">{mark}</span>
      <span className="menu-panel__count">{count}</span>
    </button>
  );
}
