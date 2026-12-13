/**
 * 玩家回合在命令行里的形状：`--remember` / `--ask-route` 是认知，搭在任何一条动作命令上。
 *
 * `agent-game` 直连服务、`agent:api` 走 HTTP，但两条工作流的命令与参数保持一致，
 * 所以拼回合的规则只有这一份。
 */

import { z } from "zod";
import { GameError } from "../game/errors";
import type { PlayerActionRequest, PlayerTurnRequest } from "../game/player/request";
import { optionalOption } from "./args";

export const rememberOption = () =>
  optionalOption("--remember <pairs...>", "可选：顺手改称呼，写成 目标=名字，可重复");
export const askRouteOption = () =>
  optionalOption("--ask-route <stages...>", "可选：顺手问一条从当前舞台到这里的路线");

/** 每条动作命令都能收的搭车参数。 */
export const cognitionOptions = () => [rememberOption(), askRouteOption()];

export const cognitionFields = {
  remember: z.array(z.string().trim().min(1)).optional(),
  askRoute: z.array(z.string().trim().min(1)).optional(),
};

export type CognitionFlags = { remember?: string[]; askRoute?: string[] };

/** `--remember 目标=名字`：按第一个等号分左右，两侧都不能空。 */
function rememberPair(raw: string): { target: string; name: string } {
  const at = raw.indexOf("=");
  const target = at === -1 ? "" : raw.slice(0, at).trim();
  const name = at === -1 ? "" : raw.slice(at + 1).trim();
  if (target.length === 0 || name.length === 0) {
    throw new GameError("invalid_action", `--remember 需要 目标=名字: ${raw}`);
  }
  return { target, name };
}

/** 一个回合：这条动作，加搭车的认知；`action` 省略时只剩认知。 */
export function turnOf(
  input: CognitionFlags,
  action?: PlayerActionRequest,
  extra: Pick<PlayerTurnRequest, "identities" | "routes"> = {},
): PlayerTurnRequest {
  const identities = [...(extra.identities ?? []), ...(input.remember ?? []).map(rememberPair)];
  const routes = [...(extra.routes ?? []), ...(input.askRoute ?? []).map((to) => ({ to }))];
  return {
    ...(action === undefined ? {} : { actions: [action] }),
    ...(identities.length === 0 ? {} : { identities }),
    ...(routes.length === 0 ? {} : { routes }),
  };
}
