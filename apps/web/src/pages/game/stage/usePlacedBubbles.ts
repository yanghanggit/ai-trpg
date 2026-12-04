import { type RefObject, useLayoutEffect, useState } from "react";
import type { StageBubble } from "../useAppearanceBubble";

/** 泡泡与卡顶之间的那条缝。 */
const GAP = 14;
/** 泡泡最窄到这里：比卡片宽一号，一句话才不至于挤成三行半。 */
const MIN_WIDTH = 380;

/** 量过位置的泡泡：`left` / `bottom` / `width` 都是牌桌内的像素，`tail` 是尾巴的横位。 */
export type PlacedBubble = StageBubble & {
  left: number;
  bottom: number;
  width: number;
  tail: number;
};

/**
 * 按卡片此刻的位置量出泡泡该摆在哪儿。
 *
 * 泡泡在牌桌的上一层：它比卡片宽也不挤卡片，所以要按卡片的实际位置算，
 * 画布平移与窗口变化都得重新对位。扫不到卡（被滚出行外）就不挂，免得指错人。
 */
export function usePlacedBubbles(
  layer: RefObject<HTMLElement | null>,
  bubbles: readonly StageBubble[],
): PlacedBubble[] {
  const [placed, setPlaced] = useState<PlacedBubble[]>([]);

  useLayoutEffect(() => {
    const board = layer.current;
    if (board === null) {
      return;
    }
    const place = () => {
      const bounds = board.getBoundingClientRect();
      setPlaced(
        bubbles.flatMap((bubble) => {
          const card = board.querySelector<HTMLElement>(`[data-actor-id="${bubble.actorId}"]`);
          if (card === null) {
            return [];
          }
          const rect = card.getBoundingClientRect();
          const visible = Math.min(rect.right, bounds.right) - Math.max(rect.left, bounds.left);
          if (visible < rect.width / 2) {
            return [];
          }
          const width = Math.max(
            MIN_WIDTH,
            Math.min(bounds.width - 16, Math.max(MIN_WIDTH, rect.width * 2.2)),
          );
          const left = Math.max(8, Math.min(rect.left - bounds.left, bounds.width - width - 8));
          // 尾巴对着卡片中线，但不跑出泡泡自己的边界。
          const tail = Math.min(
            width - 26,
            Math.max(26, rect.left + rect.width / 2 - bounds.left - left),
          );
          return [{ ...bubble, left, width, tail, bottom: bounds.bottom - rect.top + GAP }];
        }),
      );
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [layer, bubbles]);

  return placed;
}
