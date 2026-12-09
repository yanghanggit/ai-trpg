/**
 * NPC 卡面：类别与称呼两行。
 *
 * 不带样式：骨架与字号在 `styles/hand.css` 的 `.card*`，画布上的定位与形变在
 * `styles/stage.css` 的 `.stage-canvas .actor-card`。别的读数点开面板才给。
 */
export function NpcCardFace({ name }: { name: string }) {
  return (
    <>
      <span className="card__kind">NPC</span>
      <span className="card__title">{name}</span>
    </>
  );
}
