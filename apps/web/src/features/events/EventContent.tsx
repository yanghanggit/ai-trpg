import { Fragment } from "react";
import type { ContentSegment } from "./contentSegments";

/** 事件正文；结构化名字用 `.content-name` 标记。 */
export default function EventContent({ segments }: { segments: readonly ContentSegment[] }) {
  return (
    <>
      {segments.map((segment) =>
        segment.kind === "name" ? (
          <span key={segment.key} className="content-name">
            {segment.text}
          </span>
        ) : (
          <Fragment key={segment.key}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}
