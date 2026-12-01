/**
 * mock 现在指向哪个剧本。
 *
 * 这是 mock 里唯一的一处「当前是哪一局」：目录与局内都读它，入口页的「内容包」下拉
 * 就是运行时改它。改完不用重启动，换一下页面就好。
 *
 * 存在 sessionStorage 里：同一个标签页刷新仍是这一局，关掉标签页就回到 `DEFAULT_PACK`。
 */
const STORAGE_KEY = "ai-trpg:mock:pack";

/** 默认指向：页面上「直接进入局内」时演的就是它。 */
export const DEFAULT_PACK = "dark-fantasy:broken-bridge-inn";

/** 当前指向的剧本名（内容包名）。读不到存储时退回默认值。 */
export function currentPack(): string {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) ?? DEFAULT_PACK;
  } catch {
    // 隐私模式等拿不到存储的场景：mock 仍然能跑，只是记不住选择。
    return DEFAULT_PACK;
  }
}

/** 改指向；只有 mock 的入口会调它。 */
export function setCurrentPack(pack: string): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, pack);
  } catch {
    // 同上：记不住就算了，这一次点击仍然生效。
  }
}
