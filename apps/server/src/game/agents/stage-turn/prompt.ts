import { STAGE_ACTION_TOOL_NAMES } from "../../actions/tool-names";
import type { GameStateSlice } from "../../kernel/game-state";
import type { StageState } from "../../kernel/stage-state";
import { renderTurnClock } from "../../kernel/turn-clock";
import { isAlive } from "../../lookup";
import { describeStageGates } from "../../stage-state/gates";
import { describeStageZones } from "../../stage-state/zones";
import { type StageTurnContext, stageTurnContext } from "./context";
import { STAGE_TURN_TOOL_NAMES } from "./tool-names";

/**
 * 舞台本回合的本舞台观察与仲裁规则；仲裁与探针共用。
 *
 * 规则按能力逐条出现：没有通知能力就不提通知，区域不可改就说不可改。
 * 这些是「编排」而非工具契约，所以写在提示词里而不是每个工具的 description 里。
 */
export function buildStageTurnInput(state: GameStateSlice, stage: StageState): string {
  return renderStageTurnInput(stageTurnContext(state, stage));
}

/** 已经算好上下文时直接渲染：回合里提示词与工具表各取一份，不再重复派生。 */
export function renderStageTurnInput(context: StageTurnContext): string {
  const { stage, allowed } = context;
  const canSubmit = allowed.includes("submit_environment");
  const canAddStatusEffect = allowed.includes("add_status_effect");
  const canOpen = allowed.includes("open_passage");
  const canUpdateGate = allowed.includes("update_gate");
  const canNotify = allowed.includes("notify_world");
  const hasGates = context.gateKeys.length > 0;
  const canUpdateZone = allowed.includes("update_zone");
  const hasZones = context.zoneKeys.length > 0;
  // 工具名只来自名字表：改名字不会在提示词里留下旧词。
  const finishTurn = STAGE_TURN_TOOL_NAMES.finishTurn;
  const zoneTool = STAGE_ACTION_TOOL_NAMES.update_zone;
  const gateTool = STAGE_ACTION_TOOL_NAMES.update_gate;
  const visibleActors = stage.actors.filter((actor) => !actor.concealed);
  const concealedActors = stage.actors.filter((actor) => actor.concealed);
  // 已经带着的效果：施予时据此判断新增还是刷新。
  const statusEffectNote = (actor: StageState["actors"][number]): string =>
    actor.statusEffects.length === 0
      ? ""
      : `（已带着：${actor.statusEffects.map((statusEffect) => statusEffect.name).join("、")}）`;
  const actorLines =
    visibleActors.length === 0
      ? "无"
      : visibleActors
          .map(
            (actor) =>
              `${actor.name}（角色 key：${actor.key}）：${actor.appearance.text}${statusEffectNote(actor)}${isAlive(actor) ? "" : "（已死亡）"}`,
          )
          .join("\n");
  const concealedLines =
    concealedActors.length === 0
      ? ""
      : `

## 隐匿中的角色（不在角色视野内）
${concealedActors.map((actor) => `${actor.name}（隐匿，角色 key：${actor.key}）${statusEffectNote(actor)}`).join("\n")}

这些角色不在任何角色的视野里：不要写进 environment，不要让他们出现在角色可见的叙述中，也不要替其他角色对他们说话或行动。他们做出会暴露自己的动作后，才按普通角色处理。`;
  const moveLines = context.moves.length === 0 ? "无" : context.moves.join("、");
  const sealedLines =
    context.sealed.length === 0
      ? "无"
      : context.sealed.map((ref) => `舞台序号 ${ref.stageSeq}（${ref.name}）`).join("、");
  const taskLines = [
    ...(canSubmit
      ? [
          "environment 是舞台此刻的宏观全局图（布局、光线、天时与氛围）：只有本回合已落账的动作结果真的改变了舞台（道具移动、破坏、出现新的可作用点）才提交完整快照；台词、打算、观察与原地等待都不算。",
          "区域与通路没有独立外观，environment 不必逐个复述它们；现状与挂载道具（含布景）见「区域」「通路」段。",
          "environment 是角色看得见的东西：不能写角色名，也不要替角色说出未打通的通道对面是哪里——那是要他们自己发现、问到的事。",
          "没有变化就不要提交 environment；角色携带的道具不属于 environment。",
          "environment 是完整快照，不是差异；同一回合多次提交时后一次覆盖前一次。",
        ]
      : []),
    ...(canUpdateZone && hasZones
      ? [
          `区域是舞台内的道具容器，由内容层固定在舞台上：不能增删，也不能改 key、名字或挂载道具（含布景）；只能用 ${zoneTool} 改写某个区域的 situation。`,
          "区域的 situation 写它此刻的状态与变化（如被打开、被破坏、上面的道具被拿走），用完整的新现状覆盖，不复述道具外观；没有变化就不写，省略或空串表示没有现状。",
        ]
      : ["区域由内容层固定，本回合不提交、也不能修改。"]),
    ...(canUpdateGate && hasGates
      ? [
          `通路是舞台的连接面，可由你用 ${gateTool} 改写其 situation；通路不能增删，key 与名字创建后冻结，挂载道具（含布景）与拓扑不可改写。`,
          "通路的 situation 写它此刻的状态与变化（如通道被打开、门面被破坏），用完整的新现状覆盖；通路本身不是具象物，不要把它当作 use / fit 的目标。",
          "通路行后标了「通道：目标舞台（舞台序号），已开启/未开启」的是本舞台的连接方向；某个通路方向要开启时，必须由该通路的实际变化触发。",
        ]
      : ["通路由内容层固定，本回合不提交、也不能修改。"]),
    ...(canOpen
      ? [
          `打开未开启的通道用 ${STAGE_ACTION_TOOL_NAMES.open_passage}；它不通知世界，也不改变对面舞台。`,
          ...(hasGates
            ? [
                "通路行后标了「通道」的是本舞台能走的方向：开通道填对面舞台序号（见「未开启的通道」），并且只能由该通路的实际变化触发，不要用别的通路或纯叙述绕过去。",
              ]
            : []),
        ]
      : []),
    ...(canAddStatusEffect
      ? [
          `给本舞台的角色加一条状态效果用 ${STAGE_ACTION_TOOL_NAMES.add_status_effect}：目标只能是「同舞台角色」，填名单里的角色 key；效果的定义一律照记忆里开场简报给出的抄——key、名字、规则文本、时长、可见外观，不要自己编、也不要改。`,
          "只有当前环境与你记忆里的条件成立时才施予。开场简报没给过的效果就是不能施予。同一个 key 的效果已经在目标身上时，这一步只刷新它的时长，不会叠加。",
          "状态效果不是 environment：不要把它写进 environment，也不要替角色描述它的数值与时长。",
        ]
      : []),
    ...(canNotify
      ? [
          `需要向世界报告时用 ${STAGE_ACTION_TOOL_NAMES.notify_world}，写清发生了什么与需要裁决什么；只更新 environment 不会让世界知道。本舞台设定明确要求报告世界的事实，必须使用 ${STAGE_ACTION_TOOL_NAMES.notify_world}。一回合只落一份报告：多件事实合写在同一条，同一回合多次提交以后一次为准。`,
        ]
      : []),
    `读完就调用 ${finishTurn} 终结；写动作与终结可以放在同一次回复里，没有改动就直接终结。`,
    `本回合会写库的动作：environment 一次、通道一条、world 报告一份；区域与通路现状可改写多个；状态效果不受条数限制，按本舞台设定施予。`,
  ];

  return `# 当前舞台

## 当前时间
${renderTurnClock(context.turnClock)}

## 舞台
${stage.name}
${stage.profile}

## 当前环境
${stage.environment}

## 同舞台角色
${actorLines}${concealedLines}

## 区域
${describeStageZones(stage.zones)}

## 通路
${describeStageGates(stage.gates, context.passageByGate)}

## 可去舞台
${moveLines}

## 未开启的通道
${sealedLines}

# 本回合任务

${taskLines.join("\n")}`;
}
