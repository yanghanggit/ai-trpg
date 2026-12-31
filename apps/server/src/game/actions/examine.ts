import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import { describeItems } from "../item-state/describe";
import { toItemState } from "../item-state/project";
import type { ExamineAction } from "../kernel/actor-action";
import { type AddressLookup, actionRef } from "../kernel/addressing/projection";
import type { SignatureSeq } from "../kernel/addressing/refs";
import { assertNotSelf, listActorItems } from "../lookup";
import { appendExamineObservations } from "../observations/broadcast";
import { appendStageMemory } from "../observations/direct";
import { appendPublicMessage } from "../persistence/game-messages";
import type { ActorWithStageRow, Executor } from "../persistence/rows";
import { parseTargetSeq, targetSeqSchema } from "./targets";
import { ACTION_TOOL_NAMES } from "./tool-names";
import type { ResolvedExamine } from "./types";

/**
 * 查看同舞台角色的随身道具：占一次行动且一律留痕，目标必然察觉。
 *
 * 只列随身道具，掉落道具随现场观察；清单只回给查看者自己。
 */
export function buildExamineTool(targetSignatureSeqs: readonly SignatureSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.examine,
      description:
        "把一次查看加入计划：看同舞台目标随身携带的全部道具（含已穿戴的），活人与尸体都能看。看过之后对方会知道你在翻他的东西。",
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

export function parseExamine(args: Record<string, unknown>): ExamineAction {
  return { kind: "examine", targetSignatureSeq: parseTargetSeq(args, ACTION_TOOL_NAMES.examine) };
}

/** 活人与尸体都能查看：尸体留下的装备也要查看才知道。这里只做结构校验，察觉与留在落账期统一。 */
export async function resolveExamine(
  stage: ResolvedExamine["stage"],
  actorRow: ActorWithStageRow,
  action: ExamineAction,
  target: ResolvedExamine["target"],
): Promise<ResolvedExamine> {
  assertNotSelf(target, actorRow.actor.id);
  return { kind: "examine", action, stage, target };
}

export async function applyExamine(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedExamine,
  address: AddressLookup,
  trace?: TraceContext,
): Promise<string> {
  const examiner = { id: actorRow.actor.id, name: actorRow.actor.name };
  const target = { id: resolved.target.id, name: resolved.target.name };

  // 不改道具归属，但公共事件与舞台记忆照记；观察由观察通道写给目标与在场者。
  const content = `${examiner.name}查看了${target.name}随身携带的东西。`;
  await appendPublicMessage(executor, gameId, examiner.id, {
    kind: "examine",
    stageId: resolved.stage.id,
    targetActorId: target.id,
    content,
  });
  await appendExamineObservations(
    executor,
    gameId,
    resolved.stage,
    { actor: examiner, target, concealed: actorRow.actor.concealed },
    trace,
  );
  await appendStageMemory(
    executor,
    gameId,
    resolved.stage.id,
    `# 舞台事件\n${content}`,
    { eventKind: "examine", targetActorId: target.id },
    trace,
  );

  // 清单只回给查看者，随行动事实写进记忆。
  const items = await listActorItems(executor, target.id);
  return `你查看了${actionRef(address(target.id))}随身携带的东西；${actionRef(
    address(target.id),
  )}察觉到了。\n${describeItems({
    items: items.map(toItemState),
    equipment: resolved.target.equipment,
  })}`;
}
