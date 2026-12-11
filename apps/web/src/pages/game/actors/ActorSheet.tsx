import type { ReactNode } from "react";

/**
 * 角色面板的外壳：标题（类别 / 名字 / 小字）+ 左明细右立绘。
 *
 * 玩家与 NPC 共用这一层皮，差别只在里面放什么：玩家那份是属性与换装，
 * NPC 那份只有投影里看得见的东西。同层大面板，不是原生 dialog——
 * 它压在画布之上，手牌仍然点得动。
 */
export default function ActorSheet({
  kind,
  name,
  note,
  rename,
  onClose,
  children,
  side,
}: {
  /** 卡面上的类别：玩家那份写「主角」，NPC 那份写「NPC」。 */
  kind: string;
  name: string;
  /** 标题右边那一句小字；也是这一层的无障碍名字。 */
  note: string;
  /**
   * 名字自己就是入口：给了这一项，标题点得开（NPC 的称呼是自己起的）。
   *
   * 主角的名字由内容定，不给这一项，标题就只是标题。
   */
  rename?: {
    onOpen: () => void;
    blockedReason: string | null;
    /** 称呼还是编号本身：我还没给他起过名字，名字后面就写一句「可改名」。 */
    unnamed?: boolean;
  };
  onClose: () => void;
  children: ReactNode;
  side: ReactNode;
}) {
  return (
    <section className="actor-detail" role="dialog" aria-label={note}>
      <header className="actor-detail__head">
        <span className="actor-detail__kind">{kind}</span>
        <h2 className="actor-detail__name">
          {rename === undefined ? (
            name
          ) : (
            <button
              type="button"
              className="actor-detail__rename"
              aria-label={`改名：${name}`}
              title={rename.blockedReason ?? undefined}
              disabled={rename.blockedReason !== null}
              onClick={rename.onOpen}
            >
              <span className="actor-detail__rename-name">{name}</span>
              {rename.unnamed === true ? (
                <span className="actor-detail__rename-mark">可改名</span>
              ) : null}
            </button>
          )}
        </h2>
        <span className="actor-detail__label">{note}</span>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">{children}</div>
        <div className="detail-side">{side}</div>
      </div>
    </section>
  );
}
