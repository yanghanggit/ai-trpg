import { isDialogueKind } from "../../actions/catalog";
import { ACTION_TOOL_NAMES } from "../../actions/tool-names";
import type { ActionClass, SlotActionKind } from "../../kernel/actor-action";
import type { ActorPlan } from "../../kernel/plan/actor";
import type { ActorTurnContext } from "./context";
import { describePlanProgress, describeSegmentLock } from "./plan-session";
import { ACTOR_TOOL_NAMES } from "./tool-names";

/**
 * 任务提示词里的「按能力出现的提示」：每条只管一件事，空字符串表示本回合不适用。
 *
 * 分工是硬的：**单个工具怎么用、参数与代价，写在工具描述里**（工具只在能做的时候出现在
 * 列表里，所以这类规则天然按能力出现，不需要在提示词里再抄一遍）。这里只放工具描述
 * 管不了的事——跨工具的先后顺序，以及本回合没有对应工具可调时的取舍。
 *
 * 工具名一律从工具定义里取，与工具表同源；提示里不写死名字。
 *
 * 换装不在其列：`wear` 不借出别的动作，穿上要到下一回合才进可用清单
 * （`actor-plan/resolve.ts` 在计划开始时一次性读动作来源），所以没有可提醒的顺序。
 *
 * 一个 hint 只由 `allowed` / `targets` 决定，不看 state；需要舞台事实的写进环境段。
 * 顺序即提示词里的顺序，新加一条加进 `HINTS`，不要写回 `prompt.ts` 的模板。
 * `buildIterationHint` 是迭代临时提示，不走 `HINTS`。
 */

type Hint = (context: ActorTurnContext) => string;

/** 武器的两个动作（挥击 / 横扫）平级，提示词只列本次真能用的那个。 */
function weaponActionKinds(context: ActorTurnContext): readonly SlotActionKind[] {
  return (["strike", "cleave"] as const).filter((kind) => context.allowed.includes(kind));
}

const dialogueHint: Hint = (context) => {
  if (!context.allowed.some(isDialogueKind)) {
    return "";
  }
  return "性格、禁忌与秘密按处境触发，不主动展示设定。";
};

const knowledgeHint: Hint = () => {
  const query = ACTOR_TOOL_NAMES.query;
  const recall = ACTOR_TOOL_NAMES.recallSelf;
  return `世界上的公共记载无法由当前舞台与记忆确认时，先调用 ${query}；你自己的来历与旧事只有骨架时，用 ${recall} 回忆。两者不占行动名额，命中的条目会自动记进你的记忆，不必重复查；不要用常识补全，也不要把检索结果当成亲眼所见或当前状态。`;
};

// 名单里还有未命名/重名角色时才提醒起名；已有名字也可以按目标序号重新记录来更新称呼。
const identityHint: Hint = (context) => {
  const unknownTargets = context.others.filter(
    (actor) => context.address(actor.id).unnamedOrAmbiguous,
  );
  const base = `行动目标填名单里的目标序号；称呼是你对这个角色的认知，只用于叙述与展示，不代替目标序号。道具目标填道具序号（清单里的名字后标了序号）；${ACTION_TOOL_NAMES.use} 与 ${ACTION_TOOL_NAMES.fit} 的 targetItemSeq 只能从当前舞台「区域」与「通路」的布景里选，不能自己写位置描述，也不能把抽象通路或区域当目标。`;
  if (unknownTargets.length === 0) {
    return base;
  }
  const recognize = ACTOR_TOOL_NAMES.recognizeIdentity;
  return `${base}名单里还有未命名或重名角色：可以用 ${recognize} 把某个目标序号记成你认得的称呼，顺手把凭什么对上号的写进注释；需要改名时对同一个目标序号再记一次。`;
};

// 攻击是能力面：引擎不自动授予 brawl，没武器时能用什么完全由角色固有声明决定。
// 这里只把“现在到底有没有出手方式”说清楚，避免模型反复尝试没有的动作。
const unarmedHint: Hint = (context) => {
  if (weaponActionKinds(context).length > 0) {
    return "";
  }
  return context.allowed.includes("brawl")
    ? `当前没有能出手的武器：近战只能用 ${ACTION_TOOL_NAMES.brawl}（身体攻击，不吃武器数值）。`
    : `当前既没有能出手的武器，也没有 ${ACTION_TOOL_NAMES.brawl}：本回合无法发起攻击。`;
};

const movementHint: Hint = (context) => {
  const movers = (["move", "teleport"] as const).filter((kind) => context.allowed.includes(kind));
  if (movers.length === 0) {
    return "";
  }
  const names = movers.map((kind) => ACTION_TOOL_NAMES[kind]).join("、");
  return `${names} 恒排在本回合最后，其余动作都按出发舞台解析；要接触目的地的人或物，下个回合再行动。`;
};

// 查看与窃取各占一次行动且都会留痕：这里只说先后，代价写在工具描述里。
// 尸体掉落道具随当前环境展开，搜刮不需要先查看。
const examineHint: Hint = (context) => {
  const canSteal = context.allowed.includes("steal");
  const canLoot = context.allowed.includes("loot");
  if (!context.allowed.includes("examine") || (!canSteal && !canLoot)) {
    return "";
  }
  const parts: string[] = [];
  if (canSteal) {
    parts.push(
      `不知道对方随身携带什么、或者记不准道具序号时，先 ${ACTION_TOOL_NAMES.examine} 看清，下个回合再取。`,
    );
  }
  if (canLoot) {
    parts.push("尸体的掉落道具在当前环境里直接列出，搜刮不必先查看。");
  }
  parts.push("查看会惊动目标，别当成免费的侦察。");
  return parts.join("");
};

/** 顺序即提示词的顺序；空提示自然消失。 */
const HINTS: readonly Hint[] = [
  knowledgeHint,
  identityHint,
  dialogueHint,
  unarmedHint,
  examineHint,
  movementHint,
];

/** 最后一次迭代的终结要求。 */
function finalIterationHint(finishTurn: string): string {
  return [
    "# 最后一次推理",
    `这是本回合最后一次推理机会，本次回复之后不再有新的推理。已决定做什么，就在这次回复里同时调用动作工具与 ${finishTurn}；仍需信息就在这次回复里一并调完查询工具并立即终结，不要再留到下一次推理。`,
  ].join("\n");
}

/** 逐次迭代的临时提示：进度、已暂存计划与终结规则。 */
export function buildIterationHint(input: {
  iteration: number;
  maxIterations: number;
  finishTurn: string;
  draft: ActorPlan | null;
  lockedSegmentClass: ActionClass | null;
}): string {
  const remaining = Math.max(0, input.maxIterations - input.iteration);
  const lock = describeSegmentLock(input.lockedSegmentClass);
  const lines = [
    "# 推理进度",
    `第 ${input.iteration}/${input.maxIterations} 次推理，还剩 ${remaining} 次。`,
    input.draft === null
      ? "尚未暂存任何行动或认知。"
      : `已暂存：${describePlanProgress(input.draft)}`,
    ...(lock.length > 0 ? [lock] : []),
    `未调用 ${input.finishTurn} 前，暂存的动作与认知不会落账。`,
  ];
  if (input.iteration >= input.maxIterations) {
    lines.push("", finalIterationHint(input.finishTurn));
  }
  return lines.join("\n");
}

/** 把适用于本回合的提示按固定顺序各占一行；没有一条适用时返回空串。 */
export function renderHints(context: ActorTurnContext): string {
  return HINTS.map((hint) => hint(context))
    .filter((hint) => hint.length > 0)
    .join("\n");
}
