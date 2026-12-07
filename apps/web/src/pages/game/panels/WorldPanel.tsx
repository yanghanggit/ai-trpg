import type { GameView } from "../../../features/games/useGameView";

/** 「基本世界信息」：这一局的宏观读数，没有观察者相对的称呼。 */
export default function WorldPanel({ game }: { game: GameView["game"] }) {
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
    </dl>
  );
}
