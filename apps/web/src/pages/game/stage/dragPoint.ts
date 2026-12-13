import type { DragEndEvent } from "@dnd-kit/core";
import type { StagePoint } from "./stageView";

/** 一张卡的中心在屏幕上的哪一点；量不到（不在文档里）就是 `null`。 */
export function centerOf(node: Element | null): StagePoint | null {
  if (node === null) {
    return null;
  }
  const rect = node.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** 按下那一刻抓在谁身上：指针事件的 target 可能是卡里的一个字。 */
export function cardNodeOf(event: Event, selector: string): HTMLElement | null {
  const target = event.target;
  const node = target instanceof Element ? target.closest(selector) : null;
  return node instanceof HTMLElement ? node : null;
}

/**
 * 松手那一刻牌心落在屏幕的哪一点：按下时它在哪 + 指针走了多远。
 *
 * 起点必须在按下时量：拖动中源卡会被占位替下。也别改用 dnd-kit 的 `translated`，
 * 那是浮层的框。
 */
export function dropCenterOf(start: StagePoint | null, event: DragEndEvent): StagePoint | null {
  if (start === null) {
    return null;
  }
  return { x: start.x + event.delta.x, y: start.y + event.delta.y };
}

/** 指针在屏幕上的哪一点；不是指针事件（键盘拖动等）就是 `null`。 */
export function pointerOf(event: Event | null | undefined): StagePoint | null {
  return event instanceof MouseEvent ? { x: event.clientX, y: event.clientY } : null;
}

/**
 * 按下那一刻牌心与指针的差：整场拖动都加它，落点按牌心算。
 *
 * 牌比指头大：抓边按下时指针在卡外，按牌心算才和看到的一致。
 */
export function grabOffsetOf(event: Event, selector: string): StagePoint | null {
  const center = centerOf(cardNodeOf(event, selector));
  const pointer = pointerOf(event);
  if (center === null || pointer === null) {
    return null;
  }
  return { x: center.x - pointer.x, y: center.y - pointer.y };
}
