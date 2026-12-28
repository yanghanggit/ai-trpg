import type { GameView } from "./useGameView";

/**
 * 角色展示名：只有「未命名者」拼签名序号。
 *
 * 有称呼就写称呼，重名也不拼序号；没有称呼时 `name` 已是「未命名者」，
 * 序号是观察者视角下可分辨的引用。
 */
export function displayActorName(name: string, signatureSeq: number): string {
  return name === "未命名者" ? `${name}#${signatureSeq}` : name;
}

/** 一个在场者（或带签名序号的投影）的展示名；真名开关打开时由 `trueName` 顶掉称呼。 */
export function labeledActorName(
  actor: { signatureSeq: number; name: string },
  trueName?: string | null,
): string {
  return displayActorName(trueName ?? actor.name, actor.signatureSeq);
}

/**
 * 自己给这个人起过称呼没有：`names` 里那条的来源是 `self`，内容预设是 `content`。
 * 重名时展示退回未命名者，这条来源不变。
 */
export function hasOwnName(
  names: readonly { signatureSeq: number; source: "content" | "self" }[],
  signatureSeq: number,
): boolean {
  return names.some((entry) => entry.signatureSeq === signatureSeq && entry.source === "self");
}

/** 观看者自己的展示名：从在场者里找 self；找不到时退回 viewer.name（此时没有序号可拼）。 */
export function selfLabelOf(view: GameView): string {
  const self = view.stage.actors.find((actor) => actor.self);
  return self === undefined ? view.viewer.name : displayActorName(self.name, self.signatureSeq);
}
