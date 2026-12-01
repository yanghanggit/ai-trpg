import type { GameView } from "../../../features/games/useGameView";
import SlotGrid from "./SlotGrid";

type Item = GameView["viewer"]["items"][number];

/**
 * 「背包」：身上带着的东西。四列卡片，竖向滚动。
 *
 * 每张卡是一颗按钮：点开才是这件东西的详情与操作。卡片本身不铺按钮——
 * 四列网格里塞两个小按钮既难点也读不清，操作留在详情里，一处只有一条。
 */
export default function InventoryPanel({
  items,
  onOpenItem,
}: {
  items: Item[];
  onOpenItem: (name: string) => void;
}) {
  return (
    <SlotGrid>
      {items.map((item) => (
        <li key={item.name}>
          <button type="button" className="slot slot--action" onClick={() => onOpenItem(item.name)}>
            {/* 穿戴状态写在卡面上：不用点开才知道这件是不是已经穿着。 */}
            {item.wornSlot === undefined ? null : <span className="slot__worn">穿着</span>}
            <span className="slot__kind">{item.kindLabel}</span>
            <span className="slot__name">{item.name}</span>
            <span className="slot__note">{item.description}</span>
          </button>
        </li>
      ))}
    </SlotGrid>
  );
}
