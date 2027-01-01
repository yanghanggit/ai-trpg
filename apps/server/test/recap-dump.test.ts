import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dumpRecap } from "../src/var-files/recap-dump";

describe("recap dump", () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  it("writes a timestamped markdown recap with metadata and avoids overwriting", async () => {
    root = await mkdtemp(join(tmpdir(), "ai-trpg-recaps-"));
    const input = {
      user: "developer",
      gameName: "角色死亡故事 E2E",
      gameSlug: "player-death-recap-e2e",
      gameStatus: "completed",
      contentVersion: "test.v1",
      version: 4,
      recap: "测试角色把测试对象击倒在测试舞台里。",
      iterations: 5,
      memoriesRead: ["world:测试世界", "actor:测试角色"],
      eventsRead: true,
      now: new Date("2026-01-02T03:04:05"),
    };

    const path = await dumpRecap(input, { root });
    expect(path).toContain(join("developer", "player-death-recap-e2e", "20260102_030405.md"));
    const content = await readFile(path, "utf8");
    expect(content).toContain("# 角色死亡故事 E2E · 本局回顾");
    expect(content).toContain("- slug: player-death-recap-e2e");
    expect(content).toContain("- 状态: completed");
    expect(content).toContain("- agent 迭代数: 5");
    expect(content).toContain("读取记忆: 2");
    expect(content).toContain("测试角色把测试对象击倒在测试舞台里。");

    const second = await dumpRecap(input, { root });
    expect(second).not.toBe(path);
    expect(second).toContain("_2.md");
  });
});
