import { useState } from "react";
import type { GameView } from "../../features/games/useGameView";
import Dialog from "./Dialog";

type StageActor = GameView["stage"]["actors"][number];

/**
 * 改名：把这个人记成什么——认知只写给自己，对方的编号不变。
 *
 * 记下只是攒进这一回合的计划，不提交；交出去在右下那颗「推动」上。
 */
export default function RenameDialog({
  actor,
  onSubmit,
  onClose,
}: {
  actor: StageActor;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(actor.name === actor.token ? "" : actor.name);
  const trimmed = name.trim();

  return (
    <Dialog title="改名" onClose={onClose}>
      <form
        className="rename"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed.length === 0) {
            return;
          }
          onSubmit(trimmed);
        }}
      >
        <dl className="rows">
          <div>
            <dt>引用</dt>
            <dd>
              <code>{actor.token}</code>
            </dd>
          </div>
          <div>
            <dt>形态</dt>
            <dd>{actor.form}</dd>
          </div>
        </dl>

        <label className="field">
          <span>你叫他什么</span>
          <input
            autoFocus
            value={name}
            maxLength={24}
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <div className="rename__actions">
          <button type="submit" className="button" disabled={trimmed.length === 0}>
            记下
          </button>
        </div>
      </form>
    </Dialog>
  );
}
