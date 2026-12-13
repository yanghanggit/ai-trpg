import type { Database } from "../../../db/pool";
import { ACTION_SUMMARIES } from "../../actions";
import { GameError } from "../../errors";
import type { ActorState } from "../../kernel/types";
import { isAlive } from "../../lookup";
import { loadMemoryTarget } from "../bypass";
import {
  CONDITION_RULES,
  type ConditionsOptions,
  type ConditionsOutcome,
  runConditions,
} from "../conditions";

/**
 * `death` 的情景条件：把「死了」写成一段可见状态。
 *
 * 外观链路里只有这一步借记忆：死因、当时的场面都要靠它。产出一段短事实之后，
 * 外观只按公式渲染，不再碰记忆。
 */
export function buildDeathConditionInput(actor: ActorState, cause: string | null): string {
  return `# 情景条件

你已经死亡。把死亡造成的可见状态写成一段短事实。

## 形态

${actor.signature.form}

## 致死方式

${describeCause(cause)}

# 本轮任务

写一句到两句第三人称的短事实，同时交代三件事：

- 姿态：身体此刻的摆放与朝向。
- 表面：身体与随身穿戴的外表上能被看见的痕迹。
- 结构：身体轮廓与支撑关系上的变化。

三者写进同一段话，不分点。具体样子由形态与记忆决定；不要补写没有发生的事。

${CONDITION_RULES}`;
}

/**
 * 死因用引擎已有的动作说明，不另起一套词：动作种类就是可判定的致死方式。
 * 脱离行动顺位的死亡没有死因，明写「不明」，免得模型拿形态当原因。
 */
function describeCause(cause: string | null): string {
  if (cause === null) {
    return "不明";
  }
  return (ACTION_SUMMARIES as Record<string, string>)[cause] ?? cause;
}

/**
 * 写下死者的情景条件。
 *
 * 没有兜底行：写不出来就没有这一行，尸体外观照样按形态与穿戴渲染；「她死了」归 `hp`。
 */
export async function refreshDeathConditions(
  db: Database,
  gameRef: string,
  actorRef: string,
  cause: string | null,
  options: ConditionsOptions,
): Promise<ConditionsOutcome> {
  const target = await loadMemoryTarget(db, gameRef, actorRef);
  if (isAlive(target.actor)) {
    throw new GameError("invalid_state", `actor 未死亡: ${target.actor.name}`);
  }
  return runConditions(db, target, buildDeathConditionInput(target.actor, cause), options);
}
