import {
  type DialogueKind,
  type DraftPickup,
  isDialogueKind,
} from "../../../features/turns/turnDraft";
import { type Card, wearableSlotOf } from "../deck/card";
import { HAND_ROW_DROP_ID, HAND_ROW_DROP_PREFIX } from "../deck/deck";
import type { StagePoint } from "./stageView";

/**
 * 落点的 id 与判定：落到自己身上是穿上、落到人身上是说话、落到容器道具上是拾取、
 * 落到画布底面是放弃，其余交给手牌行。
 */

/** 角色详情里的立绘：落到这儿也是穿上。 */
export const ACTOR_PORTRAIT_DROP_ID = "actor-portrait";

/** 角色详情里的一个装备槽：只有同槽的牌能落进来。 */
export const ACTOR_EQUIP_SLOT_PREFIX = "actor-equip-slot:";

export function actorEquipSlotDropId(slot: string): string {
  return `${ACTOR_EQUIP_SLOT_PREFIX}${slot}`;
}

/** 指针底下那个装备槽的槽位 key。 */
export type EquipSlotDropData = { equipSlot: string };

export function isEquipSlotDrop(id: string): boolean {
  return id.startsWith(ACTOR_EQUIP_SLOT_PREFIX);
}

/** 桌上那张宣告牌自己：拖回手牌就是撤回，落在画布上就是换个地方。 */
export const ANNOUNCE_DRAG_ID = "stage-announce";

/** 桌上那张发出牌自己：落点规则与宣告牌相同。 */
export const EMANATE_DRAG_ID = "stage-emanate";

/** 画布上自己那张卡：落到自己身上就算穿上。 */
export const SELF_CARD_DROP_ID = "stage-self-card";

/**
 * 画布上的在场卡（自己的那张除外）：落到它上面就是给这个人说话。
 *
 * 自己不接对话：`say` / `whisper` 的目标名单里本就没有自己。
 */
export const ACTOR_TARGET_PREFIX = "stage-actor:";

export function actorTargetDropId(actorId: string): string {
  return `${ACTOR_TARGET_PREFIX}${actorId}`;
}

/** 落点上那张卡说的是哪一个人：`signatureSeq` 是可提交的目标序号。 */
export type DialogueTarget = { signatureSeq: number };

/** 桌上那摞对话草稿：整组拖走（换目标 / 撤回）。 */
export function dialoguePileDragId(signatureSeq: number): string {
  return `dialogue-pile:${signatureSeq}`;
}

/** 列表面板里的一张：只拖那一张。 */
const DIALOGUE_CARD_PREFIX = "dialogue-card:";

export function dialogueCardDragId(kind: DialogueKind): string {
  return `${DIALOGUE_CARD_PREFIX}${kind}`;
}

/** 被拖起来的是哪一份对话草稿：整摞没有 `kind`，列表里的一张有。 */
export type DialogueDrag = { from: number; kind?: DialogueKind };

/**
 * 画布底面：别的牌没落到卡上 = 放弃；宣告牌只有这一个落点（放上去就是放下那一句）。
 * 手牌行的落区伸进画布一截，需要这一层兜住。
 */
export const STAGE_SURFACE_DROP_ID = "stage-surface";

/**
 * `equip` 真的提交；`plan-pickup` / `plan-announce` / `plan-dialogue` 写一条草稿；
 * `discard` 这次拖动作废；`hand` 交给手牌行那套重排。
 */
export type DropIntent =
  | "equip"
  | "discard"
  | "hand"
  | "plan-pickup"
  | "plan-announce"
  | "plan-emanate"
  | "plan-dialogue";

/** 区域或通路上的一件道具：道具序号用于提交，容器与展示名用于读数。 */
export type StageItemTarget = DraftPickup;

/** 已装备件拖起来的两种结局：放手回手牌，或者哪儿都不去。 */
export type WornDropIntent = "unequip" | "cancel";

/**
 * 一张牌落到某处想干什么。
 *
 * 牌种在这里分派：能不能穿只看 `wearableSlotOf`（不按大类猜，也不认牌怎么画）；
 * 能不能写 pickup 只看它是不是这个动作。
 */
export function dropIntent(args: {
  overId: string | null;
  /** 指针底下容器里的那件道具：pickup 牌唯一的去向。 */
  overStageItem: StageItemTarget | null;
  /** 指针底下那张在场卡：说话与耳语牌唯一的去向。 */
  overDialogue: DialogueTarget | null;
  /** 指针底下那个装备槽的槽位 key。 */
  overEquipSlot: string | null;
  card: Card | undefined;
  /** 换装此刻被挡住（不是自己的回合 / 正在提交 / 内容没声明这个动作）。 */
  blocked: boolean;
  /** 写 pickup 此刻被挡住（非对话动作位已被占用 / 外观待更新 / 正在提交 / 不是自己的回合）。 */
  planBlocked: boolean;
  /** 放下宣告此刻被挡住（不是自己的回合 / 外观待更新 / 正在提交）。 */
  announceBlocked: boolean;
  /** 放下发出此刻被挡住（门禁与宣告相同）。 */
  emanateBlocked: boolean;
  /** 放下对话此刻被挡住（不是自己的回合 / 外观待更新 / 正在提交）。 */
  dialogueBlocked: boolean;
}): DropIntent {
  const {
    overId,
    overStageItem,
    overDialogue,
    overEquipSlot,
    card,
    blocked,
    planBlocked,
    announceBlocked,
    emanateBlocked,
    dialogueBlocked,
  } = args;
  if (overId === null) {
    return "discard";
  }
  // 落回手牌行永远是「放回手牌」：哪一张都排得动，能不能进第二行由 `pinned` 管。
  if (isHandRow(overId)) {
    return "hand";
  }
  // 宣告牌只有画布底面一个落点：压在别的卡上也算落在画布上。
  if (card?.type === "action" && card.action.kind === "announce") {
    return overId === STAGE_SURFACE_DROP_ID && !announceBlocked ? "plan-announce" : "discard";
  }
  if (card?.type === "action" && card.action.kind === "emanate") {
    return overId === STAGE_SURFACE_DROP_ID && !emanateBlocked ? "plan-emanate" : "discard";
  }
  // 说话与耳语只认人：落到画布别处就是什么也没发生，牌回手牌。
  if (card?.type === "action" && isDialogueKind(card.action.kind)) {
    return overDialogue !== null && !dialogueBlocked ? "plan-dialogue" : "discard";
  }
  if (overStageItem !== null && card?.type === "action" && card.action.kind === "pickup") {
    return planBlocked ? "discard" : "plan-pickup";
  }
  if (overEquipSlot !== null) {
    // 槽位由道具大类定，拖错槽不接。
    return !blocked && wearableSlotOf(card)?.key === overEquipSlot ? "equip" : "discard";
  }
  if (overId === SELF_CARD_DROP_ID || overId === ACTOR_PORTRAIT_DROP_ID) {
    return !blocked && wearableSlotOf(card) !== undefined ? "equip" : "discard";
  }
  if (overId === STAGE_SURFACE_DROP_ID) {
    return "discard";
  }
  return "hand";
}

/** 落点此刻占的框：屏幕坐标，四条边。 */
export type DropRect = { left: number; top: number; right: number; bottom: number };

/** 一个落点与它此刻的框。 */
export type DropFrame = { id: string; rect: DropRect };

/**
 * 牌心压在哪些落点上：框放宽 `pad`（压到边就算），几个都中时按中心距离从近到远。
 *
 * 按牌心而不按指针：牌比指头大，玩家看的是这张牌压没压到那个人。
 */
export function framesUnder(
  frames: readonly DropFrame[],
  center: StagePoint,
  pad: number,
): DropFrame[] {
  return frames
    .map((frame) => ({ frame, distance: centerDistance(frame.rect, center) }))
    .filter(({ frame }) => inside(frame.rect, center, pad))
    .sort((left, right) => left.distance - right.distance)
    .map(({ frame }) => frame);
}

function inside(rect: DropRect, point: StagePoint, pad: number): boolean {
  return (
    point.x >= rect.left - pad &&
    point.x <= rect.right + pad &&
    point.y >= rect.top - pad &&
    point.y <= rect.bottom + pad
  );
}

function centerDistance(rect: DropRect, point: StagePoint): number {
  return Math.hypot(point.x - (rect.left + rect.right) / 2, point.y - (rect.top + rect.bottom) / 2);
}

/**
 * 一般的拖动（道具、盖牌、身上的一件）能不能落在它上面。
 *
 * 在场卡只接对话；画布底面与自己那张卡各有各的处理，都不在这一档里。
 */
export function isGeneralDrop(id: string): boolean {
  return (
    id !== SELF_CARD_DROP_ID && id !== STAGE_SURFACE_DROP_ID && !id.startsWith(ACTOR_TARGET_PREFIX)
  );
}

/** 指针底下是不是手牌行（行本身或某一条行键）：几条拖动共用这一条判断。 */
export function isHandRow(overId: string | null): boolean {
  return overId === HAND_ROW_DROP_ID || (overId?.startsWith(HAND_ROW_DROP_PREFIX) ?? false);
}

/**
 * 桌上那张宣告牌被拖起来：拖回手牌是撤回，落在画布上是换位置，
 * 落在别处（立绘、别人的卡、卡槽）什么也不做。
 */
export type AnnounceDropIntent = "withdraw" | "move" | "cancel";

export function announceDropIntent(args: {
  overId: string | null;
  /** 此刻能不能动这张牌：不能动就原样留着。 */
  blocked: boolean;
}): AnnounceDropIntent {
  if (args.blocked || args.overId === null) {
    return "cancel";
  }
  if (isHandRow(args.overId)) {
    return "withdraw";
  }
  return args.overId === STAGE_SURFACE_DROP_ID ? "move" : "cancel";
}

/**
 * 对话草稿被拖起来（桌上那摞整组，或列表面板里的一张）：
 * 拖回手牌是撤回，落到别人身上是换目标，别处什么也不做。
 */
export type DialogueDropIntent = "retarget" | "withdraw" | "cancel";

export function dialogueDropIntent(args: {
  overId: string | null;
  overDialogue: DialogueTarget | null;
  /** 这一拖原来挂在谁身上：落回他自己身上等于没动。 */
  from: number;
  /** 此刻能不能动它：不能动就原样留着。 */
  blocked: boolean;
}): DialogueDropIntent {
  if (args.blocked) {
    return "cancel";
  }
  if (args.overDialogue !== null) {
    return args.overDialogue.signatureSeq === args.from ? "cancel" : "retarget";
  }
  return isHandRow(args.overId) ? "withdraw" : "cancel";
}

/**
 * 盖在道具上的那张拾取牌被拖下来：落到另一件道具上就是改拾那一件，
 * 落到别处就是撤回（那一张本来就还在手牌里）。
 */
export type CoverDropIntent = "replan" | "unplan";

export function coverDropIntent(args: { overStageItem: StageItemTarget | null }): CoverDropIntent {
  return args.overStageItem === null ? "unplan" : "replan";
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
 * 自己那张卡此刻在不在指针底下：按元素真实矩形判。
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

/** 发出牌与宣告牌共用同一套桌上落点规则。 */
export const emanateDropIntent = announceDropIntent;
