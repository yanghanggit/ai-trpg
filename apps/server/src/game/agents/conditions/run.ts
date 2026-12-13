import type { Database } from "../../../db/pool";
import { DEFAULT_CONDITIONS_MAX_ROUNDS } from "../../default-rounds";
import { GameError } from "../../errors";
import { recordConditions } from "../../persistence/conditions";
import { bumpGameVersion, lockGameRow } from "../../persistence/games";
import { type MemoryTarget, renderWithMemory } from "../bypass";
import { buildSubmitConditionsTool, parseCondition } from "./tool";
import type { ConditionsOptions, ConditionsOutcome } from "./types";

/**
 * 情景条件任务的骨架：借记忆推理 → 落一段事实。
 *
 * 外观链路里只有它借记忆：记忆只在这里进来一次，产出一段短事实；
 * 外观只消费这段事实，不再碰记忆。见 `docs/appearance.md`。
 *
 * 失败就是没写：死亡由 `hp` 判定，缺这段文字的尸体照样渲染，只是没有细节。
 */
export async function runConditions(
  db: Database,
  target: MemoryTarget,
  inputMessage: string,
  options: ConditionsOptions,
): Promise<ConditionsOutcome> {
  const maxRounds = options.maxRounds ?? DEFAULT_CONDITIONS_MAX_ROUNDS;
  const rendered = await renderWithMemory<string>(
    target,
    {
      inputMessage,
      maxRounds,
      tool: buildSubmitConditionsTool(),
      parse: (args) => parseCondition(args, target.actorNames),
      label: "情景条件",
    },
    options,
  );

  if (rendered.value === null) {
    return {
      ok: false,
      conditionId: null,
      reason: rendered.reason ?? "未生成情景条件",
    };
  }

  const conditionId = await writeCondition(db, target, rendered.value);
  return { ok: true, conditionId };
}

/** 落账：锁局、确认还在跑、写当前条件。与外观落账同一种事务形状。 */
async function writeCondition(db: Database, target: MemoryTarget, text: string): Promise<string> {
  const { state, actor } = target;
  const now = new Date();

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
      text,
      source: "runtime",
      now,
    });
    await bumpGameVersion(tx, state.game.id, now);
    return id;
  });
}
