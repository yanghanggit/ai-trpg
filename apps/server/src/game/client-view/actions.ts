import { ACTION_NAMES, ACTION_SUMMARIES } from "../actions";
import { stageOfActor } from "../actor-state/locate";
import { actorTurnContext } from "../agents/actor-turn/context";
import {
  type ActionGrant,
  actionMaxTargets,
  carriedActions,
  type HeldActionGrant,
  heldActions,
} from "../item-state/slots";
import type { ActionKind } from "../kernel/actor-action";
import type { ActorState } from "../kernel/actor-state";
import { nameOf } from "../kernel/addressing/projection";
import { signatureSeqOf } from "../kernel/addressing/refs";
import type { GameStateSlice } from "../kernel/game-state";
import { EQUIPMENT_SLOT_LABELS, type EquipmentSlot } from "../kernel/item-kinds";
import { stageItemNames } from "../stage-state/anchors";
import { stageSceneryChoices } from "../stage-state/gates";

/**
 * 这个角色此刻能用的动作清单：给客户端读，不给模型读。
 *
 * 来源有三处，合并规则只存在于 `actorTurnContext.allowed`（固有 ∪ 槽位携带 ∪ 持有携带）——
 * 这里不重新拼一遍，只把它翻成客户端能直接用的一行：动作、说明、来源、候选、目标上限。
 * 同一份清单同时喂着提示词与工具表，所以「界面说能做、提交却被拒」这类错位不会在这里发生。
 *
 * 引用一律是观察者的称呼（`targets` / `stages`），不给 id、不给真名：这是观看者投影的一部分，
 * 不是控制面读数。
 */
export type ViewerActionSource =
  | { kind: "innate" }
  /** 槽位携带：哪一件、在哪个槽；`slotLabel` 是槽位自己的名字（武器 / 护甲 / 饰品）。 */
  | { kind: "slot"; slot: EquipmentSlot; slotLabel: string; item: string }
  | { kind: "held"; item: string };

export type ViewerAction = {
  kind: ActionKind;
  /** 短名：牌面与标题用它。 */
  name: string;
  /** 一句说明：详情里读它。 */
  summary: string;
  source: ViewerActionSource;
  /** 一次最多指向几个目标；多目标动作（横扫）才读得出大于 1 的值。 */
  maxTargets: number;
  /** 可指向的角色：签名序号 + 观察者称呼。`use` 里含自己。 */
  targets?: { signatureSeq: number; label: string }[];
  /** `move` 能去的相邻舞台：舞台序号 + 展示文案。 */
  stages?: { stageSeq: number; label: string }[];
  /** `fit` / `pickup` 能作用的锚点名字。 */
  anchors?: string[];
  /** `use` / `fit` 能作用的布景道具：序号 + 名字。 */
  sceneryItems?: { itemSeq: number; label: string }[];
  /** `pickup` 舞台上散落的道具名。 */
  stageItems?: string[];
};

/** 需要目标名单的动作；`use` 另算（它能指向自己）。 */
const TARGET_ACTION_KINDS: readonly ActionKind[] = [
  "say",
  "whisper",
  "strike",
  "cleave",
  "brawl",
  "steal",
  "inspect",
  "loot",
  "give",
];

/** 这个动作是从哪儿来的：固有优先，其次槽位，最后持有。 */
function sourceOf(
  kind: ActionKind,
  actor: Pick<ActorState, "actions" | "items">,
  slots: readonly ActionGrant[],
  held: readonly HeldActionGrant[],
): ViewerActionSource {
  if ((actor.actions as readonly ActionKind[]).includes(kind)) {
    return { kind: "innate" };
  }
  const slot = slots.find((grant) => grant.kind === kind);
  if (slot !== undefined) {
    const item = actor.items.find((candidate) => candidate.seq === slot.itemSeq);
    return {
      kind: "slot",
      slot: slot.slot,
      slotLabel: EQUIPMENT_SLOT_LABELS[slot.slot],
      item: item?.name ?? `道具 ${slot.itemSeq}`,
    };
  }
  const hold = held.find((grant) => grant.kind === kind);
  if (hold !== undefined) {
    const item = actor.items.find((candidate) => candidate.seq === hold.itemSeq);
    return { kind: "held", item: item?.name ?? `道具 ${hold.itemSeq}` };
  }
  // 走到这里说明清单与来源对不上；宁可标成固有，也不编一个来源出来。
  return { kind: "innate" };
}

/**
 * 候选参数：与工具形状同源，都从 `actorTurnContext` 取，不另外查库。
 *
 * 只给「这一下要指向谁 / 哪」的东西。`equip` 与 `unequip` 不给候选：
 * 它们是人的固有动作——「我能不能穿」与「此刻有没有东西可穿」是两件事，
 * 列上道具名就等于把后一件混进了清单。同理，`strike` 这类由装备借出的动作
 * 只写 `source`（哪件武器），不再重复列一遍道具。
 */
function candidatesOf(kind: ActionKind, context: ReturnType<typeof actorTurnContext>) {
  const candidates: Partial<ViewerAction> = {};
  const targetRef = (actor: ActorState) => ({
    signatureSeq: signatureSeqOf(actor.signature.seq),
    label: nameOf(context.address(actor.id)),
  });
  if (TARGET_ACTION_KINDS.includes(kind)) {
    candidates.targets = context.others.map(targetRef);
  }
  const anchors = context.current.stage.anchors.map((anchor) => anchor.name);
  const sceneryItems = stageSceneryChoices(context.current.stage).map(({ seq, name }) => ({
    itemSeq: seq,
    label: name,
  }));
  switch (kind) {
    case "use":
      // 用哪件道具是 `source` 说的（能力和来源两件事），这里只给能指向谁。
      candidates.targets = [context.current.actor, ...context.others].map(targetRef);
      candidates.anchors = anchors;
      if (sceneryItems.length > 0) {
        candidates.sceneryItems = sceneryItems;
      }
      break;
    case "move":
      candidates.stages = context.stageRefs.map((ref) => ({
        stageSeq: ref.stageSeq,
        label: ref.displayLabel,
      }));
      break;
    case "fit":
      candidates.anchors = anchors;
      if (sceneryItems.length > 0) {
        candidates.sceneryItems = sceneryItems;
      }
      break;
    case "pickup":
      candidates.anchors = anchors;
      candidates.stageItems = stageItemNames(context.current.stage);
      break;
    default:
      break;
  }
  return candidates;
}

/** 一个角色此刻的动作清单；顺序由 `ACTION_KINDS` 决定，不随来源合并顺序变化。 */
export function viewerActionsFor(state: GameStateSlice, actor: ActorState): ViewerAction[] {
  // 舞台要就地定位：动作清单里的候选（舞台道具、锚点、可去舞台）都按他此刻站的地方算。
  // actor 用调用方给的那一份，其余字段与状态里的同源。
  const { stage } = stageOfActor(state, actor.id);
  const context = actorTurnContext(state, { actor, stage });
  const slots = carriedActions(actor);
  const held = heldActions(actor);

  return context.allowed.map((kind) => ({
    kind,
    name: ACTION_NAMES[kind],
    summary: ACTION_SUMMARIES[kind],
    source: sourceOf(kind, actor, slots, held),
    maxTargets: actionMaxTargets(actor, kind),
    ...candidatesOf(kind, context),
  }));
}
