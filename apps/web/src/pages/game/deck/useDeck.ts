import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type DeckCard,
  type DeckRows,
  defaultRows,
  pinFirstRow,
  reconcile,
  sameRows,
} from "./deck";

/**
 * 牌库的运行时状态：只存在页面里，刷新就回默认。
 *
 * 三行没有分类语义，全部从第一行开始；投影重读之后按卡片 id 对齐，
 * 玩家排好的行与顺序留着，新牌追加到第一行。没有 localStorage / sessionStorage。
 *
 * `pinned` 是只能待在第一行的牌（动作牌与状态效果牌）：它只是整理规则的一道约束，牌种不进来。
 */
export function useDeck(cards: readonly DeckCard[], pinned: readonly string[] = []) {
  const [rows, setRows] = useState<DeckRows>(() => defaultRows(cards));
  const [activeRow, setActiveRow] = useState(0);
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);

  useEffect(() => {
    setRows((previous) => {
      const next = pinFirstRow(reconcile(previous, cards), pinnedSet);
      // 没变就交回原来那一份：否则换一次 `cards` 引用就多渲染一轮。
      return sameRows(previous, next) ? previous : next;
    });
  }, [cards, pinnedSet]);

  const replace = useCallback((next: DeckRows) => {
    setRows(next.map((row) => [...row]));
  }, []);

  return { rows, activeRow, setActiveRow, replace };
}
