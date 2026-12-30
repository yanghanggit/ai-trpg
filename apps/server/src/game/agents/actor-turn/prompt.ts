import { STAT_LABELS } from "@ai-trpg/engine/stats";
import {
  ACTION_CLASS_LABELS,
  ACTION_SEGMENT_CLASSES,
  ACTION_SUMMARIES,
  CONCEALMENT_BOUNDARY_SENTENCE,
  isDialogueKind,
} from "../../actions";
import { ACTION_TOOL_NAMES } from "../../actions/tool-names";
import { TURN_LIMITS } from "../../actions/turn-limits";
import { visitedTeleportTargetsFor } from "../../actor-state/visit";
import type { ActionKind, CommunicationKind } from "../../kernel/actor-action";
import { STATUS_EFFECT_LABEL } from "../../kernel/status-effects";
import { renderTurnClock } from "../../kernel/turn-clock";
import { describeStageGates } from "../../stage-state/gates";
import { describeStageZones } from "../../stage-state/zones";
import { combatReadoutOf } from "../../values/readout";
import { DEFAULT_ACTOR_MAX_ITERATIONS } from "../loop-defaults";
import type { ActorTurnContext } from "./context";
import {
  describeActorRoster,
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
): string {
  return `${renderEnvironment(context)}\n\n${renderTask(context, maxIterations)}`;
}

function renderEnvironment(context: ActorTurnContext): string {
  const { state, current } = context;
  const { actor, stage } = current;
  const shown = combatReadoutOf(actor, state.world.gameplayRules);
  // 只列名字：数值已并入力量 / 敏捷，写第二遍会让模型重复计算。
  const effectNote =
    actor.statusEffects.length === 0
      ? ""
      : ` | ${STATUS_EFFECT_LABEL} ${actor.statusEffects.map((effect) => effect.name).join("、")}`;
  // 去过但此刻封着的出口：认得出，走不了。
  const remembered = sealedVisitedStageRefsForActor(state, current);
  const sealedSection =
    remembered.length === 0
      ? ""
      : `\n\n## 记得封着的出口（认得出，但过不去）\n${remembered.join("、")}`;
  const teleportTargets = visitedTeleportTargetsFor(state, actor, stage);
  const teleportSection = actor.actions.includes("teleport")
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
${actor.name}（你的目标序号：${context.selfSignatureSeq}）| HP ${actor.hp}/${shown.stats.maxHp} | ${STAT_LABELS.strength} ${shown.sources.strength} | ${STAT_LABELS.agility} ${shown.sources.agility}${effectNote}

## 同舞台角色（只列你看得见的角色、穿戴与尸体掉落背包）
${renderActorList(context)}

## 区域
${describeStageZones(stage.zones)}

## 通路
${describeStageGates(stage.gates)}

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
  return describeActorRoster(context.others, context.address);
}

/** 本回合任务：三步流程 + 按能力出现的提示。 */
export function renderTask(context: ActorTurnContext, maxIterations: number): string {
  // 动作清单写工具名而不是 kind：模型看到的、要调用的都是工具名。
  const describe = (kinds: readonly ActionKind[]) =>
    kinds.map((kind) => `${ACTION_TOOL_NAMES[kind]}（${ACTION_SUMMARIES[kind]}）`).join("、");
  // 「对话」这个词由这一行定义：列出名字，模型才不需要猜哪几个算。
  const dialogueKinds = context.allowed.filter((kind): kind is CommunicationKind =>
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

  const dialogueNote =
    dialogueList.length === 0
      ? ""
      : `对话单独一类，可以连说几句：${dialogueList}。一次说话是这一回合对目标说的一整段话，多句请写在同一个 message 里，不要拆成多次调用。`;
  const doLine =
    otherList.length === 0
      ? `2. 说话：${dialogueList}，可以连说几句。一次说话是这一回合对目标说的一整段话，多句请写在同一个 message 里，不要拆成多次调用。`
      : `2. 做动作：${otherList}。动作段只能取${segmentLabels}中的一类；${dialogueNote}`;

  return `# 本回合任务

约束：最多 ${TURN_LIMITS.dialogue} 句对话、${TURN_LIMITS.cognition} 条认知、${maxIterations} 次推理；动作段只取${segmentLabels}四类之一（${segmentLimits}）。

1. 查与记：不确定的先查（${ACTOR_LOOKUP_TOOL_NAMES.join("、")}）；查到的知识条目会自动记进你的记忆，要留用的结论写进你自己的认知（${ACTOR_MEMORY_TOOL_NAMES.join("、")}）。都不占行动名额，可以放在同一次回复里，并在前几次推理做完。
${doLine}动作工具只暂存（加入本回合计划），不落账；原地观望也要显式加入 ${wait}。
3. 收尾：${finishTurn} 与动作工具在同一回复里调用。${concealment}

${renderHints(context)}`;
}

/** 名单的统一写法：空则写「无」，否则顿号分隔。 */
function listOrNone(items: readonly string[]): string {
  return items.length === 0 ? "无" : items.join("、");
}
