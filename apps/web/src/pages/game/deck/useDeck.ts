import { useCallback, useEffect, useState } from "react";
import { type DeckCard, type DeckRows, defaultRows, reconcile, sameRows } from "./deck";

/**
 * 牌库的运行时状态：只存在页面里，刷新就回默认。
 *
 * 三行没有分类语义，全部从第一行开始；投影重读之后按卡片 id 对齐，
 * 玩家排好的行与顺序留着，新牌追加到第一行。没有 localStorage / sessionStorage。
 */
export function useDeck(cards: readonly DeckCard[]) {
  const [rows, setRows] = useState<DeckRows>(() => defaultRows(cards));
  const [activeRow, setActiveRow] = useState(0);

  useEffect(() => {
    setRows((previous) => {
      const next = reconcile(previous, cards);
      // 没变就交回原来那一份：否则换一次 `cards` 引用就多渲染一轮。
      return sameRows(previous, next) ? previous : next;
    });
  }, [cards]);

  const replace = useCallback((next: DeckRows) => {
    setRows(next.map((row) => [...row]));
  }, []);

  return { rows, activeRow, setActiveRow, replace };
}
