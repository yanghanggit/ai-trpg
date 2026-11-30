import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * 从当前目录向上找到仓库根（以 `pnpm-workspace.yaml` 为标记）。
 *
 * 运行期目录（var / images）都相对它定位，
 * 避免脚本从 `apps/server` 或仓库根启动时落到不同位置。
 */
export function findRepoRoot(start = process.cwd()): string {
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return resolve(start);
    }
    current = parent;
  }
}

/** 旁路产物根目录名：运行期写出、不属于源码树、随时可清。 */
export const VAR_DIR = "var";

/** 旁路产物根（轨迹、快照、导出、截图）：`<repo>/var`，与进程 cwd 无关。 */
export function varRoot(start = process.cwd()): string {
  return join(findRepoRoot(start), VAR_DIR);
}
