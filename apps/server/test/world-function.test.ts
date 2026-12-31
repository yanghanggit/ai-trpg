import { describe, expect, it } from "vitest";
import { worldFunctionPrompt } from "../src/game/agents/world-function";
import type { WorldState } from "../src/game/kernel/world-state";
import { TEST_WORLD } from "./test-world";

/** 压缩按记忆主体直取对应那一份宪法，不回落。 */
function worldWith(extra: Record<string, string>): WorldState {
  return {
    ...TEST_WORLD,
    name: TEST_WORLD.name,
    functionPrompts: { ...TEST_WORLD.functionPrompts, ...extra },
  } as unknown as WorldState;
}

describe("world function prompt", () => {
  it("uses the per-owner compact constitution for each memory owner", () => {
    const world = worldWith({});
    const prompts = TEST_WORLD.functionPrompts;

    expect(worldFunctionPrompt(world, "compact", "actor")).toBe(prompts["compact.actor"]);
    expect(worldFunctionPrompt(world, "compact", "stage")).toBe(prompts["compact.stage"]);
    expect(worldFunctionPrompt(world, "compact", "world")).toBe(prompts["compact.world"]);
  });

  it("does not fall back when the owner's compact constitution is missing", () => {
    const missing = worldWith({});
    delete (missing.functionPrompts as Record<string, string | undefined>)["compact.stage"];

    expect(() => worldFunctionPrompt(missing, "compact", "stage")).toThrow(/缺少世界职能宪法/);
  });

  it("other functions take their single constitution", () => {
    const world = worldWith({});

    expect(worldFunctionPrompt(world, "story")).toBe(TEST_WORLD.functionPrompts.story);
    expect(worldFunctionPrompt(world, "affixes")).toBe(TEST_WORLD.functionPrompts.affixes);
    expect(worldFunctionPrompt(world, "dialogueAudit")).toBe(
      TEST_WORLD.functionPrompts.dialogueAudit,
    );
  });

  it("refuses empty constitutions instead of streaming an empty prompt", () => {
    // 键存在但内容是空白 = 内容层写坏了，不回落、不静默：schema 也会拒绝这种内容。
    const blankActor = worldWith({ "compact.actor": "   " });
    expect(() => worldFunctionPrompt(blankActor, "compact", "actor")).toThrow(/缺少世界职能宪法/);

    const blankStory = worldWith({ story: "  " });
    expect(() => worldFunctionPrompt(blankStory, "story")).toThrow(/缺少世界职能宪法/);
  });
});
