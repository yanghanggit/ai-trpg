import type { ReactNode } from "react";
import { initialOf } from "./initialOf";

/**
 * 立绘预留区：占位大字、名字，和一句「立绘预留」。
 *
 * 只有字，没有壳——`.detail-art` 那一圈由下面的 `ActorPortraitCard` 提供。
 * 角色详情要往壳里再塞拖放区与状态标记，所以它直接用这一半。
 */
export function ActorPortrait({ name }: { name: string }) {
  return (
    <>
      <span className="detail-art__initial">{initialOf(name)}</span>
      <span className="detail-art__name">{name}</span>
      <span className="detail-art__note">立绘预留</span>
    </>
  );
}

/**
 * 立绘预留卡：`.detail-art` 那一圈壳 + 里面那几行字。
 *
 * 壳不能省——只摆几个 span 的话，它们会直接落在 `.detail-side` 的居中流里，
 * 看起来像块飘着的字，而不是一张立绘卡。舞台、锚点、道具都用它。
 */
export function ActorPortraitCard({ name }: { name: string }): ReactNode {
  return (
    <div className="detail-art" role="img" aria-label="立绘预留">
      <ActorPortrait name={name} />
    </div>
  );
}
