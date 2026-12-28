import type { GameView } from "../../../features/games/useGameView";
import { ActorPortraitCard } from "../actors/Portrait";
import Dialog from "./Dialog";

type Item = GameView["viewer"]["items"][number];

type ItemDialogProps = {
  item: Item;
  onClose: () => void;
  /**
   * 同层详情：手牌点开的道具用这一档——它不是原生 `<dialog>`，没有遮罩，
   * 底部手牌仍然悬停、点击、拖动；ESC 由页面接。牌库里点开的仍然是模态浮窗。
   */
  layer?: boolean;
  /** 牌库上层：放进原生 dialog 的宽详情面板，遮住手牌。 */
  modal?: boolean;
  /**
   * 穿在身上的那件：明细里多一颗「卸下」。
   *
   * 脱下以「把卡拖回手牌」为主路，这一颗只给键盘与触摸：同一个动作、同一句禁用理由。
   * 没穿的东西不给——`null` 在这里不是「能按」，而是「不摆」。
   */
  unequip?: { blockedReason: string | null; onPick: () => void };
};

/**
 * 「道具」：一件东西的详情。
 *
 * 换装只有角色详情那一条路——拖手牌进立绘区穿上，把身上的卡拖回手牌脱下。这里不摆
 * 「穿上」：同一个动作摆两个入口，就得多维护两份禁用的理由。身上那件例外，多一颗
 * 「卸下」：拖动是鼠标与触屏的路，键盘只剩这一颗。
 */
export default function ItemDialog({
  item,
  onClose,
  layer = false,
  modal = false,
  unequip,
}: ItemDialogProps) {
  const tag = wearTagOf(item);

  // 穿在哪不占一行：跟在名字后面当标记，位置在标题上，读一眼就知道这件在不在身上。
  const content = (
    <>
      <dl className="rows">
        <div>
          <dt>大类</dt>
          <dd>{item.kindLabel}</dd>
        </div>
        {/* 读数只在这件东西真的带着数时出现：武器是伤害，护甲是格挡，饰品多半什么都没有。 */}
        {item.reads.length === 0 ? null : (
          <div>
            <dt>读数</dt>
            <dd>{item.reads.map((read) => `${read.label} ${read.value}`).join(" · ")}</dd>
          </div>
        )}
        <div>
          <dt>外观</dt>
          <dd>{item.look}</dd>
        </div>
        {item.description === undefined ? null : (
          <div>
            <dt>描述</dt>
            <dd>{item.description}</dd>
          </div>
        )}
      </dl>
      {unequip === undefined ? null : (
        <div className="detail-actions">
          <button
            type="button"
            className="button button--ghost"
            disabled={unequip.blockedReason !== null}
            title={unequip.blockedReason ?? undefined}
            onClick={unequip.onPick}
          >
            卸下
          </button>
        </div>
      )}
    </>
  );

  /** 和角色详情同一套宽面板：左边读数、右边立绘预留。 */
  const panel = (
    <section
      className={modal ? "item-detail item-detail--modal" : "item-detail"}
      role={modal ? undefined : "dialog"}
      aria-label={modal ? undefined : item.name}
    >
      <header className="sheet__header">
        <h2>{item.name}</h2>
        {tag === undefined ? null : <span className="sheet__aside">{tag}</span>}
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>
      <div className="detail-body">
        <div className="detail-info">{content}</div>
        <div className="detail-side">
          <ActorPortraitCard name={item.name} />
        </div>
      </div>
    </section>
  );

  if (modal) {
    return (
      <Dialog bare title={item.name} variant="detail" onClose={onClose}>
        {panel}
      </Dialog>
    );
  }

  if (layer) {
    return panel;
  }

  return (
    <Dialog title={item.name} aside={tag} onClose={onClose}>
      {content}
    </Dialog>
  );
}

/**
 * 名字后面的那枚标记：这件东西归哪个槽、现在在不在身上。
 *
 * 穿着是「槽位 · 穿着」，没穿只说槽位，穿不上的干脆没有——它的不可穿戴已经写在
 * 大类里（特殊道具、材料都不带穿戴），不需要再说一遍。
 */
function wearTagOf(item: Item): string | undefined {
  if (item.wornSlot !== undefined) {
    return `${item.wornSlot.label} · 穿着`;
  }
  return item.wearableSlot?.label;
}
