import { useDraggable } from "@dnd-kit/core";
import type { CSSProperties } from "react";
import { useTapOrDrag } from "../deck/useTapOrDrag";
import { EMANATE_DRAG_ID } from "./dropIntent";

/** 发出牌正面：源卡与跟手浮层共用。 */
export function EmanateFace({ message }: { message: string }) {
  const blank = message.trim() === "";
  return (
    <>
      <span className="card__kind">发出</span>
      <span className={blank ? "draft-card__text draft-card__text--blank" : "draft-card__text"}>
        {blank ? "还没写" : message}
      </span>
    </>
  );
}

/** 桌上那张发出牌：点开写入面板；位置由页面给，这里只管牌面。 */
export default function EmanateCard({
  style,
  message,
  onOpen,
}: {
  style: CSSProperties;
  /** 已经写下的表示；空串是放下还没写。 */
  message: string;
  onOpen: () => void;
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: EMANATE_DRAG_ID,
    data: { emanate: true },
  });
  const tap = useTapOrDrag();
  const blank = message.trim() === "";

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={isDragging ? "card emanate-card emanate-card--dragging" : "card emanate-card"}
      data-emanate-card=""
      style={style}
      aria-label={blank ? "发出 · 还没写" : `发出 · ${message.trim()}`}
      onClick={() => {
        if (tap.tapped()) {
          onOpen();
        }
      }}
      {...attributes}
      {...listeners}
      onPointerDown={(event) => tap.press(event, listeners)}
      onPointerMove={tap.move}
    >
      <EmanateFace message={message} />
    </button>
  );
}
