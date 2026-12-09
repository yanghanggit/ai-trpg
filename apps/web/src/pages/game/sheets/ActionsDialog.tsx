import type { ViewerAction } from "../../../features/games/useAvailableActions";
import Dialog from "./Dialog";

/** 动作来源的一句话：固有、哪件武器、哪件随身道具。 */
function sourceLabel(source: ViewerAction["source"]): string {
  switch (source.kind) {
    case "innate":
      return "固有";
    case "slot":
      // 槽位自己的名字：武器借出的动作就写「武器 · …」，不拿上位词「装备」代替。
      return `${source.slotLabel} · ${source.item}`;
    case "held":
      return `随身 · ${source.item}`;
  }
}

/**
 * 可用动作清单：一行一个动作，只回答「此刻能做什么」。
 *
 * 这是能力读数，不是行动入口：不选目标、不提交、不摆候选。候选（目标 / 舞台 /
 * 锚点 / 舞台道具）是动手那一刻的东西，放进静态清单就会把「能做什么」与
 * 「这一下怎么做」混成一份。动作的种类与合并结果全部来自服务端，页面不推导。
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
