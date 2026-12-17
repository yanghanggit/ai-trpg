import type { GameMessage } from "../games/useGameMessages";
import type { GameView } from "../games/useGameView";
import type { StageRoster } from "../games/useStageRoster";

/** `player` 按观看者收紧；`full` 是上帝视角。 */
export type EventDisplayMode = "player" | "full";

/** 玩家视角下两个独立的真名开关。 */
export type EventRevealOptions = {
  revealNames?: boolean;
  revealStageNames?: boolean;
};

export type EventActorInfo = {
  id: string;
  handle: string;
  /** 名单里的真名；读不到名单时为空。 */
  trueName: string | null;
  /** 玩家视角的称呼；没认出来就是编号。 */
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
  stageNames: ReadonlyMap<string, string>;
  visitedStageNames: ReadonlyMap<string, string>;
};

export function buildEventContext(view: GameView, roster?: readonly StageRoster[]): EventContext {
  const actors = new Map<string, EventActorInfo>();
  const stageNames = new Map<string, string>();
  const visitedStageNames = new Map<string, string>();

  for (const stage of roster ?? []) {
    stageNames.set(stage.id, stage.name);
    for (const actor of stage.actors) {
      actors.set(actor.id, {
        id: actor.id,
        handle: actor.handle,
        trueName: actor.name,
        label: actor.handle,
        concealed: actor.concealed,
        stageId: stage.id,
        present: false,
      });
    }
  }

  for (const place of view.knownWorld.places) {
    if (place.visited && place.name !== null) {
      visitedStageNames.set(place.stageId, place.name);
    }
  }

  for (const actor of view.stage.actors) {
    const known = actors.get(actor.actorId);
    actors.set(actor.actorId, {
      id: actor.actorId,
      handle: actor.handle,
      trueName: known?.trueName ?? (actor.self ? view.viewer.name : null),
      label: actor.name,
      concealed: known?.concealed ?? (actor.self ? view.viewer.concealed : false),
      stageId: view.stage.id,
      present: true,
    });
  }

  const viewer = actors.get(view.viewer.actorId);
  actors.set(view.viewer.actorId, {
    id: view.viewer.actorId,
    handle: viewer?.handle ?? view.viewer.name,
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
    stageId: view.stage.id,
    stageName: view.stage.name,
    stageActorIds: new Set(view.stage.actors.map((actor) => actor.actorId)),
    actors,
    stageNames,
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
    return context.viewerName;
  }
  const actor = context.actors.get(actorId);
  if (actor === undefined) {
    return mode === "full" ? actorId : "??";
  }
  if (mode === "full" || revealNames) {
    return actor.trueName ?? actor.label;
  }
  return actor.present ? actor.label : actor.handle;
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
    return context.stageName;
  }
  if (mode === "full" || revealStageNames) {
    const name = context.stageNames.get(stageId);
    if (name !== undefined) {
      return name;
    }
    if (mode === "full") {
      return stageId;
    }
    return context.visitedStageNames.get(stageId) ?? "别处";
  }
  return context.visitedStageNames.get(stageId) ?? "别处";
}

/** 玩家视角把正文里的真名换成观看者称呼；`full` 原样返回。 */
export function eventContentOf(
  message: GameMessage,
  context: EventContext,
  mode: EventDisplayMode,
  reveal: EventRevealOptions = {},
): string {
  if (mode === "full") {
    return message.content;
  }
  const replacements: { from: string; to: string }[] = [];
  if (reveal.revealNames !== true) {
    for (const actor of context.actors.values()) {
      const trueName = actor.trueName;
      if (trueName === null || trueName.length === 0) {
        continue;
      }
      const label = actorLabelOf(context, actor.id, mode) ?? actor.handle;
      if (label !== trueName) {
        replacements.push({ from: trueName, to: label });
      }
    }
  }
  if (reveal.revealStageNames !== true) {
    // 舞台名按认知收紧。
    for (const [stageId, trueName] of context.stageNames) {
      if (trueName.length === 0) {
        continue;
      }
      const label = stageLabelOf(context, stageId, mode);
      if (label !== null && label !== trueName) {
        replacements.push({ from: trueName, to: label });
      }
    }
  }
  if (replacements.length === 0) {
    return message.content;
  }
  replacements.sort((left, right) => right.from.length - left.from.length);
  return replacements.reduce(
    (text, entry) => text.split(entry.from).join(entry.to),
    message.content,
  );
}
