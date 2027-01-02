import type { ToolDefinition } from "../../../llm/types";
import type { StageTurnContext } from "../../agents/stage-turn/context";
import type { StagePlanSession } from "../../agents/stage-turn/plan-session";
import { GameError } from "../../errors";
import type { StageAction, StageActionKind } from "../../kernel/stage-action";
import { STAGE_ACTION_TOOL_NAMES } from "../tool-names";
import { buildAddStatusEffectTool, parseAddStatusEffect } from "./add-status-effect";
import { buildNotifyWorldTool, parseWorldNotification } from "./notify-world";
import { buildOpenPassageTool, parseOpenPassage } from "./open-passage";
import { buildSubmitEnvironmentTool, parseEnvironment } from "./submit-environment";
import { buildUpdateGateTool, parseUpdateGate } from "./update-gate";
import { buildUpdateZoneTool, parseUpdateZone } from "./update-zone";

/**
 * stage 动作的装配表：kind → 工具形状与写进本回合计划的步骤。
 *
 * `Record<StageActionKind, …>` 保证新增动作时工具契约与收集步骤同时补齐；
 * 工具形状按本舞台此刻的可供性生成。
 */
export type StageActionToolkit = {
  build: (context: StageTurnContext) => ToolDefinition;
  /** 把工具参数收进本回合计划草稿。 */
  collect: (session: StagePlanSession, args: Record<string, unknown>) => string;
  /** 能力有、但此刻无处可用时不出现（例如通道全都开着）。 */
  available?: (context: StageTurnContext) => boolean;
};

/** 按 kind 收窄解析结果；分支写错在编译期暴露。 */
function narrow<Kind extends StageActionKind>(
  action: StageAction,
  kind: Kind,
): Extract<StageAction, { kind: Kind }> {
  if (action.kind !== kind) {
    throw new GameError("invalid_state", `解析结果不是 ${kind}`);
  }
  return action as Extract<StageAction, { kind: Kind }>;
}

export const STAGE_ACTION_TOOLKITS: Record<StageActionKind, StageActionToolkit> = {
  submit_environment: {
    build: () => buildSubmitEnvironmentTool(),
    collect: (session, args) => {
      const environment = parseEnvironment(args);
      if (environment === undefined) {
        throw new GameError(
          "invalid_action",
          `${STAGE_ACTION_TOOL_NAMES.submit_environment} 需要非空 environment`,
        );
      }
      session.setEnvironment(environment);
      return "environment 已加入本回合计划";
    },
  },
  add_status_effect: {
    build: (context) =>
      buildAddStatusEffectTool({ targetActorKeys: context.statusEffectTargetKeys }),
    // 台上没有人时没有用武之地。
    available: (context) => context.statusEffectTargetKeys.length > 0,
    collect: (session, args) => {
      session.addStatusEffect(narrow(parseAddStatusEffect(args), "add_status_effect"));
      return "状态效果已加入本回合计划";
    },
  },
  notify_world: {
    build: () => buildNotifyWorldTool(),
    collect: (session, args) => {
      session.addNotification(parseWorldNotification(args));
      return "通知已加入本回合计划";
    },
  },
  open_passage: {
    build: (context) => buildOpenPassageTool(context.sealed.map((ref) => ref.stageSeq)),
    available: (context) => context.sealed.length > 0,
    collect: (session, args) => {
      session.addPassage(narrow(parseOpenPassage(args), "open_passage").targetStageSeq);
      return "通道开启已加入本回合计划";
    },
  },
  update_zone: {
    build: (context) => buildUpdateZoneTool(context.zoneKeys),
    available: (context) => context.zoneKeys.length > 0,
    collect: (session, args) => {
      session.addZone(narrow(parseUpdateZone(args), "update_zone"));
      return "区域现状已加入本回合计划";
    },
  },
  update_gate: {
    build: (context) => buildUpdateGateTool(context.gateKeys),
    available: (context) => context.gateKeys.length > 0,
    collect: (session, args) => {
      session.addGate(narrow(parseUpdateGate(args), "update_gate"));
      return "通路现状已加入本回合计划";
    },
  },
};
