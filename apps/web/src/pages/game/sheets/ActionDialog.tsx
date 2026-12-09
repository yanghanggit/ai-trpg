import type { ViewerAction } from "../../../features/games/useAvailableActions";
import { actionSourceLabel } from "../deck/card";

/**
 * 一个动作的详情：同层面板，只读——不选目标、不提交。
 *
 * 候选只在这里摆（清单只摆「能做什么」），空的那一行也写出来。
 */
export default function ActionDialog({
  action,
  onClose,
}: {
  action: ViewerAction;
  onClose: () => void;
}) {
  return (
    <section className="action-detail" role="dialog" aria-label={action.summary}>
      <header className="sheet__header">
        <h2>{action.summary}</h2>
        <span className="sheet__aside">{action.kind}</span>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="detail-body">
        <div className="detail-info">
          <dl className="rows">
            <div>
              <dt>来源</dt>
              <dd>{actionSourceLabel(action.source)}</dd>
            </div>
            {action.maxTargets > 1 ? (
              <div>
                <dt>目标上限</dt>
                <dd>一次最多 {action.maxTargets} 个</dd>
              </div>
            ) : null}
            {candidatesOf(action).map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.names.join(" · ")}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

/** 服务端算好的候选，一样不推导；空的写「此刻没有」。 */
function candidatesOf(action: ViewerAction): { label: string; names: readonly string[] }[] {
  const rows: { label: string; names: readonly string[] }[] = [];
  const add = (label: string, names: readonly string[] | undefined) => {
    if (names !== undefined) {
      rows.push({ label, names: names.length === 0 ? ["此刻没有"] : names });
    }
  };
  add("可指向", action.targets);
  add("可去", action.stages);
  add("锚点", action.anchors);
  add("舞台道具", action.stageItems);
  return rows;
}
