/** 身份：登录拿会话令牌，登出撤销当前会话。 */

import type { Command } from "commander";
import { z } from "zod";
import { describeFailure } from "../../errors";
import { emit } from "../../io";
import { type GlobalFlags, loginSession } from "../client";
import { addApiCommand } from "../command";

const GROUP = "身份";
const ACTION = "login";

export function registerAuthCommands(program: Command): void {
  program
    .command("login")
    .description("用开发期账号登录，输出会话令牌与身份")
    .helpGroup(GROUP)
    .action(async (_options, cmd: Command) => {
      try {
        const result = await loginSession(cmd.optsWithGlobals<GlobalFlags>());
        emit({ ok: true, action: ACTION, ...result });
      } catch (error) {
        throw describeFailure(error, ACTION);
      }
    });

  addApiCommand(program, {
    name: "logout",
    group: GROUP,
    summary: "退出当前会话；令牌由 --token / AGENT_API_TOKEN 给出，缺省时先自动登录再登出",
    schema: z.object({}),
    run: async (_input, client) =>
      (await client.call({ method: "POST", path: "/auth/logout" })) as Record<string, unknown>,
  });
}
