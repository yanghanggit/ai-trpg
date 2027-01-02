import type { ViewerAction } from "../../../features/games/useAvailableActions";
import { actionSourcesLabel } from "../deck/card";
import Dialog from "./Dialog";

/**
 * 可用动作清单：一行一个，只回答「此刻能做什么」，也是完整清单
 * （四个不做牌的动作也在）。
 *
 * 与手牌同一个说法：短名在前，标识与说明随后。不选目标、不提交、不摆候选。
 *
 * 这份清单是兜底读数，标识只写在这里（手牌与详情都不写）：将来整块藏掉也不影响别的面。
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
    <Dialog title="可用动作" variant="grid" onClose={onClose}>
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
                <span className="actions__name">{action.name}</span>
                <code className="actions__kind">{action.kind}</code>
                <span className="actions__source">{actionSourcesLabel(action.sources)}</span>
              </div>
              <p className="actions__summary">{action.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
