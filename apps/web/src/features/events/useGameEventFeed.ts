import { unwrap } from "@ai-trpg/api-client/errors";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import type { GameMessage } from "../games/useGameMessages";

const PAGE_SIZE = 100;

function appendUnique(
  previous: readonly GameMessage[],
  incoming: readonly GameMessage[],
): GameMessage[] {
  if (incoming.length === 0) {
    return [...previous];
  }
  const known = new Set(previous.map((message) => message.sequence));
  return [...previous, ...incoming.filter((message) => !known.has(message.sequence))];
}

/** 按 `messageCursor` 增量补拉新事件；首次游标作为基线，不重放历史。 */
export function useGameEventFeed(
  slug: string,
  messageCursor: number | undefined,
): { messages: GameMessage[]; baseline: number } {
  const [messages, setMessages] = useState<GameMessage[]>([]);
  const seen = useRef<{ slug: string; sequence: number } | null>(null);

  useEffect(() => {
    if (slug.length === 0 || messageCursor === undefined) {
      return;
    }
    if (seen.current === null || seen.current.slug !== slug) {
      seen.current = { slug, sequence: messageCursor };
      setMessages([]);
      return;
    }
    if (messageCursor <= seen.current.sequence) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        let from = seen.current?.sequence ?? messageCursor;
        const goal = messageCursor;
        while (!cancelled && from < goal) {
          const page = unwrap(
            await api.GET("/api/v1/games/{game}/messages", {
              params: {
                path: { game: slug },
                query: { after: from, limit: PAGE_SIZE },
              },
            }),
          );
          if (cancelled) {
            return;
          }
          setMessages((previous) => appendUnique(previous, page.messages));
          const last = page.messages.at(-1)?.sequence;
          const next = last === undefined ? goal : Math.min(Math.max(last, from), goal);
          seen.current = {
            slug,
            sequence: Math.max(seen.current?.sequence ?? from, next),
          };
          if (page.messages.length < PAGE_SIZE) {
            seen.current = {
              slug,
              sequence: Math.max(seen.current.sequence, goal),
            };
            break;
          }
          from = next;
        }
      } catch {
        // 游标不推进，下一次变化再补。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, messageCursor]);

  return { messages, baseline: 0 };
}
