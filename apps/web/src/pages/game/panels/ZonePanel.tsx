import type { GameView } from "../../../features/games/useGameView";

type Zone = GameView["stage"]["zones"][number];

/**
 * 「区域」浮窗：这处区域此刻是什么样。
 *
 * 与角色、道具详情同一块面板、同一套尺寸。区域没有独立外观，只展示可选的现状与布景；
 * 可拾取道具由画布上区域卡旁的屉展示。
 */
export default function ZonePanel({ zone, onClose }: { zone: Zone; onClose: () => void }) {
  return (
    <section className="actor-detail" role="dialog" aria-label={zone.name}>
      <header className="actor-detail__head">
        <span className="actor-detail__kind">区域</span>
        <h2 className="actor-detail__name">{zone.name}</h2>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">
          {zone.situation === undefined ? null : (
            <p className="prose">
              <strong>现状</strong>：<span>{zone.situation}</span>
            </p>
          )}
          {zone.scenery === undefined ? null : (
            <p className="prose">
              <strong>布景</strong>：<span>{zone.scenery.name}</span>——{zone.scenery.look}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
