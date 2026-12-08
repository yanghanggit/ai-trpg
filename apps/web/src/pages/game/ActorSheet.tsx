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
  onClose,
  children,
  side,
}: {
  /** 卡面上的类别：玩家那份写「主角」，NPC 那份写「NPC」。 */
  kind: string;
  name: string;
  /** 标题右边那一句小字；也是这一层的无障碍名字。 */
  note: string;
  onClose: () => void;
  children: ReactNode;
  side: ReactNode;
}) {
  return (
    <section className="actor-detail" role="dialog" aria-label={note}>
      <header className="actor-detail__head">
        <span className="actor-detail__kind">{kind}</span>
        <h2 className="actor-detail__name">{name}</h2>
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
