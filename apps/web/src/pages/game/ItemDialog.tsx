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
};

/**
 * 「道具」：一件东西的只读详情。
 *
 * 穿不在这里做：手牌拖进角色详情的立绘区就是穿上，角色详情里点已装备件就是卸下。
 * 详情只回答「这是什么、归哪个槽、现在在不在身上」，不摆第二颗操作按钮。
 */
export default function ItemDialog({ item, onClose, layer = false }: ItemDialogProps) {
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
          <dt>描述</dt>
          <dd>{item.description}</dd>
        </div>
      </dl>
    </>
  );

  if (layer) {
    return (
      <section className="item-detail" role="dialog" aria-label={item.name}>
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
