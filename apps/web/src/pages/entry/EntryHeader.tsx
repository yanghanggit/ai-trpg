import type { ReactNode } from "react";

type Props = {
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
};

/** 入口流程共用页头。 */
export default function EntryHeader({ eyebrow = "AI TRPG", title, subtitle }: Props) {
  return (
    <header className="entry-head entry-head--center">
      <p className="launch__eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {subtitle === undefined ? null : <p className="entry-subtitle">{subtitle}</p>}
    </header>
  );
}
