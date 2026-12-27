import { renderTurnClock } from "../../kernel/clock";
import type { GameStateSlice, StageState } from "../../kernel/types";
import { isAlive } from "../../lookup";
import { describeStageAnchors } from "../../stage-state/describe";
import { type StageTurnContext, stageTurnContext } from "./context";
import { MAX_STAGE_NOTIFICATIONS_PER_TURN } from "./limits";
import { STAGE_ACTION_TOOL_NAMES, STAGE_TOOL_NAMES } from "./tool-names";

/**
 * 舞台本轮的本舞台观察与仲裁规则；仲裁与探针共用。
 *
 * 规则按能力逐条出现：没有通知能力就不提通知，锚点不可改就说不可改。
 * 这些是「编排」而非工具契约，所以写在提示词里而不是每个工具的 description 里。
 */
export function buildStageTurnInput(state: GameStateSlice, stage: StageState): string {
  return renderStageTurnInput(stageTurnContext(state, stage));
}

/** 已经算好上下文时直接渲染：回合里提示词与工具表各取一份，不再重复派生。 */
export function renderStageTurnInput(context: StageTurnContext): string {
  const { stage, allowed } = context;
  const canSubmit = allowed.includes("submit_environment");
  const canApplyEffect = allowed.includes("apply_status_effect");
  const canOpen = allowed.includes("open_passage");
  const canNotify = allowed.includes("notify_world");
  const hasPassageAnchors = context.passageByAnchor.size > 0;
  // 工具名只来自名字表：改名字不会在提示词里留下旧词。
  const finishTurn = STAGE_TOOL_NAMES.finishTurn;
  const anchorTools = (["add_anchor", "remove_anchor", "update_anchor"] as const)
    .filter((kind) => allowed.includes(kind))
    .map((kind) => STAGE_ACTION_TOOL_NAMES[kind]);
  const visibleActors = stage.actors.filter((actor) => !actor.concealed);
  const concealedActors = stage.actors.filter((actor) => actor.concealed);
  // 已经带着的效果：施予时据此判断新增还是刷新。
  const effectNote = (actor: StageState["actors"][number]): string =>
    actor.statusEffects.length === 0
      ? ""
      : `（已带着：${actor.statusEffects.map((effect) => effect.name).join("、")}）`;
  const actorLines =
    visibleActors.length === 0
      ? "无"
      : visibleActors
          .map(
            (actor) =>
              `${actor.name}（角色 key：${actor.key}）：${actor.appearance.text}${effectNote(actor)}${isAlive(actor) ? "" : "（已死亡）"}`,
          )
          .join("\n");
  const concealedLines =
    concealedActors.length === 0
      ? ""
      : `

## 隐匿中的角色（不在角色视野内）
${concealedActors.map((actor) => `${actor.name}（隐匿，角色 key：${actor.key}）${effectNote(actor)}`).join("\n")}

这些角色不在任何角色的视野里：不要写进 environment，不要让他们出现在角色可见的叙述中，也不要替其他角色对他们说话或行动。他们做出会暴露自己的动作后，才按普通角色处理。`;
  const moveLines = context.moves.length === 0 ? "无" : context.moves.join("、");
  const sealedLines =
    context.sealed.length === 0
      ? "无"
      : context.sealed.map((ref) => `舞台序号 ${ref.stageSeq}（${ref.name}）`).join("、");
  const taskLines = [
    ...(canSubmit
      ? [
          "environment 是舞台此刻的宏观全局图（布局、光线、天时与氛围）：只有本轮已落账的动作结果真的改变了舞台（道具移动、破坏、出现新的可作用点）才提交完整快照；台词、打算、观察与原地等待都不算。",
          "锚点自己的样子写在各自的 look 里，environment 不必逐个复述锚点外观。",
          "environment 是角色看得见的东西：不能写角色名，也不要替角色说出未打通的通道对面是哪里——那是要他们自己发现、问到的事。",
          "没有变化就不要提交 environment；角色携带的道具不属于 environment。",
          "environment 是完整快照，不是差异；同一轮多次提交时后一次覆盖前一次。",
        ]
      : []),
    ...(anchorTools.length > 0
      ? [
          `锚点是舞台的可供性，可由你调整：${anchorTools.join(" / ")}。新增锚点必须给创建后不变的语义 key（小写 slug，舞台内唯一）；名字舞台内唯一，总数有上限；移除锚点会连同其上的道具一起移除；改名与改外观不改 key，也不影响挂在上面的道具。`,
          "look 是锚点此刻看得见的样子，必填；锚点外观变了就用完整的新 look 覆盖，把旧样子与本轮结果合在一起；description 是可选的表面之外特殊信息，不复述 look，不需要就省略。",
          "锚点不承载效果与后果；某个锚点要怎么才算可用（例如必须先完成某件事），写在本舞台设定里，由你仲裁。",
          ...(hasPassageAnchors && allowed.includes("remove_anchor")
            ? ["标了通道的锚点是通道口，由内容固定：不能移除；改名、改外观或描述不影响通道。"]
            : []),
        ]
      : ["可交互锚点由内容层固定，本轮不提交、也不能修改；它们只是可供性，不是状态。"]),
    ...(canOpen
      ? [
          `打开未开启的通道用 ${STAGE_ACTION_TOOL_NAMES.open_passage}；它不通知世界，也不改变对面舞台。`,
          ...(hasPassageAnchors
            ? [
                "锚点后标了「通道」的是本舞台能走的方向：开通道填对面舞台序号（见「未开启的通道」），并且只能由这个锚点的实际变化触发，不要用别的锚点或纯叙述绕过去。",
              ]
            : []),
        ]
      : []),
    ...(canApplyEffect
      ? [
          `给本舞台的角色加一条状态效果用 ${STAGE_ACTION_TOOL_NAMES.apply_status_effect}：目标只能是「同舞台角色」，填名单里的角色 key；效果的定义一律照记忆里开场简报给出的抄——key、名字、规则文本、时长、可见外观，不要自己编、也不要改。`,
          "只有当前环境与你记忆里的条件成立时才施予。开场简报没给过的效果就是不能施予。同一个 key 的效果已经在目标身上时，这一步只刷新它的时长，不会叠加。",
          "状态效果不是 environment：不要把它写进 environment，也不要替角色描述它的数值与时长。",
        ]
      : []),
    ...(canNotify
      ? [
          `需要向世界报告时用 ${STAGE_ACTION_TOOL_NAMES.notify_world}，写清发生了什么与需要裁决什么；只更新 environment 不会让世界知道。本舞台设定明确要求报告世界的事实，必须使用 ${STAGE_ACTION_TOOL_NAMES.notify_world}。`,
        ]
      : []),
    `读完就调用 ${finishTurn} 收尾；写动作与收尾可以放在同一次回复里，没有改动就直接收尾。`,
    `本轮会写库的动作最多：environment 一次、通道一条、world 通知 ${MAX_STAGE_NOTIFICATIONS_PER_TURN} 条；锚点可调整多个，总数有上限；状态效果不受条数限制，按本舞台设定施予。`,
  ];

  return `# 当前舞台

## 当前时间
${renderTurnClock(context.clock)}

## 舞台
${stage.name}
${stage.profile}

## 当前环境
${stage.environment}

## 同舞台角色
${actorLines}${concealedLines}

## 可交互锚点
${describeStageAnchors(stage.anchors, context.passageByAnchor)}

## 可去舞台
${moveLines}

## 未开启的通道
${sealedLines}

# 本轮任务

${taskLines.join("\n")}`;
}
