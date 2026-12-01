import type { ViewerAction } from "../../features/games/useAvailableActions";
import Dialog from "./Dialog";

/** 动作来源的一句话：固有、哪件武器、哪件随身道具。 */
function sourceLabel(source: ViewerAction["source"]): string {
  switch (source.kind) {
    case "innate":
      return "固有";
    case "slot":
      return `装备 · ${source.item}`;
    case "held":
      return `随身 · ${source.item}`;
  }
}

/**
 * 可用动作清单：这一版只回答「此刻能做什么」，不做选目标、不提交。
 *
 * 一行一个动作：说明、标识、来源。数据里还有目标、舞台、锚点这些候选，是留给
 * 「真的去做」那一刻的，不摆在静态清单里——清单里出现动态解释，读起来就不再是能力本身。
 */
export default function ActionsDialog({
  actions,
  loading,
  error,
  onClose,
}: {
  actions: ViewerAction[] | undefined;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}) {
  return (
    <Dialog title="动作" variant="grid" onClose={onClose}>
      {error === null ? null : (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {loading ? <p className="muted">读取中…</p> : null}
      {actions !== undefined && actions.length === 0 ? (
        <p className="muted">此刻没有可用动作。</p>
      ) : null}
      {actions === undefined || actions.length === 0 ? null : (
        <ul className="actions">
          {actions.map((action) => (
            <li key={action.kind} className="actions__row">
              <div className="actions__head">
                <span className="actions__summary">{action.summary}</span>
                <span className="actions__kind">{action.kind}</span>
                <span className="actions__source">{sourceLabel(action.source)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
