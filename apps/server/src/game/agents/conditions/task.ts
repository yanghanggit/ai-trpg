import type { Database } from "../../../db/pool";
import { DEFAULT_CONDITIONS_MAX_ROUNDS } from "../../default-rounds";
import { GameError } from "../../errors";
import {
  type ConditionInput,
  type ConditionLife,
  listCurrentConditions,
  recordConditions,
} from "../../persistence/conditions";
import { bumpGameVersion, lockGameRow } from "../../persistence/games";
import type { MemoryTarget } from "../bypass";
import { renderWithMemory } from "../bypass";
import { conditionKey, fallbackConditionKey, memoryCursorOf } from "./key";
import { buildSubmitConditionsTool, type ConditionFacts, parseConditions } from "./tool";
import type { ConditionsOptions, ConditionsOutcome, ConditionsTask } from "./types";

/**
 * 情景条件任务的骨架：按输入哈希判命中 → 生成 → 落账。
 *
 * 它是唯一还借记忆的推理：记忆只在这里进来一次，产出一段短事实；
 * 外观只消费这段事实，不再碰记忆。见 `docs/appearance.md`。
 *
 * 失败必须留一条兜底条件（死了、没有细节），否则后两段（外观、掉落）会读到
 * 活人的条件，把「这具尸体为什么长这样」变成一条假事实。
 */
export async function runConditionsTask(
  db: Database,
  target: MemoryTarget,
  task: ConditionsTask,
  options: ConditionsOptions,
): Promise<ConditionsOutcome> {
  const { actor, state } = target;
  const maxRounds = options.maxRounds ?? DEFAULT_CONDITIONS_MAX_ROUNDS;
  const key = conditionKey({
    form: actor.signature.form,
    cause: task.cause,
    contentVersion: state.game.contentVersion,
    memoryCursor: memoryCursorOf(target.memory),
  });

  // 输入没变就是同一行：append-only 记的是条件变过几次，不是调用过几次。
  const [current] = await listCurrentConditions(db, [actor.id]);
  if (current?.key === key) {
    return { ok: true, conditionId: current.id, reused: true };
  }

  const rendered = await renderWithMemory<ConditionFacts>(
    target,
    {
      inputMessage: task.inputMessage,
      maxRounds,
      tool: buildSubmitConditionsTool(),
      parse: (args) => parseConditions(args, target.actorNames),
      label: "情景条件",
    },
    options,
  );

  if (rendered.value === null) {
    const conditionId = await writeCondition(db, target, {
      key: fallbackConditionKey({
        life: task.life,
        form: actor.signature.form,
        cause: task.cause,
      }),
      life: task.life,
      cause: task.cause,
      facts: null,
      task: "fallback",
      maxRounds,
      inputMessage: task.inputMessage,
    });
    return {
      ok: false,
      conditionId,
      reused: false,
      reason: rendered.reason ?? "未生成情景条件",
    };
  }

  const conditionId = await writeCondition(db, target, {
    key,
    life: task.life,
    cause: task.cause,
    facts: rendered.value,
    task: task.label,
    maxRounds,
    inputMessage: task.inputMessage,
  });
  return { ok: true, conditionId, reused: false };
}

type ConditionWriteTask = {
  key: string;
  life: ConditionLife;
  cause: string | null;
  facts: ConditionFacts | null;
  /** 审计快照里的任务标签。 */
  task: string;
  maxRounds: number;
  inputMessage: string;
};

/** 落账：锁局、确认还在跑、写当前条件。与外观落账同一种事务形状。 */
async function writeCondition(
  db: Database,
  target: MemoryTarget,
  write: ConditionWriteTask,
): Promise<string> {
  const { state, actor, memory } = target;
  const now = new Date();
  const input: ConditionInput = {
    task: write.task,
    form: actor.signature.form,
    cause: write.cause,
    memoryCursor: memoryCursorOf(memory),
    contentVersion: state.game.contentVersion,
    // provider 契约尚未暴露模型名；先留空，不为审计改 LLM 基建。
    model: null,
  };

  return db.transaction(async (tx) => {
    const game = await lockGameRow(tx, state.game.id);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${state.game.id}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能更新情景条件: ${game.status}`);
    }
    const id = await recordConditions(tx, {
      gameId: state.game.id,
      actorId: actor.id,
      key: write.key,
      life: write.life,
      cause: write.cause,
      posture: write.facts?.posture ?? null,
      surface: write.facts?.surface ?? null,
      structure: write.facts?.structure ?? null,
      source: "runtime",
      input,
      now,
    });
    await bumpGameVersion(tx, state.game.id, now);
    return id;
  });
}
