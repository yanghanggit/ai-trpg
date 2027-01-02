import { STAT_LABELS } from "@ai-trpg/engine/stats";
import { TURN_LIMITS } from "../../actions/actor/turn-limits";
import {
  ACTION_CLASS_LABELS,
  ACTION_SEGMENT_CLASSES,
  ACTION_SUMMARIES,
  actionClassOf,
  CONCEALMENT_BOUNDARY_SENTENCE,
  isDialogueKind,
} from "../../actions/catalog";
import { ACTION_TOOL_NAMES } from "../../actions/tool-names";
import { visitedTeleportTargetsFor } from "../../actor-state/visit";
import type { ActionKind, DialogueKind } from "../../kernel/actor-action";
import { STATUS_EFFECT_LABEL } from "../../kernel/status-effects";
import { renderTurnClock } from "../../kernel/turn-clock";
import { describeStageGates } from "../../stage-state/gates";
import { describeStageZones } from "../../stage-state/zones";
import { combatReadoutOf } from "../../values/readout";
import { DEFAULT_ACTOR_MAX_ITERATIONS } from "../loop-defaults";
import type { ActorTurnContext } from "./context";
import {
  describeActorRosterIndex,
  renderStageEnvironmentForActor,
  sealedVisitedStageRefsForActor,
} from "./observed-stage";
import { renderHints } from "./prompt-hints";
import { ACTOR_TOOL_NAMES } from "./tool-names";
import { ACTOR_LOOKUP_TOOL_NAMES, ACTOR_MEMORY_TOOL_NAMES } from "./tools";

/**
 * 本回合 actor 输入：`# 当前环境`（从 state 派生的事实）与 `# 本回合任务`（顺序与约束）。
 *
 * 新内容按归属放：事实进环境段，跨工具的顺序进流程段，工具自身的契约留在工具描述。
 */
export function renderActorTurnInput(
  context: ActorTurnContext,
  maxIterations: number = DEFAULT_ACTOR_MAX_ITERATIONS,
  hint?: string,
): string {
  return `${renderEnvironment(context)}\n\n${renderTask(context, maxIterations, hint)}`;
}

function renderEnvironment(context: ActorTurnContext): string {
  const { state, current } = context;
  const { actor, stage } = current;
  const shown = combatReadoutOf(actor, state.world.gameplayRules);
  // 只列名字：数值已并入力量 / 敏捷，写第二遍会让模型重复计算。
  const statusEffectNote =
    actor.statusEffects.length === 0
      ? ""
      : ` | ${STATUS_EFFECT_LABEL} ${actor.statusEffects.map((statusEffect) => statusEffect.name).join("、")}`;
  // 去过但此刻封着的出口：认得出，走不了。
  const remembered = sealedVisitedStageRefsForActor(state, current);
  const sealedSection =
    remembered.length === 0
      ? ""
      : `\n\n## 记得封着的出口（认得出，但过不去）\n${remembered.join("、")}`;
  const teleportTargets = visitedTeleportTargetsFor(state, actor, stage);
  const teleportSection = context.allowed.includes("teleport")
    ? `\n\n## 可传送（写对真名即可；下列是去过的、未禁传的）\n${listOrNone(
        teleportTargets.map((item) => item.name),
      )}`
    : "";

  return `# 当前环境

## 当前时间
${renderTurnClock(context.state.game.turnClock)}

## 舞台
${stage.name}（舞台序号 ${stage.seq}）
${renderStageEnvironmentForActor(state, current)}

## 你的状态
${actor.name}（你的目标序号：${context.selfSignatureSeq}）| HP ${actor.hp}/${shown.stats.maxHp} | ${STAT_LABELS.strength} ${shown.sources.strength} | ${STAT_LABELS.agility} ${shown.sources.agility} | 状态：${actor.concealed ? "存活（隐匿）" : "存活"}${statusEffectNote}

## 同舞台角色（只列你看得见的角色与尸体掉落道具索引）
${renderActorList(context)}

## 区域
${describeStageZones(stage.zones, { items: "index" })}

## 通路
${describeStageGates(stage.gates, undefined, { items: "index" })}

## 可作用对象
${listOrNone(context.targets.map(String))}

## 可移动至
${listOrNone(
  context.moveExits.map(
    (exit) =>
      `${exit.gateKey}（${exit.gateName}） → 目标序号 ${exit.targetStageSeq}（${exit.displayLabel}）`,
  ),
)}${sealedSection}${teleportSection}`;
}

function renderActorList(context: ActorTurnContext): string {
  return describeActorRosterIndex(context.others, context.address);
}

/** 本回合任务：三步流程 + 按能力出现的提示；`hint` 只拼在本次输入末尾，不落记忆。 */
export function renderTask(
  context: ActorTurnContext,
  maxIterations: number,
  hint?: string,
): string {
  // 动作清单写工具名而不是 kind：模型看到的、要调用的都是工具名。
  const describe = (kinds: readonly ActionKind[]) =>
    kinds.map((kind) => `${ACTION_TOOL_NAMES[kind]}（${ACTION_SUMMARIES[kind]}）`).join("、");
  // 「对话」这个词由这一行定义：列出名字，模型才不需要猜哪几个算。
  const dialogueKinds = context.allowed.filter((kind): kind is DialogueKind =>
    isDialogueKind(kind),
  );
  const otherKinds = context.allowed.filter((kind) => !isDialogueKind(kind));
  const dialogueList = describe(dialogueKinds);
  const otherList = describe(otherKinds);
  const segmentLabels = ACTION_SEGMENT_CLASSES.map(
    (actionClass) => ACTION_CLASS_LABELS[actionClass],
  ).join("、");
  const segmentLimits = ACTION_SEGMENT_CLASSES.map((actionClass) => {
    const limit = TURN_LIMITS[actionClass];
    return limit === null
      ? `${ACTION_CLASS_LABELS[actionClass]}类不限条数`
      : `${ACTION_CLASS_LABELS[actionClass]}类至多 ${limit} 个`;
  }).join("、");
  const finishTurn = ACTOR_TOOL_NAMES.finishTurn;
  const wait = ACTION_TOOL_NAMES.wait;
  const concealment = context.current?.actor.concealed
    ? `\n\n${CONCEALMENT_BOUNDARY_SENTENCE}`
    : "";

  // 按动作段类别分组：模型直接看到每个动作属于哪一类，不靠猜。
  const classGroups = ACTION_SEGMENT_CLASSES.flatMap((actionClass) => {
    const kinds = otherKinds.filter((kind) => actionClassOf(kind) === actionClass);
    return kinds.length === 0
      ? []
      : [`- ${ACTION_CLASS_LABELS[actionClass]}类：${describe(kinds)}`];
  });
  const dialogueNote =
    dialogueList.length === 0
      ? ""
      : `对话单独一类，可以连说几句：${dialogueList}。一次说话是这一回合对目标说的一整段话，多句请写在同一个 message 里，不要拆成多次调用。`;
  const doLine =
    otherList.length === 0
      ? `2. 说话：${dialogueList}，可以连说几句。一次说话是这一回合对目标说的一整段话，多句请写在同一个 message 里，不要拆成多次调用。`
      : [
          `2. 做动作：动作段只能取${segmentLabels}中的一类。整回合累计：一旦暂存了某一类动作，本回合后续只保留该类动作工具；要换类请下回合。本回合可用的类与工具：`,
          ...classGroups,
          dialogueNote,
        ]
          .filter((line) => line.length > 0)
          .join("\n");

  const lookStage = ACTOR_TOOL_NAMES.lookStage;
  const getSelf = ACTOR_TOOL_NAMES.getSelf;
  const getSelfDetail = ACTOR_TOOL_NAMES.getSelfDetail;
  const temporary = hint?.trim();
  const temporarySection =
    temporary === undefined || temporary.length === 0 ? "" : `\n\n## 本回合临时指示\n${temporary}`;
  return `# 本回合任务

约束：最多 ${TURN_LIMITS.dialogue} 句对话、${TURN_LIMITS.cognition} 条认知、${maxIterations} 次推理；动作段只取${segmentLabels}四类之一（${segmentLimits}）。

1. 查与记：不确定的先查（${ACTOR_LOOKUP_TOOL_NAMES.join("、")}）；查到的知识条目会自动记进你的记忆，要留用的结论写进你自己的认知（${ACTOR_MEMORY_TOOL_NAMES.join("、")}）。环境段只给现场索引与核心读数，够用就不必再查：需要定点细看舞台内角色或道具时用 ${lookStage}（传 actors / items，可多个）；自身信息索引用 ${getSelf}（可传 sections 只取需要的块）；道具细节与状态效果说明用 ${getSelfDetail}（传 itemSeqs / statusEffectNames）。互不依赖的查询可以放在同一次回复里一并发出，都不占行动名额，并在前几次推理做完。
${doLine}动作工具只暂存（加入本回合计划），不落账；原地观望也要显式加入 ${wait}。
3. 终结：${finishTurn} 与动作工具在同一回复里调用。${concealment}

${renderHints(context)}${temporarySection}`;
}

/** 名单的统一写法：空则写「无」，否则顿号分隔。 */
function listOrNone(items: readonly string[]): string {
  return items.length === 0 ? "无" : items.join("、");
}
