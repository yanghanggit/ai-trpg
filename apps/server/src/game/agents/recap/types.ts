import type { Logger } from "../../../logging";

/**
 * 本局回顾的输入输出：跑一次，交一段正文。
 *
 * 结果里带着这次读了哪些记忆、有没有读事件流——复盘时能确认 agent 真的看过全局，
 * 而不是只照着 world 的名字编。
 */

export type RecapOptions = {
  maxIterations?: number;
  logger?: Logger;
};

export type RecapResult = {
  gameId: string;
  gameName: string;
  gameSlug: string;
  gameStatus: string;
  contentVersion: string;
  version: number;
  recap: string;
  iterations: number;
  memoriesRead: string[];
  eventsRead: boolean;
};
