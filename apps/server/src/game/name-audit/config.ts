import { MEMORY_KINDS } from "../memory/kinds";

/**
 * 审计的开关与口径。
 *
 * 默认跳过内容层原样注入的 system prompt 与检索记载：真名边界由建局校验与知识访问
 * 过滤把关；要看这些内容时显式关掉 `skipKinds`。
 */

export const ENV_NAME_AUDIT = "TRPG_AUDIT_NAMES";

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);
export const DEFAULT_SKIP_KINDS = [
  MEMORY_KINDS.actorSystemPrompt,
  MEMORY_KINDS.worldKnowledgeRecall,
  MEMORY_KINDS.personalKnowledgeRecall,
  MEMORY_KINDS.speechExample,
];
export const MAX_RUNTIME_TRACE_EVENTS = 20;

/** 回合级审计只看最近这一段写入；留一点时钟余量，避免 DB 与应用时钟的毫秒差漏掉消息。 */
const RUNTIME_LOOKBACK_MS = 2000;

/** `TRPG_AUDIT_NAMES=1/true/yes/on` 时打开回合级审计。 */
export function nameAuditEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[ENV_NAME_AUDIT]?.trim().toLowerCase();
  return raw !== undefined && TRUE_VALUES.has(raw);
}

/** 回合级的 `since`：留出 DB 与应用时钟的毫秒差。 */
export function nameAuditSince(now: Date = new Date()): Date {
  return new Date(now.getTime() - RUNTIME_LOOKBACK_MS);
}
