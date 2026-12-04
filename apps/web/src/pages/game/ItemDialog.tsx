import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";
import { initialOf } from "./initialOf";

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
};

/**
 * 「道具」：一件东西的详情，只读。
 *
 * 换装只有角色详情一个入口——拖手牌进立绘区穿上，点已装备件脱下。这里不给按钮：
 * 同一个动作摆两个入口，就得多维护两份禁用的理由（回合到了没有、角色会不会换装）。
 */
export default function ItemDialog({
  item,
  onClose,
  layer = false,
  modal = false,
}: ItemDialogProps) {
  const tag = wearTagOf(item);

  // 穿在哪不占一行：跟在名字后面当标记，位置在标题上，读一眼就知道这件在不在身上。
  const content = (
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
        <dt>描述</dt>
        <dd>{item.description}</dd>
      </div>
    </dl>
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
          <div className="detail-art" role="img" aria-label="立绘预留">
            <span className="detail-art__initial">{initialOf(item.name)}</span>
            <span className="detail-art__kind">{item.kindLabel}</span>
            <span className="detail-art__name">{item.name}</span>
            <span className="detail-art__note">立绘预留</span>
          </div>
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
 * 大类里（贵重品、材料都不带穿戴），不需要再说一遍。
 */
function wearTagOf(item: Item): string | undefined {
  if (item.wornSlot !== undefined) {
    return `${item.wornSlot.label} · 穿着`;
  }
  return item.wearableSlot?.label;
}
