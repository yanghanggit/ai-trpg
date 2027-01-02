import { describe, expect, it } from "vitest";
import type { PhasedActionKind } from "../src/game/actions/catalog";
import {
  ACTION_KINDS,
  ACTION_PHASES,
  actionAllowedInPhase,
  DEATH_ACTION_KINDS,
  STAGE_ACTION_KINDS,
  WORLD_ACTION_KINDS,
} from "../src/game/actions/catalog";
import { STAGE_ACTION_TOOLKITS } from "../src/game/actions/stage/toolkit";
import {
  DEATH_ACTION_TOOL_NAMES,
  STAGE_ACTION_TOOL_NAMES,
  WORLD_ACTION_TOOL_NAMES,
} from "../src/game/actions/tool-names";
import type { ActorWithStage } from "../src/game/actor-state/locate";
import { deathPlanContext } from "../src/game/agents/death-plan/context";
import { worldTurnContext } from "../src/game/agents/world-turn/context";
import type { GameStateSlice } from "../src/game/kernel/game-state";

const stateWithWorldActions = (actions: readonly PhasedActionKind[]): GameStateSlice =>
  ({ world: { actions } }) as unknown as GameStateSlice;

const stateWithActorActions = (actions: readonly PhasedActionKind[]): GameStateSlice =>
  ({
    world: { stages: [{ actors: [{ name: "甲", actions }] }] },
  }) as unknown as GameStateSlice;

const actorWithActions = (actions: readonly PhasedActionKind[]): ActorWithStage =>
  ({ actor: { name: "甲", actions }, stage: {} }) as unknown as ActorWithStage;

describe("规划阶段的动作约束", () => {
  it("能力判定同时要求阶段匹配与内容声明", () => {
    expect(actionAllowedInPhase(["say", "drop_materials"], "say", "actor-turn")).toBe(true);
    expect(actionAllowedInPhase(["say", "drop_materials"], "drop_materials", "actor-turn")).toBe(
      false,
    );
    expect(actionAllowedInPhase(["say", "drop_materials"], "drop_materials", "death")).toBe(true);
    expect(actionAllowedInPhase(["notify_stage"], "notify_stage", "world-turn")).toBe(true);
    expect(actionAllowedInPhase(["notify_stage"], "notify_stage", "stage-turn")).toBe(false);
  });

  it("各阶段的动作表与工具名只含本阶段动作", () => {
    expect(Object.keys(STAGE_ACTION_TOOLKITS).sort()).toEqual([...STAGE_ACTION_KINDS].sort());
    expect(Object.keys(STAGE_ACTION_TOOL_NAMES).sort()).toEqual([...STAGE_ACTION_KINDS].sort());
    expect(Object.keys(DEATH_ACTION_TOOL_NAMES).sort()).toEqual([...DEATH_ACTION_KINDS].sort());
    expect(Object.keys(WORLD_ACTION_TOOL_NAMES)).toEqual([...WORLD_ACTION_KINDS]);
    expect(ACTION_KINDS.every((kind) => ACTION_PHASES[kind] === "actor-turn")).toBe(true);
    expect(DEATH_ACTION_KINDS.every((kind) => ACTION_PHASES[kind] === "death")).toBe(true);
    expect(STAGE_ACTION_KINDS.every((kind) => ACTION_PHASES[kind] === "stage-turn")).toBe(true);
    expect(WORLD_ACTION_KINDS.every((kind) => ACTION_PHASES[kind] === "world-turn")).toBe(true);
  });

  it("world 回合只暴露本阶段声明过的动作，非本阶段动作被滤掉", () => {
    expect(worldTurnContext(stateWithWorldActions(["notify_stage"])).allowed).toEqual([
      "notify_stage",
    ]);
    expect(worldTurnContext(stateWithWorldActions([])).allowed).toEqual([]);
    expect(
      worldTurnContext(stateWithWorldActions(["notify_stage", "say", "drop_materials"])).allowed,
    ).toEqual(["notify_stage"]);
  });

  it("死亡计划只暴露死者声明过的死亡动作", () => {
    expect(
      deathPlanContext(
        stateWithActorActions(["drop_materials"]),
        actorWithActions(["drop_materials"]),
      ).allowed,
    ).toEqual(["drop_materials"]);
    expect(deathPlanContext(stateWithActorActions([]), actorWithActions([])).allowed).toEqual([]);
    expect(
      deathPlanContext(
        stateWithActorActions(["say", "drop_materials"]),
        actorWithActions(["say", "drop_materials"]),
      ).allowed,
    ).toEqual(["drop_materials"]);
  });
});
