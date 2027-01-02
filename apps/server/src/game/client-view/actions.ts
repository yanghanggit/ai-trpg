import { ACTION_NAMES, ACTION_SUMMARIES } from "../actions/catalog";
import { stageOfActor } from "../actor-state/locate";
import { actorTurnContext } from "../agents/actor-turn/context";
import { type ActionGrant, actionMaxTargets } from "../item-state/slots";
import type { ActionKind } from "../kernel/actor-action";
import type { ActorState } from "../kernel/actor-state";
import { nameOf } from "../kernel/addressing/projection";
import { signatureSeqOf } from "../kernel/addressing/refs";
import type { GameStateSlice } from "../kernel/game-state";
import { EQUIPMENT_SLOT_LABELS, type EquipmentSlot } from "../kernel/item-kinds";
import { stageItemNames, stageSceneryChoices } from "../stage-state/zones";

/**
 * 这个角色此刻能用的动作清单：给客户端读，不给模型读。
 *
 * 来源由 `ActionGrant` 列表汇总而来，一个 kind 可以有多条来源；动作本身
 * 仍由 `actorTurnContext.allowed` 派生，与提示词、工具表同源。
 *
 * 目标与舞台引用一律是观察者的称呼（`targets` / `stages`），不给 id、不给真名；
 * 来源带观看者自身道具的 `itemSeq`，供客户端区分同一动作的多个来源实例。
 */
export type ViewerActionSource =
  | { kind: "innate" }
  /** 槽位携带：哪一件、在哪个槽；`slotLabel` 是槽位自己的名字（武器 / 护甲 / 饰品）。 */
  | {
      kind: "slot";
      slot: EquipmentSlot;
      slotLabel: string;
      itemSeq: number;
      item: string;
      maxTargets: number;
    }
  | { kind: "held"; itemSeq: number; item: string; maxTargets: number };

export type ViewerAction = {
  kind: ActionKind;
  /** 短名：牌面与标题用它。 */
  name: string;
  /** 一句说明：详情里读它。 */
  summary: string;
  /** 这个动作的全部来源；同一 kind 可有多条。 */
  sources: ViewerActionSource[];
  /** 所有来源里的最大目标上限；单个来源的上限在 `sources` 上。 */
  maxTargets: number;
  /** 可指向的角色：签名序号 + 观察者称呼。`use` 里含自己。 */
  targets?: { signatureSeq: number; label: string }[];
  /** `move` 能去的相邻舞台：舞台序号 + 展示文案。 */
  stages?: { stageSeq: number; label: string }[];
  /** `use` / `fit` 能作用的布景道具：序号 + 名字。 */
  sceneryItems?: { itemSeq: number; label: string }[];
  /** `pickup` 当前舞台（区域与通路）上的道具名。 */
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
  "examine",
  "loot",
  "give",
];

/** 这个动作的全部来源：固有声明与所有匹配的授予源都列出，不取第一条。 */
function sourcesOf(
  kind: ActionKind,
  actor: Pick<ActorState, "actions">,
  grants: readonly ActionGrant[],
): ViewerActionSource[] {
  const sources: ViewerActionSource[] = [];
  if ((actor.actions as readonly ActionKind[]).includes(kind)) {
    sources.push({ kind: "innate" });
  }
  for (const grant of grants) {
    if (grant.kind !== kind) {
      continue;
    }
    if (grant.carrier === "slot" && grant.slot !== undefined) {
      sources.push({
        kind: "slot",
        slot: grant.slot,
        slotLabel: EQUIPMENT_SLOT_LABELS[grant.slot],
        itemSeq: grant.itemSeq,
        item: grant.itemName,
        maxTargets: grant.maxTargets,
      });
    } else if (grant.carrier === "held") {
      sources.push({
        kind: "held",
        itemSeq: grant.itemSeq,
        item: grant.itemName,
        maxTargets: grant.maxTargets,
      });
    }
  }
  // 引擎授予的 `wait` 等没有角色声明也没有道具来源：按固有展示。
  return sources.length === 0 ? [{ kind: "innate" }] : sources;
}

/**
 * 候选参数：与工具形状同源，都从 `actorTurnContext` 取，不另外查库。
 *
 * 只给「这一下要指向谁 / 哪」的东西。`equip` 与 `unequip` 不给候选：
 * 它们是人的固有动作——「我能不能穿」与「此刻有没有东西可穿」是两件事，
 * 列上道具名就等于把后一件混进了清单。同理，`strike` 这类由装备借出的动作
 * 只写 `sources`（哪件道具），不再重复列一遍道具。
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
  const sceneryItems = stageSceneryChoices(context.current.stage).map(({ seq, name }) => ({
    itemSeq: seq,
    label: name,
  }));
  switch (kind) {
    case "use":
      // 用哪件道具是 `sources` 说的（能力和来源两件事），这里只给能指向谁。
      candidates.targets = [context.current.actor, ...context.others].map(targetRef);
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
      if (sceneryItems.length > 0) {
        candidates.sceneryItems = sceneryItems;
      }
      break;
    case "pickup":
      candidates.stageItems = stageItemNames(context.current.stage);
      break;
    default:
      break;
  }
  return candidates;
}

/** 一个角色此刻的动作清单；顺序由 `ACTION_KINDS` 决定，不随来源合并顺序变化。 */
export function viewerActionsFor(state: GameStateSlice, actor: ActorState): ViewerAction[] {
  // 舞台要就地定位：动作清单里的候选（舞台道具、区域、可去舞台）都按他此刻站的地方算。
  // actor 用调用方给的那一份，其余字段与状态里的同源。
  const { stage } = stageOfActor(state, actor.id);
  const context = actorTurnContext(state, { actor, stage });

  return context.allowed.map((kind) => ({
    kind,
    name: ACTION_NAMES[kind],
    summary: ACTION_SUMMARIES[kind],
    sources: sourcesOf(kind, actor, context.actionGrants),
    maxTargets: actionMaxTargets(context.actionGrants, kind),
    ...candidatesOf(kind, context),
  }));
}
