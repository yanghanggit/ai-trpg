import type { GameMessage } from "../games/useGameMessages";
import {
  actorLabelOf,
  type EventContext,
  type EventDisplayMode,
  type EventRevealOptions,
  eventContentOf,
  stageLabelOf,
} from "./eventContext";

/** 弹窗注册表按它挑特化组件。 */
export type EventCategory =
  | "dialogue"
  | "combat"
  | "movement"
  | "inventory"
  | "appearance"
  | "death"
  | "ambient"
  | "action"
  | "generic";

export type EventLayout = "character" | "scene";

const CATEGORIES: Readonly<Record<string, EventCategory>> = {
  say: "dialogue",
  whisper: "dialogue",
  announce: "dialogue",
  emanate: "dialogue",
  call: "dialogue",
  strike: "combat",
  cleave: "combat",
  brawl: "combat",
  move: "movement",
  teleport: "movement",
  equip: "inventory",
  unequip: "inventory",
  pickup: "inventory",
  loot: "inventory",
  give: "inventory",
  steal: "inventory",
  inspect: "inventory",
  use: "inventory",
  fit: "inventory",
  appearance: "appearance",
  death: "death",
  environment_change: "ambient",
  world_notification: "ambient",
  effect_change: "ambient",
  passage_change: "ambient",
  zone_change: "ambient",
  gate_change: "ambient",
  wait: "action",
  hide: "action",
  reveal: "action",
};

const KIND_LABELS: Readonly<Record<string, string>> = {
  say: "对话",
  whisper: "耳语",
  announce: "宣告",
  emanate: "发出",
  call: "传音",
  strike: "攻击",
  cleave: "横扫",
  brawl: "肉搏",
  move: "移动",
  teleport: "传送",
  equip: "换装",
  unequip: "卸下",
  pickup: "拾取",
  loot: "搜刮",
  give: "递物",
  steal: "窃取",
  inspect: "查看",
  use: "使用",
  fit: "对上",
  appearance: "外观",
  death: "死亡",
  environment_change: "环境",
  world_notification: "世界",
  effect_change: "状态",
  passage_change: "通道",
  zone_change: "区域",
  gate_change: "通路",
  wait: "等待",
  hide: "隐匿",
  reveal: "现身",
};

export function eventCategoryOf(kind: string): EventCategory {
  return CATEGORIES[kind] ?? "generic";
}

export function eventKindLabelOf(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

export function eventLayoutOf(category: EventCategory): EventLayout {
  return category === "ambient" ? "scene" : "character";
}

const SOURCE_PRIMARY: ReadonlySet<string> = new Set([
  "say",
  "whisper",
  "announce",
  "emanate",
  "strike",
  "cleave",
  "brawl",
  "move",
  "teleport",
  "equip",
  "unequip",
  "pickup",
  "loot",
  "give",
  "steal",
  "inspect",
  "use",
  "fit",
  "appearance",
  "wait",
  "hide",
  "reveal",
]);

function subjectsOf(message: GameMessage): {
  portraitActorId: string | null;
  otherActorId: string | null;
} {
  if (message.kind === "death") {
    return {
      portraitActorId: message.targetActorId ?? message.sourceActorId,
      otherActorId: message.targetActorId === null ? null : message.sourceActorId,
    };
  }
  if (message.kind === "call") {
    return { portraitActorId: message.targetActorId, otherActorId: null };
  }
  if (SOURCE_PRIMARY.has(message.kind)) {
    const portraitActorId = message.sourceActorId ?? message.targetActorId;
    return {
      portraitActorId,
      otherActorId:
        portraitActorId === message.sourceActorId ? message.targetActorId : message.sourceActorId,
    };
  }
  return {
    portraitActorId: message.targetActorId ?? message.sourceActorId,
    otherActorId: message.targetActorId === null ? null : message.sourceActorId,
  };
}

export type PresentedEvent = {
  event: GameMessage;
  category: EventCategory;
  kindLabel: string;
  layout: EventLayout;
  content: string;
  portraitActorId: string | null;
  portraitLabel: string | null;
  otherActorId: string | null;
  otherLabel: string | null;
  stageLabel: string | null;
  fromStageLabel: string | null;
  toStageLabel: string | null;
};

export function presentEvent(
  event: GameMessage,
  context: EventContext,
  mode: EventDisplayMode,
  reveal: EventRevealOptions = {},
): PresentedEvent {
  const category = eventCategoryOf(event.kind);
  const { portraitActorId, otherActorId } = subjectsOf(event);
  const payloadFrom =
    typeof event.payload.fromStageId === "string" ? event.payload.fromStageId : null;
  const payloadTo = typeof event.payload.toStageId === "string" ? event.payload.toStageId : null;
  const revealNames = reveal.revealNames === true;
  const revealStageNames = reveal.revealStageNames === true;
  const stageLabel = stageLabelOf(context, event.stageId, mode, revealStageNames);
  return {
    event,
    category,
    kindLabel: eventKindLabelOf(event.kind),
    layout: eventLayoutOf(category),
    content: eventContentOf(event, context, mode, reveal),
    portraitActorId,
    portraitLabel: actorLabelOf(context, portraitActorId, mode, revealNames),
    otherActorId,
    otherLabel: actorLabelOf(context, otherActorId, mode, revealNames),
    stageLabel,
    fromStageLabel:
      payloadFrom === null ? null : stageLabelOf(context, payloadFrom, mode, revealStageNames),
    toStageLabel:
      payloadTo === null ? stageLabel : stageLabelOf(context, payloadTo, mode, revealStageNames),
  };
}
