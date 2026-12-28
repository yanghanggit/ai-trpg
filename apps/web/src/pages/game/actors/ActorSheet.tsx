import type { ReactNode } from "react";

/**
 * 角色面板的外壳：标题（类别 / 名字 / 小字）+ 左明细右立绘。
 *
 * 自己与 NPC 共用这一层皮，差别只在里面放什么：自己那份是属性与换装，
 * NPC 那份只有投影里看得见的东西。同层大面板，不是原生 dialog——
 * 它压在画布之上，手牌仍然点得动。
 */
export default function ActorSheet({
  kind,
  name,
  note,
  signatureSeq = null,
  rename,
  onClose,
  children,
  side,
}: {
  /** 卡面上的类别：自己那份写「主角」，NPC 那份写「NPC」。 */
  kind: string;
  name: string;
  /** 标题右边那一句小字；也是这一层的无障碍名字。 */
  note: string;
  /**
   * 名字里没带序号时补在小字后面（`角色#3`），名字已带 `#3` 就不重复。
   * 不进无障碍名字：`aria-label` 仍是 `note`。
   */
  signatureSeq?: number | null;
  /**
   * 名字自己就是入口：给了这一项，标题点得开（NPC 的称呼是自己起的）。
   *
   * 主角的名字由内容定，不给这一项，标题就只是标题。
   */
  rename?: {
    onOpen: () => void;
    blockedReason: string | null;
    /**
     * 名字后面那颗小牌：还没给他起过名字写「可改名」，自己改过的写「已改名」；
     * `null` 不挂，称呼来自内容预设。
     */
    mark: "canRename" | "renamed" | null;
  };
  onClose: () => void;
  children: ReactNode;
  side: ReactNode;
}) {
  return (
    <section className="actor-detail" role="dialog" aria-label={note}>
      <header className="actor-detail__head">
        <span className="actor-detail__kind">{kind}</span>
        <h2 className="actor-detail__name">
          {rename === undefined ? (
            name
          ) : (
            <button
              type="button"
              className="actor-detail__rename"
              aria-label={`改名：${name}`}
              title={rename.blockedReason ?? undefined}
              disabled={rename.blockedReason !== null}
              onClick={rename.onOpen}
            >
              <span className="actor-detail__rename-name">{name}</span>
              {rename.mark === null ? null : (
                <span
                  className={
                    rename.mark === "renamed"
                      ? "actor-detail__rename-mark actor-detail__rename-mark--renamed"
                      : "actor-detail__rename-mark"
                  }
                >
                  {rename.mark === "renamed" ? "已改名" : "可改名"}
                </span>
              )}
            </button>
          )}
        </h2>
        <span className="actor-detail__label">
          {note}
          {signatureSeq === null || name.endsWith(`#${signatureSeq}`) ? null : `#${signatureSeq}`}
        </span>
        <button type="button" className="sheet__close" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="detail-body">
        <div className="detail-info">{children}</div>
        <div className="detail-side">{side}</div>
      </div>
    </section>
  );
}
