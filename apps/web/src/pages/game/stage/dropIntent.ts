import type { GameView } from "../../../features/games/useGameView";

/** 手牌落点的 id 与判定：落到自己身上是穿上，落到画布底面是放弃，其余交给手牌行。 */

/** 角色详情里的立绘：落到这儿也是穿上。 */
export const ACTOR_PORTRAIT_DROP_ID = "actor-portrait";

/** 画布上自己那张卡：落到自己身上就算穿上。 */
export const SELF_CARD_DROP_ID = "stage-self-card";

/** 画布底面：拖进画布但没落到卡上 = 放弃。手牌行的落区伸进画布一截，需要这一层兜住。 */
export const STAGE_SURFACE_DROP_ID = "stage-surface";

/** `equip` 真的提交；`discard` 这次拖动作废；`hand` 交给手牌行那套重排。 */
export type DropIntent = "equip" | "discard" | "hand";

type Item = GameView["viewer"]["items"][number];

/** 一次落点想干什么。落在自己身上时，只有「能穿」且没被门禁挡住才真的穿上。 */
export function dropIntent(args: {
  overId: string | null;
  item: Item | undefined;
  /** 换装此刻被挡住（不是自己的回合 / 正在提交 / 内容没声明这个动作）。 */
  blocked: boolean;
}): DropIntent {
  const { overId, item, blocked } = args;
  if (overId === null) {
    return "discard";
  }
  if (overId === SELF_CARD_DROP_ID || overId === ACTOR_PORTRAIT_DROP_ID) {
    return !blocked && item?.wearableSlot !== undefined ? "equip" : "discard";
  }
  if (overId === STAGE_SURFACE_DROP_ID) {
    return "discard";
  }
  return "hand";
}

/**
 * 主角卡此刻在不在指针底下：按元素真实矩形判。
 *
 * 不能用 dnd-kit 量好的那份——它忽略 transform，而卡是 `translate(-50%,-50%)` 摆的，
 * 量出来会偏半张卡。`pointer` 是视口坐标（dnd-kit 的 `pointerCoordinates`）。
 */
export function selfCardUnder<Container extends { id: unknown; node: { current: Element | null } }>(
  containers: readonly Container[],
  pointer: { x: number; y: number } | null,
): Container | null {
  if (pointer === null) {
    return null;
  }
  const container = containers.find((entry) => entry.id === SELF_CARD_DROP_ID);
  const node = container?.node.current;
  if (node === null || node === undefined) {
    return null;
  }
  const rect = node.getBoundingClientRect();
  const inside =
    pointer.x >= rect.left &&
    pointer.x <= rect.right &&
    pointer.y >= rect.top &&
    pointer.y <= rect.bottom;
  return inside ? (container ?? null) : null;
}
