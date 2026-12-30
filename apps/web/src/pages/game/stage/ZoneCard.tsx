import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { GameView } from "../../../features/games/useGameView";
import { type PickupContainer, type PickupPlan, PickupTray, type StageItem } from "./PickupTray";

type Zone = GameView["stage"]["zones"][number];

/**
 * 屋里的区域：一张区域卡；有道具时卡右缘挂一只把儿，点开卡右侧的屉。
 *
 * 点卡开区域详情；每张道具卡各自开那件的详情。空区域只有卡。
 * 屉默认摊开，点把儿才收回；摆位由 `layoutStage` 按屉的宽度预留。
 * 草稿里写着这一处时必定展开——那件盖牌得看得见。
 */
export default function ZoneCard({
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
  /** 正在拖这张卡：屉跟着走，卡面留一个拿起来的投影。 */
  dragging: boolean;
  pickup: PickupPlan;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenZone: (zone: Zone) => void;
  onOpenItem: (container: PickupContainer, item: StageItem) => void;
}) {
  const items = zone.items.filter((item) => item.kind !== "scenery");
  const scenery = zone.items.filter((item) => item.kind === "scenery");
  const container: PickupContainer = { kind: "zone", key: zone.key, name: zone.name };

  return (
    <div className="zone-group" style={style}>
      <button
        type="button"
        className={dragging ? "card zone-card zone-card--dragging" : "card zone-card"}
        aria-label={
          items.length > 0
            ? `区域 ${zone.name} · 上面 ${items.length} 件`
            : scenery.length === 0
              ? `区域 ${zone.name} · 空着`
              : `区域 ${zone.name} · 布景 ${scenery.map((item) => item.name).join("、")}`
        }
        onPointerDown={onPointerDown}
        onClick={() => onOpenZone(zone)}
      >
        <span className="card__kind">区域</span>
        <span className="card__title">{zone.name}</span>
        {items.length === 0 ? (
          <span className="zone-card__empty">{scenery.length === 0 ? "空着" : "布景"}</span>
        ) : null}
      </button>

      <PickupTray
        container={container}
        items={zone.items}
        pickup={pickup}
        onOpenItem={onOpenItem}
      />
    </div>
  );
}
