import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { GameView } from "../../../features/games/useGameView";
import {
  type PickupContainer,
  PickupItemSlot,
  type PickupPlan,
  type StageItem,
} from "./StageItemSlot";

type Zone = GameView["stage"]["zones"][number];

/**
 * 屋里的区域：子区域板 + 板上方的名字便签。
 * 板宽随道具卡位数长，右下内距恒含盖牌预留，盖牌出现不改面积；空板按一个空卡位。
 * 板面是手柄：单击开区域详情，按住拖动整组；板上的道具牌覆在板面上，各自可点。
 */
export default function ZoneBoard({
  zone,
  style,
  dragging,
  pickup,
  onPointerDown,
  onOpenZone,
  onOpenItem,
}: {
  zone: Zone;
  style: CSSProperties;
  /** 正在拖这一组。 */
  dragging: boolean;
  pickup: PickupPlan;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenZone: (zone: Zone) => void;
  onOpenItem: (container: PickupContainer, item: StageItem) => void;
}) {
  const items = zone.items.filter((item) => item.kind !== "scenery");
  const scenery = zone.items.filter((item) => item.kind === "scenery");
  const container: PickupContainer = { kind: "zone", key: zone.key, name: zone.name };

  const classes = ["zone-group", dragging ? "zone-group--dragging" : ""].filter(Boolean).join(" ");
  const boardClasses = ["zone-board", items.length === 0 ? "zone-board--empty" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes} style={style}>
      <span className="stage-title">{zone.name}</span>

      <div className={boardClasses}>
        <button
          type="button"
          className="zone-board__surface"
          aria-label={
            items.length > 0
              ? `区域 ${zone.name} · 上面 ${items.length} 件`
              : scenery.length === 0
                ? `区域 ${zone.name} · 空着`
                : `区域 ${zone.name} · 布景 ${scenery.map((item) => item.name).join("、")}`
          }
          onPointerDown={onPointerDown}
          onClick={() => onOpenZone(zone)}
        />

        {items.length === 0 ? (
          <div className="zone-board__slot zone-board__slot--empty" aria-hidden="true">
            <span className="zone-board__empty">{scenery.length === 0 ? "空着" : "布景"}</span>
          </div>
        ) : (
          <div className="zone-board__slots">
            {items.map((item) => (
              <PickupItemSlot
                key={item.itemSeq}
                container={container}
                item={item}
                pickup={pickup}
                onOpenItem={onOpenItem}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
