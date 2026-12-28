import type { GameView } from "./useGameView";

/**
 * 客户端统一的角色展示名：`名字#签名序号`。
 *
 * 有称呼（包括重名的称呼）写称呼；没有称呼时 `name` 已是「未命名者」。
 * 序号是观察者视角下可分辨的引用。
 */
export function displayActorName(name: string, signatureSeq: number): string {
  return `${name}#${signatureSeq}`;
}

/** 一个在场者（或带签名序号的投影）的展示名；真名开关打开时由 `trueName` 顶掉称呼。 */
export function labeledActorName(
  actor: { signatureSeq: number; name: string },
  trueName?: string | null,
): string {
  return displayActorName(trueName ?? actor.name, actor.signatureSeq);
}

/** 观看者自己的展示名：从在场者里找 self；找不到时退回 viewer.name（此时没有序号可拼）。 */
export function selfLabelOf(view: GameView): string {
  const self = view.stage.actors.find((actor) => actor.self);
  return self === undefined ? view.viewer.name : labeledActorName(self);
}
