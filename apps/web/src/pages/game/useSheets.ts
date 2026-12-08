import { useEffect, useState } from "react";
import type { GameView } from "../../features/games/useGameView";
import type { MenuChoice } from "./MenuDialog";
import type { MapNode } from "./map/mapView";

/**
 * 打开的是哪一张浮窗。卡片、地图节点与左右两条边缘键共用这一个状态。
 *
 * 浮窗是栈：牌库里点一件东西，道具浮窗压在牌库上，关掉这一层退回去。
 */
export type Sheet =
  // 玩家这一份角色详情：从画布上自己那张卡打开，没有第二层入口，所以不带来源。
  | { kind: "player" }
  | { kind: "people" }
  | { kind: "act" }
  | { kind: "history" }
  | { kind: "stage" }
  | { kind: "world" }
  | { kind: "settings" }
  | { kind: "menu" }
  | { kind: "deck" }
  // 这一按会推谁：运行键旁边那颗小键打开，不受「键上只写得下三个」的限制。
  | { kind: "stepActors" }
  | { kind: "exit"; node: MapNode }
  | { kind: "anchor"; anchor: GameView["stage"]["anchors"][number] }
  // 压成一小摞的那几张：画布只画得下最上面那张，这里摊开。
  | { kind: "anchorItems"; anchor: GameView["stage"]["anchors"][number] }
  // 道具只存名字：穿脱之后投影会换一份，浮窗里读的必须是新读到的那件。
  // `from` 决定它是模态（牌库、画布上的锚点）还是同层详情（手牌、身上的一件）。
  // 身上那一件不带锚点：它在 `viewer.items` 里，脱下之后按名字仍然找得到。
  // 锚点上的东西不在背包里，所以连锚点一起记，重读时按 (锚点, 名字) 找。
  | { kind: "item"; name: string; from?: "hand" | "deck" | "anchor" | "worn"; anchorKey?: string }
  // NPC 那一份角色面板：卡片点开，内容只到投影为止（没有换装）。
  | { kind: "npc"; actorId: string }
  // 改名：从角色面板点进来，把这个人记成什么。
  | { kind: "rename"; actorId: string };

/** 菜单里的选择落到哪一叠浮窗。 */
export const MENU_SHEETS: Record<MenuChoice, Sheet> = {
  act: { kind: "act" },
  people: { kind: "people" },
  world: { kind: "world" },
  settings: { kind: "settings" },
};

/**
 * 同层详情：压在画布上、不遮手牌的那几种（舞台、玩家与 NPC、手牌与身上的一道道具、一摞的清单）。
 *
 * 它们不是原生 dialog，所以由 `useSheets` 自己接 ESC；同层只画栈顶那一张，
 * 关掉它下面那张就露出来——清单里点开一件，退回来还是清单。
 */
export function isLayerSheet(sheet: Sheet | undefined): boolean {
  if (sheet === undefined) {
    return false;
  }
  if (
    sheet.kind === "player" ||
    sheet.kind === "npc" ||
    sheet.kind === "stage" ||
    sheet.kind === "anchor" ||
    sheet.kind === "anchorItems"
  ) {
    return true;
  }
  return sheet.kind === "item" && sheet.from !== "deck";
}

/**
 * 浮窗栈的读写。
 *
 * 同层详情（玩家与 NPC、手牌与身上的一道道具）不是原生 dialog，ESC 由这里接，一次只关栈顶这一层。
 */
export function useSheets() {
  const [sheets, setSheets] = useState<Sheet[]>([]);

  const open = (next: Sheet) => setSheets((previous) => [...previous, next]);
  const close = () => setSheets((previous) => previous.slice(0, -1));
  /** 用一层替换当前这一层：菜单选项、地图上的节点都走这里。 */
  const replaceWith = (next: Sheet) => setSheets((previous) => [...previous.slice(0, -1), next]);

  /**
   * 同层详情只有一张：玩家那份、NPC 那份、手牌上的道具共用一个层位。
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
  function openHandCard(name: string) {
    const top = sheets.at(-1);
    if (top?.kind === "item" && top.from === "hand" && top.name === name) {
      return;
    }
    openLayer({ kind: "item", name, from: "hand" });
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
