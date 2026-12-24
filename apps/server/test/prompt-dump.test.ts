import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  dumpSystemPrompts,
  MANIFEST_FILE,
  PROMPTS_DIR_ENV,
  promptsRoot,
  safeFileName,
  timestampName,
} from "../src/debug/prompt-dump";

const input = {
  game: { user: "developer", slug: "clock-e2e" },
  world: { name: "枯钟修道院", contentVersion: "test.v1" },
  worldPrompt: "WORLD PROMPT",
  functionPromptDumps: [{ name: "affixes", prompt: "FUNCTION PROMPT" }],
  actorPrompts: [{ name: "奥德里克", prompt: "ACTOR PROMPT" }],
  stagePrompts: [{ name: "灰烬门廊", prompt: "STAGE PROMPT" }],
};

describe("prompt dump", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ai-trpg-prompts-"));
  });

  afterAll(async () => {
    delete process.env[PROMPTS_DIR_ENV];
    await rm(root, { recursive: true, force: true });
  });

  it("writes world/actor/stage prompts into a timestamped container", async () => {
    process.env[PROMPTS_DIR_ENV] = root;
    const dir = await dumpSystemPrompts(input, { now: new Date("2026-10-23T12:34:56") });

    expect(dir).toBe(join(root, "developer", "clock-e2e", "20261023_123456_枯钟修道院_test.v1"));
    expect(await readFile(join(dir as string, "枯钟修道院.md"), "utf8")).toContain("WORLD PROMPT");
    expect(existsSync(join(dir as string, "world.md"))).toBe(false);
    expect(existsSync(join(dir as string, "world-agent.md"))).toBe(false);
    expect(await readFile(join(dir as string, "actors", "奥德里克.md"), "utf8")).toContain(
      "ACTOR PROMPT",
    );
    expect(await readFile(join(dir as string, "stages", "灰烬门廊.md"), "utf8")).toContain(
      "STAGE PROMPT",
    );
    expect(await readFile(join(dir as string, "functions", "affixes.md"), "utf8")).toContain(
      "FUNCTION PROMPT",
    );
    const manifest = JSON.parse(await readFile(join(dir as string, MANIFEST_FILE), "utf8"));
    expect(manifest.game.slug).toBe("clock-e2e");
    expect(manifest.files.map((file: { path: string }) => file.path)).toEqual([
      "枯钟修道院.md",
      "functions/affixes.md",
      "stages/灰烬门廊.md",
      "actors/奥德里克.md",
    ]);
    expect(manifest.files[0].kind).toBe("world");
    expect(manifest.files[0].bytes).toBe("WORLD PROMPT".length);
  });

  it("keeps two games created in the same second apart", async () => {
    process.env[PROMPTS_DIR_ENV] = root;
    const now = new Date("2026-10-23T12:34:57");
    const first = await dumpSystemPrompts(input, { now });
    const second = await dumpSystemPrompts(input, { now });
    expect(first).not.toBe(second);
    expect(second?.startsWith(first as string)).toBe(true);
    expect(second).not.toBe(first);
  });

  it("skips dumping in tests unless PROMPTS_DIR is set", async () => {
    delete process.env[PROMPTS_DIR_ENV];
    expect(await dumpSystemPrompts(input)).toBeNull();
  });

  it("sanitizes names and renders the world prompt", () => {
    expect(safeFileName("舞台/奥德里克 的墓园")).toBe("舞台_奥德里克_的墓园");
    expect(safeFileName("")).toBe("unnamed");
    expect(timestampName(new Date("2026-01-02T03:04:05"))).toBe("20260102_030405");
    expect(promptsRoot(root)).toBe(root);
  });
});
