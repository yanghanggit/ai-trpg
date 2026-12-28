import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { describeDropBagItems, describeItems } from "../item-state/describe";
import { toItemState } from "../item-state/project";
import type { InspectAction } from "../kernel/actor-action";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import type { SignatureSeq } from "../kernel/addressing/refs";
import { assertNotSelf, isAlive, listActorItems, listDropBagItems } from "../lookup";
import { appendInspectObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import type { ResolvedInspect } from "../settle-plan/types";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";

/**
 * 查看他人随身携带的道具：与 `steal` / `loot` 同组的动作，不是免费读取。
 *
 * 理由：背包清单是对方的私有信息，白拿清单等于让窃取没有风险。把它做成动作之后，
 * 一次查看要占掉本轮唯一的行动，而且一定惊动目标——先侦察再动手的代价被摆回台面上。
 * 清单本身只有查看者自己知道。
 *
 * 动作名不带对象：`targetSignatureSeq` 已经说明这次看的是角色，以后要看锚点或舞台，
 * 在参数里加对应的 target 即可，不需要再添一个 `inspect_xxx` 动作。
 */
export function buildInspectTool(targetSignatureSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.inspect,
      description:
        "把一次查看加入计划：看同舞台目标随身携带的全部道具（含已穿戴的），活人与尸体都能看；尸体同时显示掉落背包。看过之后对方会知道你在翻他的东西。",
      parameters: {
        type: "object",
        properties: {
          targetSignatureSeq: targetSeqSchema(targetSignatureSeqs, "被查看的同舞台角色的目标序号"),
        },
        required: ["targetSignatureSeq"],
      },
    },
  };
}

export function parseInspect(args: Record<string, unknown>): InspectAction {
  return { kind: "inspect", targetSignatureSeq: parseTargetSeq(args, ACTION_TOOL_NAMES.inspect) };
}

/**
 * 目标可以活着也可以死了：尸体上有什么，正是搜刮前要知道的。
 *
 * 这里只做结构校验，不判定察觉：查看一律留痕，写观察的口径在落账期统一。
 */
export async function resolveInspect(
  stage: ResolvedInspect["stage"],
  actorRow: ActorWithStageRow,
  action: InspectAction,
  target: ResolvedInspect["target"],
): Promise<ResolvedInspect> {
  assertNotSelf(target, actorRow.actor.id);
  return { kind: "inspect", action, stage, target };
}

export async function applyInspect(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedInspect,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<string> {
  const inspector = { id: actorRow.actor.id, name: actorRow.actor.name };
  const target = { id: resolved.target.id, name: resolved.target.name };

  // 查看不改道具归属，但它是发生过的事：公共事件流与舞台记忆都记一笔，
  // 目标与旁观者也因此知道有人翻看过行囊。
  const content = `${inspector.name}查看了${target.name}随身携带的东西。`;
  await appendPublicMessage(executor, gameId, inspector.id, {
    kind: "inspect",
    stageId: resolved.stage.id,
    targetActorId: target.id,
    content,
  });
  await appendInspectObservations(
    executor,
    gameId,
    resolved.stage,
    { actor: inspector, target, concealed: actorRow.actor.concealed },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${content}`,
    { eventKind: "inspect", targetActorId: target.id },
    trace,
  );

  // 清单只回给查看者；它随行动事实写进记忆，下一轮仍然记得对方身上有什么。
  const items = await listActorItems(executor, target.id);
  const sections = [
    describeItems({
      items: items.map(toItemState),
      equipment: resolved.target.equipment,
    }),
  ];
  if (!isAlive(resolved.target)) {
    const dropBag = await listDropBagItems(executor, target.id);
    sections.push(describeDropBagItems(dropBag.map(toItemState)));
  }
  return `你查看了${actionRef(address(target.id))}随身携带的东西；${actionRef(
    address(target.id),
  )}察觉到了。\n${sections.join("\n")}`;
}
