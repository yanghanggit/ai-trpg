import type { ReactNode } from "react";
import { initialOf } from "./initialOf";

/**
 * 人物浮窗的外壳：标题（类别 / 名字 / 小字）+ 左明细右立绘。
 *
 * 自己与旁人共用这一层皮，差别只在里面放什么：自己的那份是属性与换装，
 * 旁人的那份只有投影里看得见的东西。同层大面板，不是原生 dialog——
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
  /** 卡面上的类别：自己写「主角」，旁人写「NPC」。 */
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

/**
 * 立绘预留卡：`.detail-art` 那一圈壳 + 卡面读法。
 *
 * 壳不能省——只摆几个 span 的话，它们会直接落在 `.detail-side` 的居中流里，
 * 看起来像块飘着的字，而不是一张立绘卡。舞台、陈设、一摞都用它。
 */
export function ActorPortraitCard({ kind, name }: { kind: string; name: string }): ReactNode {
  return (
    <div className="detail-art" role="img" aria-label="立绘预留">
      <ActorPortrait kind={kind} name={name} />
    </div>
  );
}

/** 立绘预留区：和卡面同一套读法（类别 / 名字 / 一句说明）。 */
export function ActorPortrait({
  kind,
  name,
  note = "立绘预留",
}: {
  kind: string;
  name: string;
  note?: string;
}) {
  return (
    <>
      <span className="detail-art__initial">{initialOf(name)}</span>
      <span className="detail-art__kind">{kind}</span>
      <span className="detail-art__name">{name}</span>
      <span className="detail-art__note">{note}</span>
    </>
  );
}
