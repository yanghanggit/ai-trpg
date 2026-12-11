import { useDraggable } from "@dnd-kit/core";
import type { GameView } from "../../../features/games/useGameView";
import { useTapOrDrag } from "./useTapOrDrag";

type Item = GameView["viewer"]["items"][number];

/** 已装备件拖起来时挂在 dnd-kit 上的数据：拖动那套只认这个标记。 */
export type WornDragData = { worn: true; item: Item };

/** 一次拖动是不是「身上的一件」；手牌的拖动数据里没有这个标记。 */
export function wornItemOf(data: Record<string, unknown> | undefined): Item | undefined {
  if (data?.worn !== true) {
    return undefined;
  }
  return (data as WornDragData).item;
}

/**
 * 已装备件的卡面：和手牌同一套骨架，只是小一档。
 *
 * 类别与名字照手牌那样写，读数（伤害、格挡）跟名字一起留在卡上——它们是这一身
 * 此刻的读数，不该只在明细里才看得见。
 */
export function WornCardFace({ item, action }: { item: Item; action?: string }) {
  return (
    <>
      <span className="card__kind">{item.kindLabel}</span>
      <span className="card__title">{item.name}</span>
      {item.reads.length === 0 ? null : (
        <span className="card__reads">
          {item.reads.map((read) => `${read.label} ${read.value}`).join(" · ")}
        </span>
      )}
      {/* 拖动是脱下的主路：悬停/聚焦时在卡底说一句，平时不占注意力。 */}
      {action === undefined ? null : (
        <span className="card__action" aria-hidden="true">
          {action}
        </span>
      )}
    </>
  );
}

/**
 * 别人身上的一件：能点开明细，不能拖、不能换。
 *
 * 卡面与 `WornCard` 同一套，只是不注册拖拽——拖动只属于自己的那一栏。
 */
export function WornCardReadonly({ item, onOpen }: { item: Item; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="card card--worn"
      data-worn-card={item.name}
      aria-label={`${item.kindLabel} ${item.name}：点开明细`}
      onClick={onOpen}
    >
      <WornCardFace item={item} />
    </button>
  );
}

/**
 * 角色详情里的一张已装备件。
 *
 * 点开是这件东西的明细；拖回手牌行松手就是卸下——两个动作都不在这里落账：
 * 明细由页面叠上来，卸下交给 `StagePage` 那次提交（服务端说成了才算脱了）。
 *
 * 卡自己注册成拖拽源，所以它得在 `StagePage` 的 `DndContext` 子树里；
 * 换装被挡住时整张卡不拖，只在 `title` 上留一句理由。
 */
export default function WornCard({
  item,
  blockedReason,
  onOpen,
}: {
  item: Item;
  /** 拖不动、也放不回手牌的理由；`null` 就是能动。 */
  blockedReason: string | null;
  /** 点开这一件的明细。 */
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `worn:${item.name}`,
    data: { worn: true, item } satisfies WornDragData,
    disabled: blockedReason !== null,
  });
  const tap = useTapOrDrag();

  const classes = ["card", "card--worn", isDragging ? "card--worn-dragging" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={classes}
      aria-label={
        blockedReason === null
          ? `${item.kindLabel} ${item.name}：点开明细，拖回手牌脱下`
          : `${item.kindLabel} ${item.name}：点开明细`
      }
      data-worn-card={item.name}
      title={blockedReason ?? `把 ${item.name} 拖回手牌脱下`}
      {...attributes}
      {...listeners}
      onPointerDown={(event) => tap.press(event, listeners)}
      onPointerMove={tap.move}
      onClick={() => {
        if (tap.tapped()) {
          onOpen();
        }
      }}
    >
      <WornCardFace item={item} action={blockedReason === null ? "拖回手牌" : undefined} />
    </button>
  );
}
