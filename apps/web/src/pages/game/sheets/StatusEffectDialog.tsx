import { ActorPortraitCard } from "../actors/Portrait";
import { signed, statusEffectTime, type ViewerStatusEffect } from "../actors/statusEffect";

/** 一条状态效果的详情：同层只读面板，内容与读数照投影原样画。 */
export default function StatusEffectDialog({
  statusEffect,
  onClose,
}: {
  statusEffect: ViewerStatusEffect;
  onClose: () => void;
}) {
  const stats = statusEffect.stats.map((read) => `${read.label} ${signed(read.value)}`).join(" · ");
  const turnReads = statusEffect.turnReads.map((read) => `${read.label} ${read.value}`).join(" · ");

  return (
    <section className="status-effect-detail" role="dialog" aria-label={statusEffect.name}>
      <header className="sheet__header">
        <h2>{statusEffect.name}</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="detail-body">
        <div className="detail-info">
          <dl className="rows">
            <div>
              <dt>时长</dt>
              <dd>{statusEffectTime(statusEffect.duration)}</dd>
            </div>
            {stats === "" ? null : (
              <div>
                <dt>属性</dt>
                <dd>{stats}</dd>
              </div>
            )}
            {turnReads === "" ? null : (
              <div>
                <dt>每回合</dt>
                <dd>{turnReads}</dd>
              </div>
            )}
            <div>
              <dt>说明</dt>
              <dd>{statusEffect.content}</dd>
            </div>
            {statusEffect.appearance === undefined ? null : (
              <div>
                <dt>可见外观</dt>
                <dd>{statusEffect.appearance}</dd>
              </div>
            )}
          </dl>
        </div>
        <div className="detail-side">
          <ActorPortraitCard name={statusEffect.name} />
        </div>
      </div>
    </section>
  );
}
