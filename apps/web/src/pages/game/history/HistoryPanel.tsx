import { useLayoutEffect, useRef, useState } from "react";
import { describeApiError } from "../../../api/describeApiError";
import type { GameMessage } from "../../../features/games/useGameMessages";
import { useDebugDetails } from "../../../features/viewer/useDebugDetails";
import Dialog from "../sheets/Dialog";

/** 事件流的状态与增量入口；取数在容器里，面板只认这份形状。 */
export type HistoryState = {
  items: GameMessage[];
  total: number;
  hasMore: boolean;
  loadMore: () => void;
  loading: boolean;
  loadingMore: boolean;
  error?: unknown;
};

/** 全上下文事件流：按序号正序，越往下越新。 */
export default function HistoryPanel({ history }: { history: HistoryState }) {
  const endRef = useRef<HTMLDivElement>(null);
  /** 调试明细：开发期开关，默认开（见「系统设置」）。 */
  const debugDetails = useDebugDetails();
  /** 正在看数据源的那一条。 */
  const [inspected, setInspected] = useState<GameMessage | null>(null);
  /** 第一次落下来是「打开就到最新」，之后是「又多了几条」，可以带一点滑动。 */
  const first = useRef(true);
  const count = history.items.length;

  // 打开落在最新一条：读日志的人要的是刚才发生了什么，不是这一局的第 1 条。
  // 滚的是最近的可滚动祖先（侧板的 body），所以面板不用知道自己在哪个壳里。
  useLayoutEffect(() => {
    const end = endRef.current;
    // 没有条目就没有落点（空态、读取中、出错这三段都不渲染它）。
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
            {message.content}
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
      {/* 落点放在最后：滚到它，最新一条与「加载更多」一起进画面。 */}
      <div ref={endRef} aria-hidden="true" />

      {inspected === null ? null : (
        <Dialog title={`第 ${inspected.sequence} 条的数据源`} onClose={() => setInspected(null)}>
          <pre className="entries__json">{JSON.stringify(inspected, null, 2)}</pre>
        </Dialog>
      )}
    </>
  );
}
