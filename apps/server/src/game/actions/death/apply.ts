import type { TraceContext } from "../../../var-files/trace";
import type { DeathPlan } from "../../kernel/plan/death";
import type { Executor } from "../../persistence/rows";
import { applyDropMaterials } from "./drop-materials";

/** 死亡计划落账：按动作顺序写进尸体的掉落道具，返回写入的材料名。 */
export async function applyDeathPlan(
  tx: Executor,
  input: {
    gameId: string;
    actorId: string;
    plan: DeathPlan;
    trace: TraceContext | undefined;
  },
): Promise<string[]> {
  const { gameId, actorId, plan, trace } = input;
  const written: string[] = [];
  for (const action of plan.actions) {
    written.push(...(await applyDropMaterials(tx, { gameId, actorId, action, trace })));
  }
  return written;
}
