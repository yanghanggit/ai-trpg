import type { Database } from "../../../db/pool";
import type { ChatCompletionService } from "../../../llm/protocol";
import { ACTION_SUMMARIES } from "../../actions/catalog";
import { GameError } from "../../errors";
import type { ActorState } from "../../kernel/actor-state";
import type { StageState } from "../../kernel/stage-state";
import { isAlive } from "../../lookup";
import { loadMemoryTarget } from "../bypass/target";
import type { MemoryRenderOptions } from "../bypass/types";
import { inferCondition } from "./run";
import { CONDITION_RULES } from "./tool";
import type { ConditionOutcome } from "./types";

/** `death` 的情景条件：把死亡造成的可见状态写成一段事实。 */
export function buildConditionInput(
  actor: ActorState,
  cause: string | null,
  stage: StageState,
): string {
  return `# 情景条件

你已经死亡。把死亡造成的可见状态写成一段短事实。

## 形态

${actor.signature.form}

## 致死方式

${describeCause(cause)}

## 你所在舞台

${stage.environment}

# 本次任务

写一句到两句第三人称的短事实，同时交代三件事：

- 姿态：身体此刻的摆放与朝向。
- 表面：身体与随身穿戴的外表上能被看见的痕迹。
- 结构：身体轮廓与支撑关系上的变化。

三者写进同一段话，不分点。具体样子由形态与记忆决定；不要补写没有发生的事。

环境只写落在这具身体与穿戴上的痕迹，不写舞台本身。

${CONDITION_RULES}`;
}

/**
 * 死因用引擎已有的动作说明，不另起一套词：动作种类就是可判定的致死方式。
 * 脱离行动轮的死亡没有死因，明写「不明」，免得模型拿形态当原因。
 */
function describeCause(cause: string | null): string {
  if (cause === null) {
    return "不明";
  }
  return (ACTION_SUMMARIES as Record<string, string>)[cause] ?? cause;
}

/** 写下死者的情景条件；只对已经死亡的人调用。 */
export async function writeCondition(
  db: Database,
  gameRef: string,
  actorRef: string,
  cause: string | null,
  service: ChatCompletionService,
  options: MemoryRenderOptions = {},
): Promise<ConditionOutcome> {
  const target = await loadMemoryTarget(db, gameRef, actorRef);
  if (isAlive(target.actor)) {
    throw new GameError("invalid_state", `actor 未死亡: ${target.actor.name}`);
  }
  return inferCondition(
    db,
    target,
    buildConditionInput(target.actor, cause, target.stage),
    service,
    options,
  );
}
