import { createHash } from "node:crypto";
import type { Database } from "../../../db/pool";
import { DEEPSEEK_MODEL_FLASH } from "../../../deepseek/client";
import {
  type DialogueCategory,
  type DialogueFailureKind,
  insertDialogueBlock,
} from "../../persistence/dialogue-blocks";
import { DEFAULT_DIALOGUE_JUDGE, DialogueJudgeError } from "./judge";
import type { DialogueAuditResult, DialogueContext, DialogueJudge, DialogueVerdict } from "./types";

/**
 * 审核玩家这一回合的全部台词：跑裁判，被拒或不可用时先把每一句写进黑名单，再返回结论。
 *
 * 整批一个结论——任一句违规就整批不放行，调用方据此决定是丢掉这几句还是整个回合不执行。
 * 放行的台词不落库；每次调用都是独立的 system + task 消息，不读 agent memory。
 * 「审核不可用」与「审核拒绝」都挡住台词，但落库原因不同，复盘时能分辨是内容违规还是裁判坏了。
 */

/** 审核器自己坏了时的固定说法：与内容违规分开，客户端据此区分 503 与 422。 */
export const DIALOGUE_AUDIT_UNAVAILABLE_REASON = "审核暂时不可用，本次台词未进入游戏";

/** 审这一回合要审的那几句；结论是整批的，黑名单逐句留档。 */
export async function auditPlayerDialogue(
  db: Database,
  context: DialogueContext,
  judge: DialogueJudge = DEFAULT_DIALOGUE_JUDGE,
): Promise<DialogueAuditResult> {
  const startedAt = performance.now();
  const contentHash = hashOf(context.lines.map((line) => line.message));

  let verdict: DialogueVerdict;
  try {
    verdict = await judge({
      lines: context.lines.map((line) => ({ actionKind: line.actionKind, message: line.message })),
      actorName: context.actorName,
      stageName: context.stageName,
      world: context.world,
    });
  } catch (error) {
    const failureKind: DialogueFailureKind =
      error instanceof DialogueJudgeError ? error.failureKind : "judge_error";
    const latencyMs = Math.round(performance.now() - startedAt);
    const auditId = await insertBlocks(db, context, {
      categories: [],
      reason: DIALOGUE_AUDIT_UNAVAILABLE_REASON,
      failureKind,
      latencyMs,
    });

    return {
      allowed: false,
      reason: DIALOGUE_AUDIT_UNAVAILABLE_REASON,
      categories: [],
      failureKind,
      auditId,
      latencyMs,
      contentHash,
      model: DEEPSEEK_MODEL_FLASH,
    };
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  if (verdict.allowed) {
    return {
      allowed: true,
      reason: verdict.reason,
      categories: [],
      latencyMs,
      contentHash,
      model: DEEPSEEK_MODEL_FLASH,
    };
  }

  const auditId = await insertBlocks(db, context, {
    categories: verdict.categories,
    reason: verdict.reason,
    latencyMs,
  });

  return {
    allowed: false,
    reason: verdict.reason,
    categories: verdict.categories,
    auditId,
    latencyMs,
    contentHash,
    model: DEEPSEEK_MODEL_FLASH,
  };
}

/** 一步到位的哈希：整批按顺序拼起来，用来对账同一批台词。 */
function hashOf(messages: readonly string[]): string {
  return createHash("sha256").update(messages.join("\u0000")).digest("hex");
}

/**
 * 被挡下的台词逐句落库，返回第一句的记录 id。
 *
 * 一句一行而不是一行存整批：复盘时要按句看是哪一句越界；只给 id 是为了客户端能引用一次审核。
 */
async function insertBlocks(
  db: Database,
  context: DialogueContext,
  detail: {
    categories: readonly DialogueCategory[];
    reason: string;
    failureKind?: DialogueFailureKind;
    latencyMs: number;
  },
): Promise<string> {
  let first = "";
  for (const line of context.lines) {
    const auditId = await insertDialogueBlock(db, {
      gameId: context.gameId,
      actorId: context.actorId,
      playerId: context.playerId,
      actionKind: line.actionKind,
      targetActorId: line.targetActorId ?? null,
      content: line.message,
      contentHash: hashOf([line.message]),
      categories: [...detail.categories],
      reason: detail.reason,
      ...(detail.failureKind === undefined ? {} : { failureKind: detail.failureKind }),
      model: DEEPSEEK_MODEL_FLASH,
      latencyMs: detail.latencyMs,
    });
    first = first.length === 0 ? auditId : first;
  }
  return first;
}
