import { useCallback, useEffect, useState } from "react";
import { type DeckItem, type DeckRows, defaultRows, moveCard, reconcile } from "./deck";

/**
 * 牌库的运行时状态：只存在页面里，刷新就回默认。
 *
 * 四行没有分类语义，全部从第一行开始；投影重读之后按卡片 id 对齐，
 * 玩家排好的行与顺序留着，新道具追加到第一行。没有 localStorage / sessionStorage。
 */
export function useDeck(items: readonly DeckItem[]) {
  const [rows, setRows] = useState<DeckRows>(() => defaultRows(items));
  const [activeRow, setActiveRow] = useState(0);

  useEffect(() => {
    setRows((previous) => reconcile(previous, items));
  }, [items]);

  const move = useCallback((name: string, toRow: number, toIndex: number) => {
    setRows((previous) => moveCard(previous, name, toRow, toIndex));
  }, []);

  return { rows, activeRow, setActiveRow, move };
}
