import ActorBody from "./ActorBody";
import ActorSheet from "./ActorSheet";
import { actorLabel, type StageActor } from "./actorLabel";
import { ActorPortrait } from "./Portrait";

/**
 * NPC 那一份角色面板：默认只写投影里看得见的那几样；`fullInfo` 打开时改画 `sheet`，
 * 与主角同粒度，但只读。
 */
export default function NpcActorDetail({
  actor,
  fullInfo,
  trueName,
  renameBlocked,
  onRename,
  onOpenItem,
  onClose,
}: {
  actor: StageActor;
  /** 完整信息：按主角的粒度画这位的读数；能看，不能换。 */
  fullInfo: boolean;
  /** 名单里的真名；「显示 NPC 真名」关着时为 null。 */
  trueName: string | null;
  /** 改不了名的理由；`null` 就是改得了。 */
  renameBlocked: string | null;
  /** 打开改名：认得的称呼是自己写的，入口就在这一层。 */
  onRename: () => void;
  /** 点开这位身上的一件。 */
  onOpenItem: (item: StageActor["sheet"]["items"][number]) => void;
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
      {fullInfo ? (
        <ActorBody
          sheet={actor.sheet}
          // 别人的效果只画参与外观的那几条：没写可见文本的，外观里也没有。
          effects={actor.sheet.statusEffects.filter((effect) => effect.appearsInAppearance)}
          token={actor.token}
          form={actor.form}
          appearance={actor.appearance}
          worn={{ onOpen: onOpenItem }}
        />
      ) : (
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
      )}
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
