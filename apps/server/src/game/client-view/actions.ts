import { ACTION_SUMMARIES } from "../actions";
import { stageOfActor } from "../actor-state";
import { actorTurnContext } from "../agents/actor-turn/context";
import {
  type ActionGrant,
  actionMaxTargets,
  carriedActions,
  type HeldActionGrant,
  heldActions,
} from "../item-state";
import type { ActionKind, ActorState, EquipmentSlot, GameStateSlice } from "../kernel/types";
import { stageItemNames } from "../stage-state/describe";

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
  | { kind: "slot"; slot: EquipmentSlot; item: string }
  | { kind: "held"; item: string };

export type ViewerAction = {
  kind: ActionKind;
  summary: string;
  source: ViewerActionSource;
  /** 一次最多指向几个目标；多目标动作（横扫）才读得出大于 1 的值。 */
  maxTargets: number;
  /** 可指向的角色（观察者称呼）。`use` 里含自己。 */
  targets?: string[];
  /** `equip` / `use` 能用的道具名。 */
  items?: string[];
  /** `unequip` 已占用的槽位。 */
  slots?: EquipmentSlot[];
  /** `move` 能去的相邻舞台。 */
  stages?: string[];
  /** `fit` / `pickup` 能作用的锚点标签。 */
  anchors?: string[];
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
  actor: Pick<ActorState, "actions">,
  slots: readonly ActionGrant[],
  held: readonly HeldActionGrant[],
): ViewerActionSource {
  if ((actor.actions as readonly ActionKind[]).includes(kind)) {
    return { kind: "innate" };
  }
  const slot = slots.find((grant) => grant.kind === kind);
  if (slot !== undefined) {
    return { kind: "slot", slot: slot.slot, item: slot.itemName };
  }
  const hold = held.find((grant) => grant.kind === kind);
  if (hold !== undefined) {
    return { kind: "held", item: hold.itemName };
  }
  // 走到这里说明清单与来源对不上；宁可标成固有，也不编一个来源出来。
  return { kind: "innate" };
}

/** 候选参数：与工具形状同源，都从 `actorTurnContext` 取，不另外查库。 */
function candidatesOf(kind: ActionKind, context: ReturnType<typeof actorTurnContext>) {
  const candidates: Partial<ViewerAction> = {};
  if (TARGET_ACTION_KINDS.includes(kind)) {
    candidates.targets = context.targets;
  }
  const anchors = context.current.stage.anchors.map((anchor) => anchor.label);
  switch (kind) {
    case "use":
      candidates.targets = context.selfAndTargets;
      candidates.items = context.triggerItems.use;
      break;
    case "equip":
      candidates.items = context.wearableItemNames;
      break;
    case "unequip":
      candidates.slots = context.occupiedSlots;
      break;
    case "move":
      candidates.stages = context.stageRefs;
      break;
    case "fit":
      candidates.anchors = anchors;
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
  const context = actorTurnContext(state, stageOfActor(state, actor.id));
  const slots = carriedActions(actor);
  const held = heldActions(actor);

  return context.allowed.map((kind) => ({
    kind,
    summary: ACTION_SUMMARIES[kind],
    source: sourceOf(kind, actor, slots, held),
    maxTargets: actionMaxTargets(actor, kind),
    ...candidatesOf(kind, context),
  }));
}
