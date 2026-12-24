/**
 * 服务端可驱动的操作：CLI 与 HTTP 共用的唯一编排层。
 *
 * `play` 建局 / 读状态 / 接管 / 玩家动作 / 回合；`inspect` 探针与记忆；
 * `debug-files` 落盘与阅览调试产物。传输层只负责参数与错误，不重复编排。
 */

export * from "../game/player/request";
export * from "./action-order";
export * from "./appearance";
export * from "./appearance-jobs";
export * from "./build";
export * from "./cognition";
export * from "./deaths";
export * from "./debug-files";
export * from "./effects";
export * from "./games";
export * from "./graph";
export * from "./inspect";
export * from "./inspect-jobs";
export * from "./jobs";
export * from "./play";
export * from "./prompts";
export * from "./restore";
export * from "./services";
export * from "./story-jobs";
export * from "./trace";
export * from "./turn-jobs";
export * from "./view";
export * from "./wear-draft";
