import ActorSheet from "./ActorSheet";
import { actorLabel, type StageActor } from "./actorLabel";
import { ActorPortrait } from "./Portrait";

/**
 * NPC 那一份角色面板（没被玩家接管的那位）：和玩家那份同一块面板、同一套读法。
 *
 * 看得见的只有投影里那几样——称呼、引用与外观观察；属性、背包、槽位是玩家自己的
 * 读数，NPC 没有，也不该在这里假装有。所以这一层没有换装、没有拖放。
 */
export default function NpcActorDetail({
  actor,
  trueName,
  renameBlocked,
  onRename,
  onClose,
}: {
  actor: StageActor;
  /** 调试开关打开时的真名。 */
  trueName: string | null;
  /** 改不了名的理由；`null` 就是改得了。 */
  renameBlocked: string | null;
  /** 打开改名：认得的称呼是自己写的，入口就在这一层。 */
  onRename: () => void;
  onClose: () => void;
}) {
  return (
    <ActorSheet
      kind="NPC"
      name={actorLabel(actor, trueName)}
      note="角色"
      onClose={onClose}
      side={
        <div className="detail-art" role="img" aria-label="立绘预留">
          <ActorPortrait kind="NPC" name={trueName ?? actor.name} />
        </div>
      }
    >
      <dl className="rows">
        {trueName === null ? null : (
          <div>
            <dt>真名</dt>
            <dd>{trueName}</dd>
          </div>
        )}
        <div>
          <dt>引用</dt>
          <dd>{actor.token}</dd>
        </div>
        <div>
          <dt>形态</dt>
          <dd>{actor.form}</dd>
        </div>
        <div>
          <dt>外观</dt>
          <dd>{actor.appearance}</dd>
        </div>
        {/* 倒下的人才多一行：活着是默认，不占版面。 */}
        {actor.alive ? null : (
          <div>
            <dt>状态</dt>
            <dd>没有站起来</dd>
          </div>
        )}
      </dl>
      <div className="detail-actions">
        <button
          type="button"
          className="button button--ghost"
          disabled={renameBlocked !== null}
          title={renameBlocked ?? `把 ${actor.token} 记成你叫的名字`}
          onClick={onRename}
        >
          改名
        </button>
      </div>
    </ActorSheet>
  );
}
