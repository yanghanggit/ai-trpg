import { useLayoutEffect, useRef, useState } from "react";
import { describeApiError } from "../../../api/describeApiError";
import { contentSegmentsOf } from "../../../features/events/contentSegments";
import EventContent from "../../../features/events/EventContent";
import type { EventContext } from "../../../features/events/eventContext";
import { presentEvent } from "../../../features/events/presentation";
import type { GameMessage } from "../../../features/games/useGameMessages";
import { useDebugDetails } from "../../../features/viewer/useDebugDetails";
import Dialog from "../sheets/Dialog";

/** 事件流的展示状态与增量入口。 */
export type HistoryState = {
  items: GameMessage[];
  total: number;
  hasMore: boolean;
  loadMore: () => void;
  loading: boolean;
  loadingMore: boolean;
  error?: unknown;
};

/** 事件流按序号正序；`context` 在时按观看者认知显示，两个真名开关各自放宽。 */
export default function HistoryPanel({
  history,
  context,
  revealNames = false,
  revealStageNames = false,
}: {
  history: HistoryState;
  context?: EventContext;
  revealNames?: boolean;
  revealStageNames?: boolean;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  /** 调试明细开关，默认关。 */
  const debugDetails = useDebugDetails();
  const [inspected, setInspected] = useState<GameMessage | null>(null);
  /** 首次定位无滑动，之后平滑。 */
  const first = useRef(true);
  const count = history.items.length;

  // 滚到最新一条（最近的可滚动祖先）。
  useLayoutEffect(() => {
    const end = endRef.current;
    if (count === 0 || end === null || typeof end.scrollIntoView !== "function") {
      return;
    }
    end.scrollIntoView({ block: "end", behavior: first.current ? "auto" : "smooth" });
    first.current = false;
  }, [count]);

  if (history.error !== undefined) {
    return (
      <p className="form-error" role="alert">
        {describeApiError(history.error)}
      </p>
    );
  }

  if (history.loading) {
    return <p className="muted">读取中…</p>;
  }

  if (history.items.length === 0) {
    return <p className="muted">还没有任何事件。</p>;
  }

  return (
    <>
      <ol className="entries">
        {history.items.map((message) => (
          <li key={message.id}>
            <span className="entries__kind">
              #{message.sequence} · {message.kind}
              {debugDetails ? (
                <button
                  type="button"
                  className="entries__debug"
                  aria-label={`第 ${message.sequence} 条的数据源`}
                  onClick={() => setInspected(message)}
                >
                  调试
                </button>
              ) : null}
            </span>
            {context === undefined ? (
              message.content
            ) : (
              <EventContent
                segments={contentSegmentsOf(
                  presentEvent(message, context, "viewer", { revealNames, revealStageNames }),
                )}
              />
            )}
          </li>
        ))}
      </ol>

      {history.hasMore ? (
        <footer className="sheet__footer">
          <button
            type="button"
            className="button button--ghost"
            onClick={history.loadMore}
            disabled={history.loadingMore}
          >
            {history.loadingMore ? "读取中…" : "加载更多"}
          </button>
        </footer>
      ) : null}
      {/* 滚动落点。 */}
      <div ref={endRef} aria-hidden="true" />

      {inspected === null ? null : (
        <Dialog title={`第 ${inspected.sequence} 条的数据源`} onClose={() => setInspected(null)}>
          <pre className="entries__json">{JSON.stringify(inspected, null, 2)}</pre>
        </Dialog>
      )}
    </>
  );
}
