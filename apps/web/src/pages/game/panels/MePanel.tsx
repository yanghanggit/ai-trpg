import type { GameView } from "../../../features/games/useGameView";

/**
 * 「本人」：局的信息、角色明细与装备。
 *
 * 属性读数先不显示（后续另有计划）；伤害、格挡是动手那一刻的顺时输出，也不上面板。
 * 装备按槽位一行一行列：穿什么、脱什么都在道具浮窗里做，这里只回答「现在戴着什么」，
 * 空槽写一个破折号——三行固定，扫一眼就知道哪格是空的。
 */
export default function MePanel({ view }: { view: GameView }) {
  const { game, viewer, stage } = view;
  const self = stage.actors.find((actor) => actor.self);

  return (
    <dl className="rows">
      <div>
        <dt>局</dt>
        <dd>{game.name}</dd>
      </div>
      <div>
        <dt>slug</dt>
        <dd>
          <code>{game.slug}</code>
        </dd>
      </div>
      <div>
        <dt>状态</dt>
        <dd>{game.status}</dd>
      </div>
      <div>
        <dt>版本</dt>
        <dd>
          v{game.version} · {game.contentVersion}
        </dd>
      </div>
      <div>
        <dt>名字</dt>
        <dd>{viewer.name}</dd>
      </div>
      <div>
        <dt>引用</dt>
        <dd>{self?.token ?? "—"}</dd>
      </div>
      <div>
        <dt>隐匿</dt>
        <dd>{viewer.concealed ? "对旁人不可见" : "未隐匿"}</dd>
      </div>
      <div>
        <dt>外观</dt>
        <dd>{viewer.appearance}</dd>
      </div>
      {wornRows(viewer).map((row) => (
        <div key={row.slot}>
          <dt>{row.label}</dt>
          <dd>{row.item ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 一个槽一行：顺序与槽位名都听引擎的（`equipmentSlots`），空槽给 null。 */
function wornRows(
  viewer: GameView["viewer"],
): { slot: string; label: string; item: string | null }[] {
  const worn = new Map(
    viewer.items.flatMap((item) =>
      item.wornSlot === undefined ? [] : [[item.wornSlot.key, item.name] as const],
    ),
  );
  return viewer.equipmentSlots.map((slot) => ({
    slot: slot.key,
    label: slot.label,
    item: worn.get(slot.key) ?? null,
  }));
}
