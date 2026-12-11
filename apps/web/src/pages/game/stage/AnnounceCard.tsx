import { useDraggable } from "@dnd-kit/core";
import type { CSSProperties } from "react";
import type { ActionCard } from "../deck/card";
import { useTapOrDrag } from "../deck/useTapOrDrag";
import { ANNOUNCE_DRAG_ID } from "./dropIntent";

/**
 * 桌上那张宣告牌：点开是写它的那一层；拖回手牌是撤回，落在画布别处是换位置。
 * 位置由页面给（松手在哪儿就是哪儿），这里只管牌面。
 */
export default function AnnounceCard({
  style,
  message,
  face,
  onOpen,
}: {
  style: CSSProperties;
  /** 已经写下的那一句；空串是放下了还没写。 */
  message: string;
  /** 浮层画的那张脸：清单里那张「宣告」。 */
  face: ActionCard | null;
  onOpen: () => void;
}) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
    id: ANNOUNCE_DRAG_ID,
    data: { announce: true, face: face ?? undefined },
  });
  const tap = useTapOrDrag();
  const blank = message.trim() === "";

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={isDragging ? "card announce-card announce-card--dragging" : "card announce-card"}
      data-announce-card=""
      style={style}
      aria-label={blank ? "宣告 · 还没写" : `宣告 · ${message.trim()}`}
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
      <span className="card__kind">宣告</span>
      <span
        className={blank ? "announce-card__text announce-card__text--blank" : "announce-card__text"}
      >
        {blank ? "还没写" : message}
      </span>
    </button>
  );
}
