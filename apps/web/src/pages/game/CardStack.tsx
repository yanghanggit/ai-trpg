import type { ComponentPropsWithRef, CSSProperties, ReactNode } from "react";

/**
 * 一摞牌：最上面一张仍是普通卡，下面错开两层牌背。
 *
 * `count` 只区分一张与一摞，层数固定两层；牌背画在 `box-shadow` 里，不生成 DOM。
 * 定位与倾角（`--stack-tilt`）由用它的地方接进 transform；悬停等状态改 `--card-shadow`。
 * 多出来的属性（拖拽用的 ref 与监听）原样交给那个 `<button>`。
 */
export default function CardStack({
  count,
  tilt = "0deg",
  className,
  style,
  label,
  onClick,
  children,
  ...rest
}: {
  count: number;
  /** 整摞的倾角，CSS 角度。 */
  tilt?: string;
  className?: string;
  style?: CSSProperties;
  /** 最上面那张的可读名。 */
  label: string;
  onClick: () => void;
  children: ReactNode;
} & Omit<
  ComponentPropsWithRef<"button">,
  "type" | "className" | "style" | "children" | "aria-label" | "onClick"
>) {
  const classes = ["card", "card-stack"];
  if (count > 1) {
    classes.push("card-stack--layered");
  }
  if (className !== undefined) {
    classes.push(className);
  }

  return (
    <button
      type="button"
      className={classes.join(" ")}
      style={{ ...style, "--stack-tilt": tilt } as CSSProperties}
      aria-label={label}
      onClick={onClick}
      {...rest}
    >
      {children}
    </button>
  );
}
