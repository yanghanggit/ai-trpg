import type { ViewerAction } from "../../../features/games/useAvailableActions";
import { ActorPortraitCard } from "../actors/Portrait";
import { actionSourceLabel } from "../deck/card";

/**
 * 一个动作的详情：同层面板，只读——不选目标、不提交。
 *
 * 只摆这个动作是什么、从哪儿来；候选（能指向谁、能去哪）不在这里，也不在别处摆。
 */
export default function ActionDialog({
  action,
  onClose,
}: {
  action: ViewerAction;
  onClose: () => void;
}) {
  return (
    <section className="action-detail" role="dialog" aria-label={action.name}>
      <header className="sheet__header">
        <h2>{action.name}</h2>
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
            <div>
              <dt>说明</dt>
              <dd>{action.summary}</dd>
            </div>
          </dl>
        </div>
        <div className="detail-side">
          <ActorPortraitCard kind="动作" name={action.name} />
        </div>
      </div>
    </section>
  );
}
