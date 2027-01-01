import type { Database } from "../../db/pool";
import { type TraceContext, traceEvent } from "../../var-files/trace";
import { auditPlayerDialogue } from "../agents/dialogue-audit/audit";
import type {
  DialogueAuditResult,
  DialogueContext,
  DialogueJudge,
} from "../agents/dialogue-audit/types";

/**
 * 玩家台词的审核：跑一次裁判，把结论交给调用方决定怎么落账。
 *
 * 它是落账之前的一道闸，不是事后检查：不放行的那几句不会进入游戏。
 * 调用方按结论丢掉台词、保留其余动作，或者整个回合不执行——这个选择不在这里做。
 */
export async function auditPlannedDialogues(input: {
  db: Database;
  trace: TraceContext | undefined;
  context: DialogueContext;
  judge?: DialogueJudge;
}): Promise<DialogueAuditResult> {
  const { db, trace, context, judge } = input;
  const audit = await auditPlayerDialogue(db, context, judge);
  await traceEvent(trace, {
    event: "dialogue_audit",
    allowed: audit.allowed,
    reason: audit.reason,
    categories: audit.categories,
    ...(audit.failureKind ? { failureKind: audit.failureKind } : {}),
    ...(audit.auditId ? { auditId: audit.auditId } : {}),
    latencyMs: audit.latencyMs,
    model: audit.model,
    contentHash: audit.contentHash,
  });
  return audit;
}
