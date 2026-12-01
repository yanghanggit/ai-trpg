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

/** 候选名单：按动作给的那几样拼成一行，空的就不占位。 */
function candidates(action: ViewerAction): string[] {
  const groups: [string, readonly string[] | undefined][] = [
    ["目标", action.targets],
    ["道具", action.items],
    ["槽位", action.slots],
    ["舞台", action.stages],
    ["锚点", action.anchors],
    ["台上", action.stageItems],
  ];
  return groups
    .filter(([, values]) => values !== undefined && values.length > 0)
    .map(([label, values]) => `${label}：${(values ?? []).join(" / ")}`);
}

/**
 * 可用动作清单：这一版只显示「现在能做什么」，不做选目标、不提交。
 *
 * 数据由服务端算好（固有 ∪ 槽位携带 ∪ 持有携带），这里只负责读得懂：一行一个动作，
 * 说明与来源在上，候选在下。以后要选择与提交，在这个列表上长，不在这里猜规则。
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
                {action.maxTargets > 1 ? (
                  <span className="actions__cap">最多 {action.maxTargets} 个目标</span>
                ) : null}
              </div>
              {candidates(action).length === 0 ? null : (
                <p className="actions__candidates">{candidates(action).join("　")}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
