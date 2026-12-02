import { createHash } from "node:crypto";
import type { LoadedMemory } from "../../memory";

/**
 * 情景条件的输入哈希。
 *
 * 条件是外观锁定公式的第四个输入，所以它自己也要能被「同一个输入 → 同一行」判中：
 * 同 key 就不再推理。活人的条件是常量（不带记忆），死人的条件才把记忆游标算进去，
 * 因为压缩会重写记忆，不能让同一具尸体在压缩后被误判成「输入没变」。
 */

export type ConditionKeyInput = {
  form: string;
  /** 致死方式枚举；活着为 null。 */
  cause: string | null;
  contentVersion: string;
  /** 借来的记忆在生成时的位置；活着传 `-`。 */
  memoryCursor: string;
};

export function conditionKey(input: ConditionKeyInput): string {
  return digest("conditions:v1", [
    input.form,
    input.cause ?? "-",
    input.contentVersion,
    input.memoryCursor,
  ]);
}

/**
 * 兜底条件的 key：推理失败时写下的「死了，但没有任何细节」。
 *
 * 它刻意不含记忆游标——失败会重试，而每次重试的记忆都在变；如果 key 跟着变，
 * 兜底行会一次次追加，尸体状态反而更不稳定。
 */
export function fallbackConditionKey(input: {
  life: string;
  form: string;
  cause: string | null;
}): string {
  return digest("conditions:fallback:v1", [input.life, input.form, input.cause ?? "-"]);
}

/**
 * 记忆游标：条数与最后写入时间。
 *
 * 压缩会删消息并刷新 `updatedAt`，两者任一变化都算输入变了。
 */
export function memoryCursorOf(memory: LoadedMemory): string {
  return `${memory.messages.length}:${memory.row.updatedAt.getTime()}`;
}

function digest(prefix: string, parts: readonly string[]): string {
  return createHash("sha256")
    .update([prefix, ...parts].join("\n"))
    .digest("hex");
}
