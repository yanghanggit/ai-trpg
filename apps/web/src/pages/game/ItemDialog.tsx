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

  return (
    <Dialog title={item.name} onClose={onClose}>
      <dl className="rows">
        <div>
          <dt>大类</dt>
          <dd>{item.kindLabel}</dd>
        </div>
        <div>
          <dt>描述</dt>
          <dd>{item.description}</dd>
        </div>
        <div>
          <dt>穿戴</dt>
          <dd>{wearStateOf(item)}</dd>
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
            disabled={pending}
            onClick={() => action.run(item)}
          >
            {pending ? "提交中…" : action.label}
          </button>
        </div>
      )}
    </Dialog>
  );
}

/** 一行状态：穿着的说穿在哪，能穿的说能穿到哪，都不行的直说穿不上。 */
function wearStateOf(item: Item): string {
  if (item.wornSlot !== undefined) {
    return `穿在${item.wornSlot.label}上`;
  }
  return item.wearableSlot === undefined ? "不能穿戴" : `可以穿到${item.wearableSlot.label}`;
}
