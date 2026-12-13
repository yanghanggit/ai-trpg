import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { actorSignatures, appearances } from "../../db/schema";
import { GameError } from "../errors";
import type { AppearanceVisibleEffect, AppearanceWornItem } from "../kernel/types";
import type { Executor } from "./rows";

/**
 * 外观记录与情景条件记录是同一形状：append-only，旧行只写 `superseded_at`，
 * 每个签名 / actor 同时只有一条当前行。
 *
 * 外观是锁定公式 `f(stylePack, form, worn[], conditions)` 的产物，所以每行自带
 * 输入哈希 `key`：同 key 即同一张快照，不需要重算。`input` 保存生成那一刻的
 * 结构化输入，够复盘即可——它不再复制整份记忆。
 */

/**
 * 生成外观那一刻的输入快照。
 *
 * seed 分支只记内容来源；runtime 分支记锁定公式的四个分量与工具 / 样式指纹，
 * 不存 prompt 消息：外观不读记忆，输入本来就只有这几百字节。
 */
export type AppearanceInput =
  | {
      source: "seed";
      contentKey: string;
      contentVersion: string;
      actorKey: string;
      form: string;
      /** 种子没写 appearance 时为 true，text 回退为 form。 */
      fallback: boolean;
    }
  | {
      source: "runtime";
      /** provider 未暴露模型名时为 null。 */
      model: string | null;
      /** 产出这段文本的渲染器指纹。 */
      renderer: string;
      /** 输入哈希：同 key 复用同一段文本。 */
      key: string;
      /** 样式包的哈希；内容版一变，旧文本就不该再被命中。 */
      styleHash: string;
      contentVersion: string;
      form: string;
      worn: readonly AppearanceWornItem[];
      /** 这一轮进公式的可见效果；时长不在里面。 */
      effects: readonly AppearanceVisibleEffect[];
      /** 这一轮消费的条件行 key；活人是常量。 */
      conditionsKey: string;
      /** 条件的结构快照，便于这条记录单独复盘。 */
      conditions: {
        posture: string | null;
        surface: string | null;
        structure: string | null;
      };
      /** 渲染用的任务文本；体积等于几个分量之和，保留它是为了可复盘。 */
      inputMessage: string;
      /** 这次是命中已有快照（没调模型）还是新生成。 */
      reused: boolean;
    }
  | {
      /** 从快照分叉时原样搬回的文本，不重算：重算会改掉快照那一刻的样子。 */
      source: "restore";
      snapshotId: string;
      sourceGameId: string;
      contentVersion: string;
    };

export type AppearanceWrite = {
  gameId: string;
  actorId: string;
  /** 必须仍是当前签名；不一致即报错，由调用方重读重算。 */
  signatureId: string;
  text: string;
  /** 锁定公式的输入哈希；seed 行没有。 */
  key?: string | null;
  input: AppearanceInput;
  now: Date;
};

/** 写一条当前外观，并把同一签名的旧当前行标记为已取代。 */
export async function recordAppearance(
  executor: Executor,
  write: AppearanceWrite,
): Promise<string> {
  const [signature] = await executor
    .select({ id: actorSignatures.id })
    .from(actorSignatures)
    .where(
      and(
        eq(actorSignatures.id, write.signatureId),
        eq(actorSignatures.actorId, write.actorId),
        isNull(actorSignatures.endedAt),
      ),
    )
    .limit(1);
  if (!signature) {
    throw new GameError(
      "invalid_state",
      `外观写入的签名已不是当前签名: ${write.actorId} / ${write.signatureId}`,
    );
  }

  await executor
    .update(appearances)
    .set({ supersededAt: write.now })
    .where(and(eq(appearances.signatureId, signature.id), isNull(appearances.supersededAt)));

  const id = randomUUID();
  await executor.insert(appearances).values({
    id,
    gameId: write.gameId,
    signatureId: signature.id,
    text: write.text,
    source: write.input.source,
    key: write.key ?? null,
    input: write.input,
    createdAt: write.now,
  });
  return id;
}

/** 某个签名的当前外观行；没有时返回 undefined（调用方决定算不算错误）。 */
export async function currentAppearance(
  executor: Executor,
  signatureId: string,
): Promise<typeof appearances.$inferSelect | undefined> {
  const [row] = await executor
    .select()
    .from(appearances)
    .where(and(eq(appearances.signatureId, signatureId), isNull(appearances.supersededAt)))
    .limit(1);
  return row;
}

/**
 * 这个签名下是否已经渲染过同一张快照。
 *
 * 同 key 的历史行可以原样复用：输入一样，文本按定义一样。「穿回原样」因此是一次
 * 文本复用加一行新记录，不必再问模型。
 */
export async function findAppearanceByKey(
  executor: Executor,
  signatureId: string,
  key: string,
): Promise<typeof appearances.$inferSelect | undefined> {
  const [row] = await executor
    .select()
    .from(appearances)
    .where(and(eq(appearances.signatureId, signatureId), eq(appearances.key, key)))
    .orderBy(desc(appearances.createdAt))
    .limit(1);
  return row;
}
