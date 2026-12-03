import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";

type Item = GameView["viewer"]["items"][number];

type ItemDialogProps = {
  item: Item;
  onClose: () => void;
  /** 穿脱各一条路：页面不知道背后是作业还是本地翻转。 */
  onEquip?: (item: Item) => void;
  onUnequip?: (item: Item) => void;
  /** 提交中的那些事实由外层给：页面不判断成功了没有。 */
  pending?: boolean;
  error?: string | null;
  /**
   * 现在不是这个人的回合。
   *
   * 穿脱是一次行动，行动只在自己的回合里发生；别人的回合里按钮冻结成灰的——
   * 不额外解释、也不藏起来：位置和字都还在，只是这一下现在按不动。
   */
  locked?: boolean;
  /**
   * 同层详情：手牌点开的道具用这一档——它不是原生 `<dialog>`，没有遮罩，
   * 底部手牌仍然悬停、点击、拖动；ESC 由页面接。牌库里点开的仍然是模态浮窗。
   */
  layer?: boolean;
};

/**
 * 「道具」：一件东西的详情，加上此刻能对它做的事。
 *
 * 操作只有一条：穿着就卸下，没穿就装备。槽位不用选——道具该去哪个槽是引擎的规则，
 * 投影里已经写在 `wearableSlot` 上；两个槽位读数都没有，就是这件穿不上，也就没有按钮。
 */
export default function ItemDialog({
  item,
  onClose,
  onEquip,
  onUnequip,
  pending = false,
  error = null,
  locked = false,
  layer = false,
}: ItemDialogProps) {
  const worn = item.wornSlot;
  const wearable = item.wearableSlot;
  const action =
    worn === undefined
      ? wearable === undefined || onEquip === undefined
        ? null
        : { label: "装备", run: onEquip }
      : onUnequip === undefined
        ? null
        : { label: "卸下", run: onUnequip };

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
      {error === null ? null : (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {action === null ? null : (
        <div className="item__actions">
          <button
            type="button"
            className="action"
            disabled={pending || locked}
            onClick={() => action.run(item)}
          >
            {pending ? "提交中…" : action.label}
          </button>
        </div>
      )}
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
        <div className="sheet__body">{content}</div>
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
