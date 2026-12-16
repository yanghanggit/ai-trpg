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
    ]) {
      expect(result.stdout).toContain(command);
    }
  });

  it("列表与快照命令缺 --game 退出码 2", async () => {
    for (const command of ["snapshots", "snapshot-read"]) {
      const result = await run([command]);
      expect(result.code).toBe(2);
      expect(jsonOf(result)).toMatchObject({ ok: false, action: command });
    }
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
});
