import type { StageSeq } from "./addressing/refs";
import type { StatusEffect } from "./status-effects";

/**
 * 舞台施予的效果规格：定义随调用一起给——文本、时长、可见外观与结算模式。
 * 不含 `stats` 与 `ops`：属性调整与每回合数值后果只来自内容注入与开发期 CLI。
 */
export type StatusEffectSpec = Omit<StatusEffect, "stats" | "ops">;

/** stage 的一次仲裁动作；与 actor / world 的计划同构，都是有序动作列表。 */
export type StageAction =
  | { kind: "submit_environment"; environment: string }
  | { kind: "add_status_effect"; targetActorKey: string; statusEffect: StatusEffectSpec }
  | { kind: "notify_world"; notification: string }
  | { kind: "open_passage"; targetStageSeq: StageSeq }
  | {
      kind: "update_zone";
      targetZoneKey: string;
      situation?: string;
    }
  | {
      kind: "update_gate";
      targetGateKey: string;
      situation?: string;
    };

/** 舞台能执行的动作；能力清单成员，由 `StageAction` 派生。 */
export type StageActionKind = StageAction["kind"];
