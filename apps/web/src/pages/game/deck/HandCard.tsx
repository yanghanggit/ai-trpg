import { useDraggable } from "@dnd-kit/core";
import { useRef } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { ItemCardFace } from "./ItemCard";

type Item = GameView["viewer"]["items"][number];

/**
 * 手牌上的一张道具卡。
 *
 * 整张卡既是按钮，也是拖拽源：按下后移动超过阈值才开始拖，原地松手仍然是点开详情。
 * 拖拽只在「本人」展开、且轮到自己时打开（见 `StagePage` 的 `enabled`）。
 */
export default function HandCard({
  item,
  enabled,
  onOpen,
}: {
  item: Item;
  enabled: boolean;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `hand:${item.name}`,
    data: { item },
    disabled: !enabled,
  });
  /** 这一次按下之后有没有真正拖起来：拖过就不再把松手当成点击。 */
  const moved = useRef(false);
  const start = useRef<{ x: number; y: number } | null>(null);

  function handlePointerDown(event: React.PointerEvent<HTMLButtonElement>) {
    moved.current = false;
    start.current = { x: event.clientX, y: event.clientY };
    listeners?.onPointerDown?.(event);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLButtonElement>) {
    if (start.current === null) {
      return;
    }
    const dx = event.clientX - start.current.x;
    const dy = event.clientY - start.current.y;
    if (dx * dx + dy * dy > 36) {
      moved.current = true;
    }
  }

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`card card--item${isDragging ? " hand-card--dragging" : ""}`}
      aria-label={`${item.kindLabel} ${item.name}`}
      onClick={() => {
        if (!moved.current) {
          onOpen();
        }
      }}
      {...attributes}
      {...listeners}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
    >
      <ItemCardFace item={item} />
    </button>
  );
}
