import { type Card, wearableSlotOf } from "../deck/card";
import { HAND_ROW_DROP_ID } from "../deck/deck";

/** 手牌落点的 id 与判定：落到自己身上是穿上，落到画布底面是放弃，其余交给手牌行。 */

/** 角色详情里的立绘：落到这儿也是穿上。 */
export const ACTOR_PORTRAIT_DROP_ID = "actor-portrait";

/** 画布上玩家那张卡：落到自己身上就算穿上。 */
export const PLAYER_CARD_DROP_ID = "stage-player-card";

/** 画布底面：拖进画布但没落到卡上 = 放弃。手牌行的落区伸进画布一截，需要这一层兜住。 */
export const STAGE_SURFACE_DROP_ID = "stage-surface";

/** `equip` 真的提交；`discard` 这次拖动作废；`hand` 交给手牌行那套重排。 */
export type DropIntent = "equip" | "discard" | "hand";

/** 已装备件拖起来的两种结局：放手回手牌，或者哪儿都不去。 */
export type WornDropIntent = "unequip" | "cancel";

/**
 * 一张牌落到某处想干什么。
 *
 * 牌种在这里分派：能不能穿只看 `wearableSlotOf`（不按大类猜，也不认牌怎么画）。
 * 动作牌加进来时，这是第一个要给出新意图的地方。
 */
export function dropIntent(args: {
  overId: string | null;
  card: Card | undefined;
  /** 换装此刻被挡住（不是自己的回合 / 正在提交 / 内容没声明这个动作）。 */
  blocked: boolean;
}): DropIntent {
  const { overId, card, blocked } = args;
  if (overId === null) {
    return "discard";
  }
  if (overId === PLAYER_CARD_DROP_ID || overId === ACTOR_PORTRAIT_DROP_ID) {
    return !blocked && wearableSlotOf(card) !== undefined ? "equip" : "discard";
  }
  if (overId === STAGE_SURFACE_DROP_ID) {
    return "discard";
  }
  return "hand";
}

/**
 * 身上的一件被拖起来：唯一去处是手牌行。
 *
 * 落在别处（画布、立绘、行键）什么也不做——这一件还在原处，服务端没被碰过。
 * 手牌行只有落区一个 id：行键是「切到哪一行」，与脱下无关，所以不算落点。
 */
export function wornDropIntent(args: {
  overId: string | null;
  /** 换装此刻被挡住（不是自己的回合 / 正在提交 / 内容没声明这个动作）。 */
  blocked: boolean;
}): WornDropIntent {
  if (args.blocked || args.overId !== HAND_ROW_DROP_ID) {
    return "cancel";
  }
  return "unequip";
}

/**
 * 玩家那张卡此刻在不在指针底下：按元素真实矩形判。
 *
 * 不能用 dnd-kit 量好的那份——它忽略 transform，而卡是 `translate(-50%,-50%)` 摆的，
 * 量出来会偏半张卡。`pointer` 是视口坐标（dnd-kit 的 `pointerCoordinates`）。
 */
export function playerCardUnder<
  Container extends { id: unknown; node: { current: Element | null } },
>(containers: readonly Container[], pointer: { x: number; y: number } | null): Container | null {
  if (pointer === null) {
    return null;
  }
  const container = containers.find((entry) => entry.id === PLAYER_CARD_DROP_ID);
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
