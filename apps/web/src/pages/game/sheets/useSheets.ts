import { useEffect, useState } from "react";
import type { ViewerAction } from "../../../features/games/useAvailableActions";
import type { GameView } from "../../../features/games/useGameView";
import type { DialogueKind } from "../../../features/turns/turnDraft";
import { actionSourceKey, type Card, unhandledCard } from "../deck/card";
import type { MapNode } from "../map/mapView";
import type { MenuChoice } from "./MenuDialog";

/**
 * 打开的是哪一张浮窗。卡片、地图节点与左右两条边缘键共用这一个状态。
 *
 * 浮窗是栈：牌库里点一件东西，道具浮窗压在牌库上，关掉这一层退回去。
 */
export type Sheet =
  // 自己这一份角色详情：从画布上自己那张卡打开，没有第二层入口，所以不带来源。
  | { kind: "self" }
  | { kind: "names" }
  | { kind: "saves" }
  | { kind: "act" }
  | { kind: "history" }
  | { kind: "stage" }
  | { kind: "world" }
  | { kind: "settings" }
  | { kind: "menu" }
  | { kind: "deck" }
  // 回合顺位投影：打开时的画布决定 `surface`。
  | { kind: "turnOrderProjection"; surface: "stage" | "world" }
  | { kind: "exit"; node: MapNode }
  | { kind: "zone"; zone: GameView["stage"]["zones"][number] }
  | { kind: "gate"; gate: GameView["stage"]["gates"][number] }
  // 道具只存名字：穿脱之后投影会换一份，浮窗里读的必须是新读到的那件。
  // `from` 决定它是模态（只有牌库）还是一层详情（手牌、身上的一件、舞台上的、别人身上的）。
  // 自己身上那一件不在容器里：它在 `viewer.items` 里，脱下之后按名字仍然找得到。
  // 舞台容器上的东西不在随身道具里，所以连容器一起记，重读时按 (容器, 名字) 找。
  // 别人身上的件按 (那位, 名字) 找，只在完整信息那一栏出现。
  // `cardId` 只是「刚才点开的是哪张牌」：回来点亮同一张，不参与寻址。
  | {
      kind: "item";
      name: string;
      from?: "hand" | "deck" | "stage" | "worn" | "npc";
      containerKind?: "zone" | "gate";
      containerKey?: string;
      actorId?: string;
      cardId?: string;
    }
  // NPC 那一份角色面板：卡片点开，内容只到投影为止（没有换装）。
  | { kind: "npc"; actorId: string }
  // 一个动作来源实例：按 `actionKind` 与来源 key 重读，不留快照。
  | { kind: "action"; actionKind: ViewerAction["kind"]; sourceKey: string; cardId?: string }
  // 一条状态效果：按 `key` 重读；`cardId` 只是「刚才点开的是哪张牌」，不参与寻址。
  | { kind: "statusEffect"; key: string; cardId?: string }
  // 写桌上那一句：只有桌上那张牌开这一层（手牌上那张是只读详情）。
  | { kind: "announce" }
  // 写桌上那一次发出（与宣告同一层）。
  | { kind: "emanate" }
  // 某个人身上的对话草稿：一条就直接写，多了先看名单（名单再往上叠一层）。
  | { kind: "dialogues"; target: number }
  // 写其中一句：按 `kind` 重读，不留快照。
  | { kind: "dialogue"; dialogueKind: DialogueKind }
  // 改名：从角色面板点进来，把这个人记成什么。
  | { kind: "rename"; actorId: string };

/** 菜单里的选择落到哪一叠浮窗。 */
export const MENU_SHEETS: Record<MenuChoice, Sheet> = {
  act: { kind: "act" },
  names: { kind: "names" },
  saves: { kind: "saves" },
  world: { kind: "world" },
  settings: { kind: "settings" },
};

/** 一张牌点开是哪一层；`cardId` 只用来回来点亮同一张，不参与寻址。 */
export function sheetOfCard(card: Card, from: "hand" | "deck"): Sheet {
  switch (card.type) {
    case "item":
      return { kind: "item", name: card.item.name, from, cardId: card.id };
    case "action":
      return {
        kind: "action",
        actionKind: card.action.kind,
        sourceKey: actionSourceKey(card.source),
        cardId: card.id,
      };
    case "statusEffect":
      return { kind: "statusEffect", key: card.statusEffect.key, cardId: card.id };
    default:
      return unhandledCard(card);
  }
}

/** 手牌上该点亮哪一张：只有从手牌点开的才亮。 */
export function openedHandCardId(sheet: Sheet | undefined): string | null {
  if (sheet?.kind === "action" || sheet?.kind === "statusEffect") {
    return sheet.cardId ?? null;
  }
  return sheet?.kind === "item" && sheet.from === "hand" ? (sheet.cardId ?? null) : null;
}

/**
 * 同层详情：压在画布上、不遮手牌的那几种（舞台、自己与 NPC、区域、手牌与身上的一道道具）。
 *
 * 它们不是原生 dialog，所以由 `useSheets` 自己接 ESC；同层只画栈顶那一张。
 */
export function isLayerSheet(sheet: Sheet | undefined): boolean {
  if (sheet === undefined) {
    return false;
  }
  if (
    sheet.kind === "self" ||
    sheet.kind === "npc" ||
    sheet.kind === "stage" ||
    sheet.kind === "zone" ||
    sheet.kind === "gate"
  ) {
    return true;
  }
  if (
    sheet.kind === "action" ||
    sheet.kind === "statusEffect" ||
    sheet.kind === "announce" ||
    sheet.kind === "emanate" ||
    sheet.kind === "dialogue" ||
    sheet.kind === "dialogues"
  ) {
    return true;
  }
  return sheet.kind === "item" && sheet.from !== "deck";
}

/**
 * 浮窗栈的读写。
 *
 * 同层详情（自己与 NPC、手牌与身上的一道道具）不是原生 dialog，ESC 由这里接，一次只关栈顶这一层。
 */
export function useSheets() {
  const [sheets, setSheets] = useState<Sheet[]>([]);

  const open = (next: Sheet) => setSheets((previous) => [...previous, next]);
  const close = () => setSheets((previous) => previous.slice(0, -1));
  /** 用一层替换当前这一层：菜单选项、地图上的节点都走这里。 */
  const replaceWith = (next: Sheet) => setSheets((previous) => [...previous.slice(0, -1), next]);

  /**
   * 同层详情只有一张：自己那份、NPC 那份、手牌上的道具共用一个层位。
   *
   * 点另一张就是切换，不在旁边再叠一张——否则两张详情会同时压着画布。
   */
  function openLayer(next: Sheet) {
    setSheets((previous) => {
      const sameLayer = isLayerSheet(previous.at(-1));
      return sameLayer ? [...previous.slice(0, -1), next] : [...previous, next];
    });
  }

  /** 点一张手牌：已经开着这一张时什么都不做。 */
  function openHandCard(card: Card) {
    if (openedHandCardId(sheets.at(-1)) === card.id) {
      return;
    }
    openLayer(sheetOfCard(card, "hand"));
  }

  const topSheet = sheets.at(-1);
  const layerDetailOpen = isLayerSheet(topSheet);

  useEffect(() => {
    if (!layerDetailOpen) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      setSheets((previous) => previous.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layerDetailOpen]);

  return {
    sheets,
    topSheet,
    layerDetailOpen,
    open,
    close,
    replaceWith,
    openLayer,
    openHandCard,
  };
}
