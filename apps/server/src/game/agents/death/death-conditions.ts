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
  runConditionsTask,
} from "../conditions";

/**
 * `death` 的情景条件：把「死了」翻译成姿态、表面与结构三句事实。
 *
 * 外观链路里只有这一步借记忆：死因、当时的场面都要靠它。产出一段短事实之后，
 * 外观只按公式渲染，不再碰记忆。
 */
export function buildDeathConditionInput(actor: ActorState, cause: string | null): string {
  return `# 情景条件

你已经死亡。把死亡造成的可见状态写成三条短事实。

## 形态

${actor.signature.form}

## 致死方式

${describeCause(cause)}

# 本轮任务

按三个维度各写一句第三人称的短事实：

- 姿态：身体此刻的摆放与朝向。
- 表面：身体与随身穿戴的外表上能被看见的痕迹。
- 结构：身体轮廓与支撑关系上的变化。

维度只给方向，具体样子由形态与记忆决定；不要补写没有发生的事。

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
 * 刷新死者的情景条件；写不出有效事实时留下一行兜底条件。
 *
 * 兜底不是「失败就算了」：后两段读的是条件，缺一行就会读到活人的空条件，
 * 把「她已经死了」这件事读丢。所以失败也要落一行 `dead / 无细节`。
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
  return runConditionsTask(
    db,
    target,
    {
      inputMessage: buildDeathConditionInput(target.actor, cause),
      life: "dead",
      cause,
      label: "death",
    },
    options,
  );
}
