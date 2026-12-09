import { useCallback, useEffect, useRef, useState } from "react";
import type { DeckRows } from "./deck";

/**
 * 「刚回到手牌的那一件」：它落在行尾，牌多时得把这一行滚过去才看得见。
 *
 * 牌先落进行里（`reconcile` 在下一轮渲染）才滚得到；没落进去就等下一次。
 */
export function useRevealCard(rows: DeckRows) {
  const seatRow = useRef<HTMLUListElement>(null);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (pending === null) {
      return;
    }
    if (!rows.some((row) => row.includes(pending))) {
      return;
    }
    const card = seatRow.current?.querySelector<HTMLElement>(
      `[data-hand-card="${CSS.escape(pending)}"]`,
    );
    if (card === null || card === undefined) {
      return;
    }
    if (typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
    setPending(null);
  }, [pending, rows]);

  const reveal = useCallback((name: string) => setPending(name), []);

  return { seatRow, reveal };
}
