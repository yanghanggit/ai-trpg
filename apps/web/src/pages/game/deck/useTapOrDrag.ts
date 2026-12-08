import type { DraggableSyntheticListeners } from "@dnd-kit/core";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useRef } from "react";

/** 按下到松开之间走过这么多像素才算拖动：6px 的平方，阈值之内仍然是点击。 */
const TAP_SLOP = 36;

/**
 * 一张卡既要点得开、也要拖得动。
 *
 * dnd-kit 不会告诉我们「这一次到底拖起来了没有」，而浏览器在拖完那一下仍会补一个
 * `click`：不挡住，松手就会顺手把详情打开。所以判据挂在源卡自己的指针事件上——
 * 从按下那一点移出阈值，这一次就不算点击。手牌与已装备件共用这一份。
 */
export function useTapOrDrag() {
  /** 这一次按下之后有没有真正拖起来。 */
  const moved = useRef(false);
  /** 按下那一点：阈值按直线距离判。 */
  const start = useRef<{ x: number; y: number } | null>(null);

  return {
    /** 与 dnd-kit 的 `listeners.onPointerDown` 一起做：两件事都要，不能只做一件。 */
    press(event: ReactPointerEvent<HTMLElement>, listeners: DraggableSyntheticListeners) {
      moved.current = false;
      start.current = { x: event.clientX, y: event.clientY };
      listeners?.onPointerDown?.(event);
    },
    move(event: ReactPointerEvent<HTMLElement>) {
      if (start.current === null) {
        return;
      }
      const dx = event.clientX - start.current.x;
      const dy = event.clientY - start.current.y;
      if (dx * dx + dy * dy > TAP_SLOP) {
        moved.current = true;
      }
    },
    /** 松手那一下算不算一次点击：只有没拖起来才算。 */
    tapped() {
      return !moved.current;
    },
  };
}
