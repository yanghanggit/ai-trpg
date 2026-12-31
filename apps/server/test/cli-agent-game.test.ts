/**
 * `agent-game` CLI 的参数层守卫：帮助、退出码、参数归属与用法错误文案。
 *
 * 不覆盖业务结果（那属于 `game` 服务层的用例）；这里只钉住「用法错误在打开数据库之前
 * 就被拦住」与「stdout 始终是 JSON 信封（帮助/版本除外）」这两条契约。
 */

import { describe, expect, it, vi } from "vitest";
import { runAgentGameCli } from "../src/cli/agent-game";

type CliRun = { code: number; stdout: string; stderr: string };

/** 直接驱动入口函数，不 fork 进程：避免 tsx 启动开销，同时能断言退出码。 */
async function run(argv: string[]): Promise<CliRun> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const outSpy = vi.spyOn(process.stdout, "write").mockImplementation(((
    chunk: string | Uint8Array,
  ) => {
    stdout.push(String(chunk));
    return true;
  }) as typeof process.stdout.write);
  const errSpy = vi.spyOn(process.stderr, "write").mockImplementation(((
    chunk: string | Uint8Array,
  ) => {
    stderr.push(String(chunk));
    return true;
  }) as typeof process.stderr.write);
  try {
    const code = await runAgentGameCli(argv);
    return { code, stdout: stdout.join(""), stderr: stderr.join("") };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

function jsonOf(result: CliRun): Record<string, unknown> {
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

describe("agent-game CLI", () => {
  it("--help 列出按用途分组的子命令", async () => {
    const result = await run(["--help"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: agent-game");
    for (const group of ["建局与读取", "玩家动作", "回合推进", "排查与维护", "轨迹"]) {
      expect(result.stdout).toContain(group);
    }
    expect(result.stdout).toContain("player-recognize-identity");
    expect(result.stdout).toContain("ask-route");
    expect(result.stdout).toContain("visited-stages");
    expect(result.stdout).toContain("available-actions");
    expect(result.stdout).toContain("wear-draft-create");
    expect(result.stdout).toContain("wear-draft-edit");
    expect(result.stdout).toContain("wear-draft-abandon");
    expect(result.stdout).toContain("wear-draft-confirm");
    expect(result.stdout).toContain("plan-create");
    expect(result.stdout).toContain("plan-list");
    expect(result.stdout).toContain("plan-get");
    expect(result.stdout).toContain("plan-execute");
    expect(result.stdout).toContain("plan-delete");
  });

  it("agent 推进的帮助列出临时指示参数", async () => {
    const help = await run(["agent", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("--hint <text>");
    expect(help.stdout).toContain("--actor <names...>");
  });

  it("-v 打印版本", async () => {
    const result = await run(["-v"]);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("子命令 help 只列该命令的参数", async () => {
    const result = await run(["player-say", "--help"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: agent-game player-say");
    expect(result.stdout).toContain("--message <text>");
    expect(result.stdout).toContain("--tags <tags...>");
    expect(result.stdout).not.toContain("--slot");
  });

  it("未知命令退出码 2，action 保留用户输入", async () => {
    const result = await run(["bogus-command"]);
    expect(result.code).toBe(2);
    expect(jsonOf(result)).toMatchObject({ ok: false, action: "bogus-command" });
  });

  it("缺少必需参数退出码 2", async () => {
    const result = await run(["player-say", "--game", "g"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--actor");
  });

  it("参数按命令生效：status 不接受 --actor", async () => {
    const result = await run(["status", "--game", "g", "--actor", "a"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unknown option '--actor'");
  });

  it("--slot 只接受 EQUIPMENT_SLOTS", async () => {
    const result = await run([
      "player-equip",
      "--game",
      "g",
      "--actor",
      "a",
      "--item",
      "1",
      "--slot",
      "head",
    ]);
    expect(result.code).toBe(2);
    expect(jsonOf(result)).toMatchObject({ ok: false, action: "player-equip" });
  });

  it("互斥参数在打库之前就被拦下", async () => {
    const use = await run(["player-use", "--game", "g", "--actor", "a", "--item", "1"]);
    expect(use.code).toBe(2);
    expect(jsonOf(use)).toMatchObject({
      ok: false,
      action: "player-use",
      error: "player-use 需要 --target 或 --stage 二选一",
    });

    const create = await run([
      "create",
      "--user",
      "u",
      "--seed",
      "dark-fantasy:bell-monastery",
      "--world",
      "{}",
    ]);
    expect(create.code).toBe(2);
    expect(jsonOf(create).error).toContain("只能四选一");
  });

  it("换装草稿的用法错误在打库之前拦住", async () => {
    const edit = await run(["wear-draft-edit", "--game", "g", "--actor", "a", "--draft", "d"]);
    expect(edit.code).toBe(2);
    expect(jsonOf(edit).error).toContain("--equip");

    const conflict = await run([
      "wear-draft-create",
      "--game",
      "g",
      "--actor",
      "a",
      "--equip",
      "1",
      "--unequip",
      "2",
    ]);
    expect(conflict.code).toBe(2);
    expect(jsonOf(conflict).error).toContain("不能与");
  });

  it("message 只吃 --sequence", async () => {
    const help = await run(["message", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("--sequence <n>");
    expect(help.stdout).not.toContain("--after");

    const missing = await run(["message", "--game", "g"]);
    expect(missing.code).toBe(2);
    expect(jsonOf(missing).action).toBe("message");
  });

  it("memory 的三选一与 --owner 的 --name 约束", async () => {
    const both = await run(["memory", "--game", "g", "--actor", "a", "--stage", "s"]);
    expect(both.code).toBe(2);
    expect(jsonOf(both).action).toBe("memory");

    const noName = await run(["memory", "--game", "g", "--owner", "actor"]);
    expect(noName.code).toBe(2);
    expect(jsonOf(noName).error).toContain("--name");
  });

  it("agent / stage / appearance 只吃显式名单，不再有 --all", async () => {
    const none = await run(["agent", "--game", "g"]);
    expect(none.code).toBe(2);
    expect(jsonOf(none).error).toContain("--actor");

    // `--all` 不再是名单的替代品：单给 `--all` 仍算缺名单，连名字给上则直接被当成未知参数。
    const allOnly = await run(["agent", "--game", "g", "--all"]);
    expect(allOnly.code).toBe(2);
    expect(jsonOf(allOnly).error).toContain("--actor");

    const allWithNames = await run(["agent", "--game", "g", "--actor", "a", "--all"]);
    expect(allWithNames.code).toBe(2);
    expect(jsonOf(allWithNames).error).toContain("unknown option '--all'");

    const stage = await run(["stage", "--game", "g"]);
    expect(stage.code).toBe(2);
    expect(jsonOf(stage).error).toContain("--stage");

    const appearance = await run(["appearance", "--game", "g"]);
    expect(appearance.code).toBe(2);
    expect(jsonOf(appearance).error).toContain("--actor");
  });

  it("行动轮的收轮 / 移除必须给 --round，读取可以不给", async () => {
    const missing = await run(["round-complete", "--game", "g"]);
    expect(missing.code).toBe(2);
    expect(jsonOf(missing).error).toContain("--round");

    const removed = await run(["round-remove", "--game", "g"]);
    expect(removed.code).toBe(2);
    expect(jsonOf(removed).error).toContain("--round");

    // show 的 --round 是可选的：省略就读进行中的那一轮。
    const help = await run(["round-show", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("--round");
  });

  it("tick 的用法守卫：缺 --game 退出码 2，-h 列出四个开关", async () => {
    const missing = await run(["tick"]);
    expect(missing.code).toBe(2);
    expect(jsonOf(missing).error).toContain("--game");

    const help = await run(["tick", "--help"]);
    expect(help.code).toBe(0);
    for (const flag of ["--ticks", "--interval", "--open", "--dry-run"]) {
      expect(help.stdout).toContain(flag);
    }
  });

  it("trace 无子命令时默认 list", async () => {
    const result = await run(["trace"]);
    expect(result.code).toBe(0);
    expect(jsonOf(result)).toMatchObject({ ok: true, action: "trace", sub: "list" });
  });

  it("trace schema 不需要数据库", async () => {
    const result = await run(["trace", "schema"]);
    expect(result.code).toBe(0);
    expect(jsonOf(result)).toMatchObject({ ok: true, action: "trace", sub: "schema" });
  });

  it("找不到回合时 ok:false 且退出码 1", async () => {
    const result = await run(["trace", "show", "--turn", "__missing-turn__"]);
    expect(result.code).toBe(1);
    expect(jsonOf(result)).toMatchObject({ ok: false, action: "trace" });
  });
  it("计划命令的用法守卫：目标三选一、--actions 只跟 --actor、读写执行都要 --plan", async () => {
    const noTarget = await run(["plan-create", "--game", "g"]);
    expect(noTarget.code).toBe(2);
    expect(jsonOf(noTarget).error).toContain("--actor、--stage 或 --world");

    const both = await run(["plan-create", "--game", "g", "--actor", "a", "--stage", "s"]);
    expect(both.code).toBe(2);
    expect(jsonOf(both).error).toContain("只能一个");

    const actionsAlone = await run([
      "plan-create",
      "--game",
      "g",
      "--stage",
      "s",
      "--actions",
      "[]",
    ]);
    expect(actionsAlone.code).toBe(2);
    expect(jsonOf(actionsAlone).error).toContain("--actions 只能与 --actor");

    const badActions = await run([
      "plan-create",
      "--game",
      "g",
      "--actor",
      "a",
      "--actions",
      "nope",
    ]);
    expect(badActions.code).toBe(2);
    expect(jsonOf(badActions).error).toContain("--actions 不是合法 JSON");

    const listConflict = await run(["plan-list", "--game", "g", "--actor", "a", "--stage", "s"]);
    expect(listConflict.code).toBe(2);
    expect(jsonOf(listConflict).error).toContain("只能二选一");

    const listKind = await run(["plan-list", "--game", "g", "--kind", "stage", "--actor", "a"]);
    expect(listKind.code).toBe(2);
    expect(jsonOf(listKind).error).toContain("kind=actor");

    for (const command of ["plan-get", "plan-execute", "plan-delete"]) {
      const missing = await run([command, "--game", "g"]);
      expect(missing.code).toBe(2);
      expect(missing.stderr).toContain("--plan");
    }
  });
});
