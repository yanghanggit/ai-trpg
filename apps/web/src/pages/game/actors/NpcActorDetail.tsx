import { displayActorName } from "../../../features/games/actorName";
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
  renamed,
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
  /** 自己给这位起过称呼没有；重名时展示退回未命名者，仍算改过。 */
  renamed: boolean;
  /** 改不了名的理由；`null` 就是改得了。 */
  renameBlocked: string | null;
  /** 打开改名：认得的称呼是自己写的，入口是标题上那个名字。 */
  onRename: () => void;
  /** 点开这位身上的一件。 */
  onOpenItem: (item: StageActor["sheet"]["items"][number]) => void;
  onClose: () => void;
}) {
  const label = actorLabel(actor, trueName);

  return (
    <ActorSheet
      kind="NPC"
      name={label}
      note="角色"
      signatureSeq={actor.signatureSeq}
      rename={{
        onOpen: onRename,
        blockedReason: renameBlocked,
        // 「已改名」优先于「可改名」：重名时称呼不可用，但确实改过。
        mark: renamed ? "renamed" : actor.unnamed ? "canRename" : null,
      }}
      onClose={onClose}
      side={
        <div className="detail-art" role="img" aria-label="立绘预留">
          <ActorPortrait name={label} />
        </div>
      }
    >
      {fullInfo ? (
        <ActorBody
          sheet={actor.sheet}
          // 完整信息保留状态效果列表：旁人的效果不在主角手牌里，调试面板仍要全画。
          statusEffects={actor.sheet.statusEffects}
          alive={actor.alive}
          form={actor.form}
          appearance={actor.appearance}
          worn={{ onOpen: onOpenItem }}
        />
      ) : (
        <dl className="rows">
          {trueName === null ? null : (
            <div>
              <dt>真名</dt>
              <dd>{displayActorName(trueName, actor.signatureSeq)}</dd>
            </div>
          )}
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
              <dt>生命状态</dt>
              <dd>没有站起来</dd>
            </div>
          )}
        </dl>
      )}
    </ActorSheet>
  );
}
