import type { Database } from "../../../db/pool";
import { DEFAULT_DROP_MAX_ROUNDS } from "../../default-rounds";
import { GameError } from "../../errors";
import { bumpGameVersion, lockGameRow } from "../../persistence/games";
import { addActorMaterials, type MaterialDrop } from "../../persistence/items";
import { loadMemoryTarget, type MemoryRenderOptions, renderWithMemory } from "../bypass";
import { buildDropInput } from "./input";
import { buildDropMaterialsTool, parseDrops } from "./tool";

/** 掉落的依赖：旁路依赖，另加轮数预算。 */
export type DropOptions = MemoryRenderOptions & { maxRounds?: number };

/** 掉落的实现签名：可替换、可置空。 */
export type DropBehavior = (
  db: Database,
  gameRef: string,
  actorRef: string,
  options: DropOptions,
) => Promise<DropOutcome>;

export type DropOutcome = {
  ok: boolean;
  /** 真正留在尸体上的材料名；模型返回空数组时也是 `ok`。 */
  dropped: string[];
  /** 没生成时的原因：loop 失败，或模型没调用提交工具。 */
  reason?: string;
};

/**
 * 尸体掉落：借死者的记忆跑一次推理，把材料写进它自己的背包。
 *
 * 只吃 `actorRef`，输入从状态自读：与死亡收尾的契约是「条件行已写下」，不是某个类型。
 *
 * 只写状态、不写记忆：没有观察者被告知这一步，要知道尸体上有什么就得搜
 * （`loot` / `inspect`）。
 *
 * 幂等由调用方的死亡认领保证，这里不另设标记。
 */
export async function dropCorpseMaterials(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: DropOptions,
): Promise<DropOutcome> {
  const target = await loadMemoryTarget(db, gameRef, actorRef);
  const { actor } = target;

  const rendered = await renderWithMemory<MaterialDrop[]>(
    target,
    {
      inputMessage: buildDropInput(actor, actor.conditions, target.stage),
      maxRounds: options.maxRounds ?? DEFAULT_DROP_MAX_ROUNDS,
      tool: buildDropMaterialsTool(),
      parse: (args) => parseDrops(args, target.actorNames),
      label: "掉落",
    },
    options,
  );
  if (rendered.value === null) {
    return {
      ok: false,
      dropped: [],
      ...(rendered.reason ? { reason: rendered.reason } : {}),
    };
  }

  const dropped = rendered.value;
  const now = new Date();
  const written = await db.transaction(async (tx) => {
    // 推理期间游戏可能已经结束，落账前再确认一次。
    const game = await lockGameRow(tx, target.state.game.id);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${target.state.game.id}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能掉落材料: ${game.status}`);
    }
    const settled = await addActorMaterials(
      tx,
      target.state.game.id,
      actor.id,
      actor.name,
      dropped,
    );
    await bumpGameVersion(tx, target.state.game.id, now);
    return settled.written;
  });

  return { ok: true, dropped: written };
}
