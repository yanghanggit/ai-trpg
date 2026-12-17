import { useEffect, useMemo, useRef, useState } from "react";
import type { GameMessage } from "../games/useGameMessages";
import type { EventContext, EventDisplayMode, EventRevealOptions } from "./eventContext";
import { isEventVisible } from "./eventPolicy";
import { type PresentedEvent, presentEvent } from "./presentation";

export type EventQueueState = {
  current: PresentedEvent | null;
  /** 含当前在内还剩几条。 */
  remaining: number;
  next: () => void;
  /** 跳过剩下的全部。 */
  skipAll: () => void;
};

/** 基线之后的新事件按 `sequence` 入队；隐藏的也记为已处理，不回溯弹出。 */
export function useEventQueue({
  messages,
  baseline,
  context,
  mode,
  revealNames,
  revealStageNames,
}: {
  messages: readonly GameMessage[];
  baseline: number;
  context: EventContext;
  mode: EventDisplayMode;
} & EventRevealOptions): EventQueueState {
  const [queue, setQueue] = useState<GameMessage[]>([]);
  const processed = useRef(new Set<number>());
  const gameSlug = useRef(context.gameSlug);

  useEffect(() => {
    if (gameSlug.current !== context.gameSlug) {
      gameSlug.current = context.gameSlug;
      processed.current = new Set<number>();
      setQueue([]);
    }
    const sorted = [...messages].sort((left, right) => left.sequence - right.sequence);
    const added: GameMessage[] = [];
    for (const message of sorted) {
      if (message.sequence <= baseline) {
        processed.current.add(message.sequence);
        continue;
      }
      if (processed.current.has(message.sequence)) {
        continue;
      }
      processed.current.add(message.sequence);
      if (!isEventVisible(message, context, mode)) {
        continue;
      }
      added.push(message);
    }
    if (added.length > 0) {
      setQueue((previous) => [...previous, ...added]);
    }
  }, [messages, baseline, context, mode]);

  const head = queue[0] ?? null;
  const current = useMemo(
    () =>
      head === null ? null : presentEvent(head, context, mode, { revealNames, revealStageNames }),
    [head, context, mode, revealNames, revealStageNames],
  );
  return useMemo(
    () => ({
      current,
      remaining: queue.length,
      next: () => setQueue((previous) => previous.slice(1)),
      skipAll: () => setQueue([]),
    }),
    [current, queue.length],
  );
}
