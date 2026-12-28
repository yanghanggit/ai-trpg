import { displayActorName } from "../games/actorName";
import { displayStageName } from "../games/stageName";
import type { GameMessage } from "../games/useGameMessages";
import type { GameView } from "../games/useGameView";
import type { StageRoster } from "../games/useStageRoster";

/** `viewer` 按观看者收紧；`full` 是上帝视角。 */
export type EventDisplayMode = "viewer" | "full";

/** 观看者视角下两个独立的真名开关。 */
export type EventRevealOptions = {
  revealNames?: boolean;
  revealStageNames?: boolean;
};

export type EventActorInfo = {
  id: string;
  /** 签名序号；读不到时为 null。 */
  signatureSeq: number | null;
  /** 名单里的真名；读不到名单时为空。 */
  trueName: string | null;
  /** 观看者视角的称呼；没认出来就是未命名者。 */
  label: string;
  concealed: boolean;
  stageId: string | null;
  present: boolean;
};

/** 事件文本改写用的索引：只由投影与舞台名单生成。 */
export type EventContext = {
  gameSlug: string;
  viewerActorId: string;
  viewerName: string;
  stageId: string;
  stageName: string;
  stageActorIds: ReadonlySet<string>;
  actors: ReadonlyMap<string, EventActorInfo>;
  viewerSignatureSeq: number | null;
  stageNames: ReadonlyMap<string, string>;
  stageSeqs: ReadonlyMap<string, number>;
  visitedStageNames: ReadonlyMap<string, string>;
};

export function buildEventContext(view: GameView, roster?: readonly StageRoster[]): EventContext {
  const actors = new Map<string, EventActorInfo>();
  const stageNames = new Map<string, string>();
  const stageSeqs = new Map<string, number>();
  const visitedStageNames = new Map<string, string>();
  stageSeqs.set(view.stage.id, view.stage.stageSeq);

  const knownNames = new Map(view.names.map((entry) => [entry.signatureSeq, entry.name]));
  for (const stage of roster ?? []) {
    stageNames.set(stage.id, stage.name);
    stageSeqs.set(stage.id, stage.stageSeq);
    for (const actor of stage.actors) {
      actors.set(actor.id, {
        id: actor.id,
        signatureSeq: actor.signatureSeq,
        trueName: actor.name,
        label: knownNames.get(actor.signatureSeq) ?? "未命名者",
        concealed: actor.concealed,
        stageId: stage.id,
        present: false,
      });
    }
  }

  for (const place of view.knownWorld.places) {
    stageSeqs.set(place.stageId, place.stageSeq);
    if (place.visited && place.name !== null) {
      visitedStageNames.set(place.stageId, place.name);
    }
  }

  for (const actor of view.stage.actors) {
    const known = actors.get(actor.actorId);
    actors.set(actor.actorId, {
      id: actor.actorId,
      signatureSeq: actor.signatureSeq,
      trueName: known?.trueName ?? (actor.self ? view.viewer.name : null),
      label: actor.name,
      concealed: known?.concealed ?? (actor.self ? view.viewer.concealed : false),
      stageId: view.stage.id,
      present: true,
    });
  }

  const viewer = actors.get(view.viewer.actorId);
  const viewerSignatureSeq =
    viewer?.signatureSeq ?? view.stage.actors.find((actor) => actor.self)?.signatureSeq ?? null;
  actors.set(view.viewer.actorId, {
    id: view.viewer.actorId,
    signatureSeq: viewerSignatureSeq,
    trueName: viewer?.trueName ?? view.viewer.name,
    label: view.viewer.name,
    concealed: viewer?.concealed ?? view.viewer.concealed,
    stageId: view.stage.id,
    present: true,
  });

  return {
    gameSlug: view.game.slug,
    viewerActorId: view.viewer.actorId,
    viewerName: view.viewer.name,
    viewerSignatureSeq,
    stageId: view.stage.id,
    stageName: view.stage.name,
    stageActorIds: new Set(view.stage.actors.map((actor) => actor.actorId)),
    actors,
    stageNames,
    stageSeqs,
    visitedStageNames,
  };
}

export function actorLabelOf(
  context: EventContext,
  actorId: string | null,
  mode: EventDisplayMode,
  revealNames = false,
): string | null {
  if (actorId === null) {
    return null;
  }
  if (actorId === context.viewerActorId) {
    return context.viewerSignatureSeq === null
      ? context.viewerName
      : displayActorName(context.viewerName, context.viewerSignatureSeq);
  }
  const actor = context.actors.get(actorId);
  if (actor === undefined) {
    return mode === "full" ? actorId : "??";
  }
  const name = mode === "full" || revealNames ? (actor.trueName ?? actor.label) : actor.label;
  return actor.signatureSeq === null ? name : displayActorName(name, actor.signatureSeq);
}

function stageLabelWithSeq(context: EventContext, stageId: string, name: string): string {
  const stageSeq = context.stageSeqs.get(stageId);
  return stageSeq === undefined ? name : displayStageName(name, stageSeq);
}

export function stageLabelOf(
  context: EventContext,
  stageId: string | null,
  mode: EventDisplayMode,
  revealStageNames = false,
): string | null {
  if (stageId === null) {
    return null;
  }
  if (stageId === context.stageId) {
    return stageLabelWithSeq(context, stageId, context.stageName);
  }
  if (mode === "full" || revealStageNames) {
    const name = context.stageNames.get(stageId);
    if (name !== undefined) {
      return stageLabelWithSeq(context, stageId, name);
    }
    if (mode === "full") {
      return stageId;
    }
    const visited = context.visitedStageNames.get(stageId);
    return visited === undefined ? "别处" : stageLabelWithSeq(context, stageId, visited);
  }
  const visited = context.visitedStageNames.get(stageId);
  return visited === undefined ? "别处" : stageLabelWithSeq(context, stageId, visited);
}

/** 把正文里的真名换成当前展示名（含 `#序号`）；`full` 用真名，其余按称呼与真名开关。 */
export function eventContentOf(
  message: GameMessage,
  context: EventContext,
  mode: EventDisplayMode,
  reveal: EventRevealOptions = {},
): string {
  const replacements: { from: string; to: string }[] = [];
  for (const actor of context.actors.values()) {
    const trueName = actor.trueName;
    if (trueName === null || trueName.length === 0) {
      continue;
    }
    const label = actorLabelOf(context, actor.id, mode, reveal.revealNames === true) ?? actor.label;
    if (label !== trueName) {
      replacements.push({ from: trueName, to: label });
    }
  }
  // 舞台名按认知与开关收紧，同时带上 `#序号`。
  for (const [stageId, trueName] of context.stageNames) {
    if (trueName.length === 0) {
      continue;
    }
    const label = stageLabelOf(context, stageId, mode, reveal.revealStageNames === true);
    if (label !== null && label !== trueName) {
      replacements.push({ from: trueName, to: label });
    }
  }
  if (replacements.length === 0) {
    return message.content;
  }
  replacements.sort((left, right) => right.from.length - left.from.length);
  // 已经带 `#序号` 的展示名不重复追加。
  return replacements.reduce(
    (text, entry) => text.replace(new RegExp(`${escapeRegExp(entry.from)}(?!#\\d)`, "g"), entry.to),
    message.content,
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
