/** `agent-api` CLI 参数层守卫：列表、存档与生命周期命令的帮助与校验。 */

import { describe, expect, it, vi } from "vitest";
import { runAgentApiCli } from "../src/cli/agent-api";

type CliRun = { code: number; stdout: string; stderr: string };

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
    const code = await runAgentApiCli(argv);
    return { code, stdout: stdout.join(""), stderr: stderr.join("") };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

function jsonOf(result: CliRun): Record<string, unknown> {
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

describe("agent-api CLI", () => {
  it("--help 列出玩家流程的列表、存档与生命周期命令", async () => {
    const result = await run(["--help"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: agent-api");
    for (const command of [
      "login",
      "logout",
      "games",
      "abandon",
      "close",
      "delete",
      "snapshots",
      "snapshot-read",
      "available-actions",
      "wear-draft-create",
      "wear-draft-edit",
      "wear-draft-abandon",
      "wear-draft-confirm",
      "status-effect-add",
      "plan-create",
      "plan-list",
      "plan-get",
      "plan-execute",
      "plan-delete",
    ]) {
      expect(result.stdout).toContain(command);
    }
  });

  it("agent 推进的帮助列出临时指示参数", async () => {
    const help = await run(["agent", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("--hint <text>");
    expect(help.stdout).toContain("--actor <names...>");
  });

  it("列表与快照命令缺 --game 退出码 2", async () => {
    for (const command of ["snapshots", "snapshot-read"]) {
      const result = await run([command]);
      expect(result.code).toBe(2);
      expect(jsonOf(result)).toMatchObject({ ok: false, action: command });
    }
  });

  it("可用动作与换装草稿缺参数退出码 2", async () => {
    const actions = await run(["available-actions", "--game", "g"]);
    expect(actions.code).toBe(2);
    expect(jsonOf(actions)).toMatchObject({ ok: false, action: "available-actions" });
    expect(actions.stderr).toContain("--actor");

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
      "--slot",
      "weapon",
    ]);
    expect(conflict.code).toBe(2);
    expect(jsonOf(conflict).error).toContain("不能与");

    const badActions = await run([
      "wear-draft-confirm",
      "--game",
      "g",
      "--actor",
      "a",
      "--draft",
      "d",
      "--actions",
      "not-json",
    ]);
    expect(badActions.code).toBe(2);
    expect(jsonOf(badActions).error).toContain("--actions");
  });

  it("close 必须给原因，delete 与 abandon 必须给局", async () => {
    const close = await run(["close", "--game", "g"]);
    expect(close.code).toBe(2);
    expect(jsonOf(close)).toMatchObject({ ok: false, action: "close" });
    expect(close.stderr).toContain("--reason");

    for (const command of ["delete", "abandon"]) {
      const result = await run([command]);
      expect(result.code).toBe(2);
      expect(jsonOf(result)).toMatchObject({ ok: false, action: command });
      expect(result.stderr).toContain("--game");
    }
  });
  it("status-effect-add 与 agent-game 同名同参数，缺参数退出码 2", async () => {
    const missing = await run(["status-effect-add", "--game", "g", "--actor", "a"]);
    expect(missing.code).toBe(2);
    expect(jsonOf(missing)).toMatchObject({ ok: false, action: "status-effect-add" });
    expect(missing.stderr).toContain("--key");

    const badOp = await run([
      "status-effect-add",
      "--game",
      "g",
      "--actor",
      "a",
      "--key",
      "k",
      "--name",
      "n",
      "--content",
      "c",
      "--op",
      "burn:1",
    ]);
    expect(badOp.code).toBe(2);
    expect(jsonOf(badOp).error).toContain("--op");
  });

  it("计划命令缺参数退出码 2", async () => {
    const create = await run(["plan-create", "--game", "g"]);
    expect(create.code).toBe(2);
    expect(jsonOf(create)).toMatchObject({ ok: false, action: "plan-create" });

    const get = await run(["plan-get", "--game", "g"]);
    expect(get.code).toBe(2);
    expect(get.stderr).toContain("--plan");

    const list = await run(["plan-list", "--game", "g", "--kind", "world", "--stage", "s"]);
    expect(list.code).toBe(2);
    expect(jsonOf(list).error).toContain("kind=stage");
  });
});
