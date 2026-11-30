import { useState } from "react";
import Dialog from "../../components/Dialog";
import Hint from "../../components/Hint";
import type { GamePageActions } from "./types";

type Props = {
  open: boolean;
  slug: string;
  onClose: () => void;
  actions: GamePageActions;
};

/**
 * 运维强制关闭本局：生命周期操作，不是剧情收尾。
 *
 * 关闭对玩家完全静默：服务端只改 games 行与版本，不写事件、不写记忆。
 * 与「删除」不是一回事：数据全留着，只是不再接受回合；删除是局列表里的库存操作。
 * 必须填原因，并输入 slug 二次确认——这是运维动作，不该被顺手点掉。
 */
export default function CloseGameDialog({ open, slug, onClose, actions }: Props) {
  const [reason, setReason] = useState("");
  const [confirmSlug, setConfirmSlug] = useState("");

  const canClose = reason.trim().length > 0 && confirmSlug.trim() === slug;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        <>
          运维强制关闭本局
          <Hint text="这是运维动作，不是剧情结局：关闭后服务端会拒掉之后所有回合，玩家端不会看到关闭原因，也不会新增任何事件或记忆。数据一条不删；想接着跑只能另建一局。必须填写原因并输入 slug 确认。" />
        </>
      }
    >
      <form
        className="inline-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canClose) {
            return;
          }
          void actions.closeGame({ reason: reason.trim() });
          setReason("");
          setConfirmSlug("");
          onClose();
        }}
      >
        <label className="field">
          <span>关闭原因（运维记录，玩家不可见）</span>
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>输入 slug 确认：{slug}</span>
          <input
            value={confirmSlug}
            onChange={(event) => setConfirmSlug(event.target.value)}
            autoComplete="off"
          />
        </label>
        <button className="button button--danger" type="submit" disabled={!canClose}>
          运维关闭
        </button>
      </form>
    </Dialog>
  );
}
