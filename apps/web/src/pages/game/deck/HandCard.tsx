import { useDraggable } from "@dnd-kit/core";
import { useRef } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { SELF_CARD_ID } from "./deck";
import { ItemCardFace } from "./ItemCard";
import { SelfCardFace } from "./SelfCard";

type Item = GameView["viewer"]["items"][number];

/**
 * 手牌上的一张卡：主角和道具共用这一层。
 *
 * 整张卡既是按钮，也是拖拽源：按下后移动超过阈值才开始拖，原地松手仍然是点开详情。
 * 拖拽永远打开——整理牌不是行动，不该等自己的回合；只有拖到立绘区那一下才看回合。
 * `active` 是「它的详情正开着」：鼠标移开也保持上移，直到点开另一张或关掉详情。
 */
export default function HandCard({
  cardId,
  item,
  label,
  active,
  now = false,
  wearCount = 0,
  name = "",
  actorId,
  onOpen,
}: {
  cardId: string;
  item?: Item;
  label: string;
  active: boolean;
  /** 轮到我：主角卡带亮带与 ▶。 */
  now?: boolean;
  /** 主角卡上的「穿戴 n」。 */
  wearCount?: number;
  /** 主角名字，只有主角卡用。 */
  name?: string;
  /** 主角卡上的 actor id：外观泡泡按它找卡片。 */
  actorId?: string;
  onOpen: () => void;
}) {
  const isSelf = cardId === SELF_CARD_ID;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `hand:${cardId}`,
    data: { cardId, item },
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

  const classes = [
    "card",
    isSelf ? "card--self" : "card--item",
    "hand-card",
    now ? "card--now" : "",
    active ? "hand-card--active" : "",
    isDragging ? "hand-card--dragging" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={classes}
      aria-label={label}
      data-hand-card={cardId}
      data-actor-id={actorId}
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
      {isSelf ? (
        <>
          {now ? (
            <span className="card__now" title="轮到我">
              ▶
            </span>
          ) : null}
          <SelfCardFace name={name} wearCount={wearCount} />
        </>
      ) : item === undefined ? null : (
        <ItemCardFace item={item} />
      )}
    </button>
  );
}
