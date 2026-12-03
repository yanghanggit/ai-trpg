import { useState } from "react";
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
  /** 已装备件可以直接在这里卸下；穿上仍然只走手牌拖拽。 */
  onUnequip?: (item: Item) => void | Promise<void>;
  /** 换装作业在跑；按钮跟着禁掉。 */
  pending?: boolean;
  /** 换装失败的那一句；留在原地显示。 */
  error?: string | null;
};

/**
 * 「道具」：一件东西的详情。
 *
 * 手牌上的同层详情只读；牌库上层用 `modal`，和角色详情同一套宽面板。
 * 穿上仍从手牌拖进立绘区；只有已装备件在详情里留一颗「卸下」。
 */
export default function ItemDialog({
  item,
  onClose,
  layer = false,
  modal = false,
  onUnequip,
  pending = false,
  error = null,
}: ItemDialogProps) {
  const [busy, setBusy] = useState(false);
  const worn = item.wornSlot !== undefined;
  // 只有「已经穿着」的东西需要在这里卸下；穿上仍从手牌拖进立绘区，
  // 牌库盖住手牌时也不在详情里再放第二颗穿上按钮。
  const action = worn ? onUnequip : undefined;
  const actionLabel = "卸下";
  const actionHint = pending || busy ? "正在换装…" : undefined;
  const actionDisabled = pending || busy;
  const tag = wearTagOf(item);

  async function runAction() {
    if (action === undefined || actionDisabled) {
      return;
    }
    setBusy(true);
    try {
      await action(item);
      // 卸下之后它回第一行的手牌，收掉这一层让牌库把结果露出来。
      onClose();
    } catch {
      // 失败由外层的 `error` 说；这一层不关。
    } finally {
      setBusy(false);
    }
  }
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

  const errorLine =
    error === null ? null : (
      <p className="form-error item__error" role="alert">
        {error}
      </p>
    );
  const actionFooter =
    action === undefined ? null : (
      <div className="item__actions">
        <button
          type="button"
          className="button"
          disabled={actionDisabled}
          title={actionHint}
          onClick={() => {
            void runAction();
          }}
        >
          {actionLabel}
        </button>
      </div>
    );

  /** 和角色详情同一套宽面板：左边读数、右边立绘预留。 */
  function panel(withActions: boolean) {
    return (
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
          <div className="detail-info">
            {content}
            {withActions ? errorLine : null}
            {withActions ? actionFooter : null}
          </div>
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

  if (modal) {
    return (
      <Dialog bare title={item.name} variant="detail" onClose={onClose}>
        {panel(true)}
      </Dialog>
    );
  }

  if (layer) {
    return panel(false);
  }

  return (
    <Dialog title={item.name} aside={tag} onClose={onClose}>
      {content}
      {errorLine}
      {actionFooter}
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
