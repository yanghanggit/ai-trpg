import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { wornDropIntent } from "../stage/dropIntent";
import { wornItemOf } from "./WornCard";

type Item = GameView["viewer"]["items"][number];

/**
 * 已装备件的拖拽：拖起来的是哪一件、松手落在哪。
 *
 * 与手牌那套分开记：一条拖动只会是其中一种（拖动预览、占位、行切换都只属于手牌）。
 * 放手落在手牌行就交给 `onUnequip`；落在别处不作数，这一件还在原处。
 */
export function useWornDrag({
  blocked,
  onUnequip,
}: {
  /** 换装被门禁挡住：卡本身已经不可拖，这里再挡一次松手。 */
  blocked: boolean;
  onUnequip: (item: Item) => void;
}) {
  /** 此刻拖着的已装备件；没有拖拽时为 null。 */
  const [card, setCard] = useState<Item | null>(null);

  function onDragStart(event: DragStartEvent) {
    const item = wornItemOf(event.active.data.current);
    if (item !== undefined) {
      setCard(item);
    }
  }

  function onDragEnd(event: DragEndEvent) {
    const item = card;
    setCard(null);
    if (item === null) {
      return;
    }
    const overId = event.over === null ? null : String(event.over.id);
    if (wornDropIntent({ overId, blocked }) === "unequip") {
      onUnequip(item);
    }
  }

  function onDragCancel() {
    setCard(null);
  }

  return { wornCard: card, onDragStart, onDragEnd, onDragCancel };
}
