import { useCallback, useEffect, useRef, useState } from "react";
import type { DeckRows } from "./deck";

/**
 * 「刚回到手牌的那一件」：它落在行尾，牌多时得把这一行滚过去才看得见。
 *
 * 牌先落进行里（`reconcile` 在下一轮渲染）才滚得到；没落进去就等下一次。
 * 新出现的牌自己滚一次（拾取、搜刮、被递交都算），首次渲染不算。
 */
export function useRevealCard(rows: DeckRows) {
  const seatRow = useRef<HTMLUListElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  /** 上一轮见过的牌：只在这里攒 id，不参与渲染。 */
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    const ids = new Set(rows.flat());
    const before = seen.current;
    seen.current = ids;
    if (before === null) {
      return;
    }
    const added = [...ids].filter((id) => !before.has(id));
    if (added.length === 0) {
      return;
    }
    // 一次只滚一处：同一轮进来好几张时滚最后一张（行尾那件）。
    setPending((previous) => previous ?? added.at(-1) ?? null);
  }, [rows]);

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
