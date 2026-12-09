import { useEffect, useRef, useState } from "react";

/**
 * 「记录」上有几条没看过。
 *
 * 只算公共事件流的增量：投影给的是最新序号（`messageCursor`），页面自己记住读到哪，
 * 两者一减就是未读条数。整份事件流不在这里——它随对局线性增长，打开记录时才拉。
 *
 * 第一次落下来把当时的位置当作已读：刚进这一局时，之前发生的事不算「新消息」。
 */
export function useUnreadMessages(cursor: number) {
  const read = useRef<number | null>(null);
  if (read.current === null) {
    read.current = cursor;
  }
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    // 序号只会往前走；万一重开一局回到更小的值，也只是「没有未读」。
    setUnread(Math.max(0, cursor - (read.current ?? cursor)));
  }, [cursor]);

  return {
    unread,
    /** 打开记录就是读过了；读没读到最底下由人自己决定，不拿滚动位置当判据。 */
    markRead: () => {
      read.current = cursor;
      setUnread(0);
    },
  };
}
