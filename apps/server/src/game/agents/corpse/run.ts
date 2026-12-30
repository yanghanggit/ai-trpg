import type { Database } from "../../../db/pool";
import type { ChatCompletionService } from "../../../llm/protocol";
import { GameError } from "../../errors";
import { recordConditions } from "../../persistence/conditions";
import { bumpGameVersion, lockGameRow } from "../../persistence/games";
import { renderWithMemory } from "../bypass/render";
import type { MemoryTarget } from "../bypass/target";
import type { MemoryRenderOptions } from "../bypass/types";
import { DEFAULT_CONDITION_MAX_ITERATIONS } from "../loop-defaults";
import { buildSubmitConditionTool, parseCondition } from "./tool";
import type { ConditionOutcome } from "./types";

/** 情景条件的推理端：借记忆写一段事实，再落一条当前行。见 `docs/appearance.md`。 */
export async function inferCondition(
  db: Database,
  target: MemoryTarget,
  inputMessage: string,
  service: ChatCompletionService,
  options: MemoryRenderOptions = {},
): Promise<ConditionOutcome> {
  const rendered = await renderWithMemory<string>(
    target,
    {
      inputMessage,
      maxIterations: options.maxIterations ?? DEFAULT_CONDITION_MAX_ITERATIONS,
      tool: buildSubmitConditionTool(),
      parse: (args) => parseCondition(args, target.actorNames),
      label: "情景条件",
    },
    service,
    options,
  );

  if (rendered.value === null) {
    return { ok: false, text: null, reason: rendered.reason ?? "未生成情景条件" };
  }

  await writeConditionRow(db, target, rendered.value);
  return { ok: true, text: rendered.value };
}

/** 落账：锁局、确认还在跑、写当前条件。与外观落账同一种事务形状。 */
async function writeConditionRow(db: Database, target: MemoryTarget, text: string): Promise<void> {
  const { state, actor } = target;
  const now = new Date();

  await db.transaction(async (tx) => {
    const game = await lockGameRow(tx, state.game.id);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${state.game.id}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能更新情景条件: ${game.status}`);
    }
    await recordConditions(tx, {
      gameId: state.game.id,
      actorId: actor.id,
      text,
      source: "runtime",
      now,
    });
    await bumpGameVersion(tx, state.game.id, now);
  });
}
