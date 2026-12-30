import { ACTION_KINDS, allowedActionKinds } from "../../actions";
import type { ActorWithStage } from "../../actor-state/locate";
import { perceivedOthersInStage } from "../../actor-state/perception";
import { itemChoiceOf } from "../../item-state/choice";
import { isWearable } from "../../item-state/project";
import {
  actionMaxTargets,
  equippedItemActions,
  equippedItems,
  equippedSlotOf,
  heldItemActions,
} from "../../item-state/slots";
import type { ActionKind } from "../../kernel/actor-action";
import type { ActorState } from "../../kernel/actor-state";
import { type AddressLookup, addressLookupFor } from "../../kernel/addressing/projection";
import { type SignatureSeq, signatureSeqOf } from "../../kernel/addressing/refs";
import { AFFIX_TRIGGER_KINDS, type AffixTriggerKind, itemsWithTrigger } from "../../kernel/affixes";
import type { GameStateSlice } from "../../kernel/game-state";
import type { ItemChoice } from "../../kernel/item-state";
import { type ActorStageRef, adjacentStageRefsForActor, moveExitsForActor } from "./observed-stage";

/**
 * 一个 actor 回合里「看得到什么、能做什么」的全部派生结果。
 *
 * 任务提示词与工具表都从这里取：同一份 targets / allowed / 道具候选不会各算一遍，
 * 也就不会出现提示词里说能做、工具里却没有的错位。
 *
 * 只有读取，不含任何 LLM 或写入：测试可以直接构造 state 断言这里的输出。
 */
export type ActorTurnContext = {
  state: GameStateSlice;
  current: ActorWithStage;
  /** 可移动到的相邻舞台序号。 */
  stageRefs: ActorStageRef[];
  /** 可走的出口：通路名字 + 目标引用。 */
  moveExits: ReturnType<typeof moveExitsForActor>;
  /** 同舞台的其他角色，尸体也在内。 */
  others: ActorState[];
  /** 本 actor 视角的地址解析。 */
  address: AddressLookup;
  /** 自己的目标序号，写进提示词供模型在行动里指认自己。 */
  selfSignatureSeq: SignatureSeq;
  /** 可作用对象：同舞台他人的目标序号。 */
  targets: SignatureSeq[];
  /** `use` 能指向的角色：自己与同舞台他人。 */
  selfAndTargets: SignatureSeq[];
  /** 本回合真正会出现在工具列表里的动作：固有动作 ∪ 槽位携带 ∪ 持有携带。 */
  allowed: ActionKind[];
  /** 自己持有的全部道具候选：give 等动作按序号指认。 */
  ownItems: ItemChoice[];
  /**
   * 本回合各触发能拿哪些道具：身上那件道具声明了这个触发的词缀，它就在名单里。
   *
   * 与触发清单同源，新增触发不需要在这里加字段。
   */
  triggerItems: Record<AffixTriggerKind, ItemChoice[]>;
  /** 能换上的道具：可穿戴、且此刻没穿着（重复穿同一件会被拒）。 */
  wearableItems: ItemChoice[];
  /** 穿着中的道具，`unequip` 的候选。 */
  wornItems: ItemChoice[];
  /** 每个动作的目标上限：由授予那个动作的道具声明，没授予者或没声明时为 1。 */
  actionCaps: Record<ActionKind, number>;
};

export function actorTurnContext(state: GameStateSlice, current: ActorWithStage): ActorTurnContext {
  const others = perceivedOthersInStage(current.stage, current.actor.id);
  const address = addressLookupFor(state, current.actor, current.stage);
  const targets = others.map((actor) => signatureSeqOf(actor.signature.seq));
  const selfSignatureSeq = signatureSeqOf(current.actor.signature.seq);
  const slotActions = equippedItemActions(current.actor);
  const triggerItems = Object.fromEntries(
    AFFIX_TRIGGER_KINDS.map((trigger) => [
      trigger,
      itemsWithTrigger(current.actor.items, trigger).map(itemChoiceOf),
    ]),
  ) as Record<AffixTriggerKind, ItemChoice[]>;
  return {
    state,
    current,
    stageRefs: adjacentStageRefsForActor(state, current),
    moveExits: moveExitsForActor(state, current),
    others,
    address,
    selfSignatureSeq,
    targets,
    selfAndTargets: [selfSignatureSeq, ...targets],
    allowed: allowedActionKinds(current.actor.actions, slotActions, heldItemActions(current.actor)),
    ownItems: current.actor.items.map(itemChoiceOf),
    triggerItems,
    wearableItems: current.actor.items
      .filter(
        (item) =>
          isWearable(item) && equippedSlotOf(current.actor.equipment, item.seq) === undefined,
      )
      .map(itemChoiceOf),
    wornItems: equippedItems(current.actor).map(({ item }) => itemChoiceOf(item)),
    actionCaps: Object.fromEntries(
      ACTION_KINDS.map((kind) => [kind, actionMaxTargets(current.actor, kind)]),
    ) as Record<ActionKind, number>,
  };
}
