/**
 * `var/` 旁路产物的落盘与只读阅览：按局快照（`var/snapshots`）与本局回顾（`var/recaps`），
 * 不在数据库；只服务开发期入口（`agent:game` / `agent:api` / 后台）。
 *
 * 读只按清单白名单，不拼路径，避免 `../` 这类输入碰到别的目录。
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import type { Database } from "../db/pool";
import { games, users } from "../db/schema";
import { runRecap } from "../game/agents/recap/turn";
import type { RecapResult } from "../game/agents/recap/types";
import { GameError } from "../game/errors";
import { findGame } from "../game/persistence/games";
import { safeFileName } from "../var-files/prompt-dump";
import { dumpRecap, recapsRoot } from "../var-files/recap-dump";
import { listSnapshots, snapshotsRoot } from "../var-files/snapshot";
import type { LlmServices } from "./services";
import { snapshotGame } from "./snapshot-game";

export async function snapshotOp(
  db: Database,
  gameRef: string,
  options: { root?: string } = {},
): Promise<{
  path: string;
  manifest: Record<string, unknown>;
  game: Record<string, unknown>;
}> {
  const result = await snapshotGame(db, gameRef, {
    ...(options.root === undefined ? {} : { root: options.root }),
    action: "snapshot",
  });
  return {
    path: result.snapshot.path,
    manifest: result.snapshot.manifest,
    game: result.state.game,
  };
}

export async function recapOp(
  db: Database,
  gameRef: string,
  services: LlmServices,
): Promise<RecapResult & { path: string }> {
  const scope = await varFileScope(db, gameRef);
  const result = await runRecap(db, gameRef, services.service);
  const path = await dumpRecap({
    user: scope.username,
    gameName: result.gameName,
    gameSlug: scope.slug,
    gameStatus: result.gameStatus,
    contentVersion: result.contentVersion,
    version: result.version,
    recap: result.recap,
    iterations: result.iterations,
    memoriesRead: result.memoriesRead,
    eventsRead: result.eventsRead,
  });
  return { ...result, path };
}

/** `var/` 文件的局与目录归属；目录口径与写入一致。 */
export async function varFileScope(
  db: Database,
  gameRef: string,
): Promise<{ gameId: string; slug: string; username: string }> {
  const game = await findGame(db, gameRef);
  if (!game) {
    throw new GameError("not_found", `游戏不存在: ${gameRef}`);
  }
  const [row] = await db
    .select({ slug: games.slug, username: users.username })
    .from(games)
    .innerJoin(users, eq(users.id, games.ownerId))
    .where(eq(games.id, game.id))
    .limit(1);
  if (row === undefined) {
    throw new GameError("invalid_state", `游戏缺少局主用户: ${game.id}`);
  }
  return { gameId: game.id, ...row };
}

export type SnapshotEntry = {
  snapshotId: string;
  createdAt: string;
  action: string | null;
  dbVersion: number | null;
  contentVersion: string | null;
  parts: number;
  path: string;
};

/** 这一局的快照清单，新的在前。 */
export async function listSnapshotsOp(
  db: Database,
  gameRef: string,
): Promise<{ dir: string; snapshots: SnapshotEntry[] }> {
  const scope = await varFileScope(db, gameRef);
  const dir = join(snapshotsRoot(), scope.username, scope.slug);
  const rows = await listSnapshots({ user: scope.username, game: scope.slug });

  return {
    dir,
    snapshots: rows
      .map((row) => ({
        snapshotId: row.manifest.snapshotId,
        createdAt: row.manifest.createdAt,
        action: row.manifest.action ?? null,
        dbVersion: row.manifest.dbVersion ?? null,
        contentVersion: row.manifest.contentVersion ?? null,
        parts: row.manifest.parts.length,
        path: row.path,
      }))
      .reverse(),
  };
}

export type SnapshotContent = {
  manifest: Record<string, unknown>;
  /** 读的是哪一份；没指定就是只读清单。 */
  part: string | null;
  content: string | null;
};

/** 读一份快照：给 part 才读原文，否则只回答清单。 */
export async function readSnapshotOp(
  db: Database,
  gameRef: string,
  snapshotId: string,
  part: string | undefined,
): Promise<SnapshotContent> {
  const scope = await varFileScope(db, gameRef);
  const listed = await listSnapshots({ user: scope.username, game: scope.slug });
  const found = listed.find((row) => row.manifest.snapshotId === snapshotId);
  if (found === undefined) {
    throw new GameError("not_found", `快照不存在: ${snapshotId}`);
  }

  const manifest = found.manifest as unknown as Record<string, unknown>;
  if (part === undefined) {
    return { manifest, part: null, content: null };
  }
  // manifest.parts 是写入时校验过的白名单：只读清单里的名字，不拼任意路径。
  if (!found.manifest.parts.includes(part)) {
    throw new GameError("not_found", `快照里没有这一份: ${part}`);
  }
  const content = await readFile(join(found.path, ...part.split("/")), "utf8");
  return { manifest, part, content };
}

export type RecapEntry = {
  name: string;
  /** 文件头里的生成时间；解析不出来时退回文件时间。 */
  createdAt: string;
  title: string;
  version: number | null;
  iterations: number | null;
  path: string;
};

const RECAP_TITLE = /^#\s*(.+)$/m;
const RECAP_TIME = /^- 生成时间:\s*(.+)$/m;
const RECAP_VERSION = /^- 游戏版本:\s*(\d+)$/m;
const RECAP_ITERATIONS = /^- agent 迭代数:\s*(\d+)$/m;

function recapMeta(name: string, path: string, text: string, mtime: Date): RecapEntry {
  const version = RECAP_VERSION.exec(text)?.[1];
  const iterations = RECAP_ITERATIONS.exec(text)?.[1];
  return {
    name,
    createdAt: RECAP_TIME.exec(text)?.[1]?.trim() ?? mtime.toISOString(),
    title: RECAP_TITLE.exec(text)?.[1]?.trim() ?? name,
    version: version === undefined ? null : Number(version),
    iterations: iterations === undefined ? null : Number(iterations),
    path,
  };
}

/** 这一局的回顾文件：按局目录归属。 */
export async function listRecapsOp(
  db: Database,
  gameRef: string,
): Promise<{ dir: string; recaps: RecapEntry[] }> {
  const scope = await varFileScope(db, gameRef);
  const dir = join(recapsRoot(), safeFileName(scope.username), safeFileName(scope.slug));
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const recaps: RecapEntry[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) {
      continue;
    }
    const path = join(dir, entry.name);
    try {
      const text = await readFile(path, "utf8");
      recaps.push(recapMeta(entry.name, path, text, new Date()));
    } catch {
      // 坏文件不阻塞清单
    }
  }

  return {
    dir,
    recaps: recaps.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

/** 读一份回顾原文：名字必须在清单里。 */
export async function readRecapOp(
  db: Database,
  gameRef: string,
  name: string,
): Promise<{ name: string; path: string; content: string }> {
  const { recaps } = await listRecapsOp(db, gameRef);
  const found = recaps.find((recap) => recap.name === name);
  if (found === undefined) {
    throw new GameError("not_found", `本局回顾不存在: ${name}`);
  }
  return { name: found.name, path: found.path, content: await readFile(found.path, "utf8") };
}
