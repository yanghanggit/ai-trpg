/**
 * 名字完整性检查（开发期工具）。
 *
 * 用法：
 *   pnpm --filter @ai-trpg/server check:names
 *   pnpm --filter @ai-trpg/server check:names --seed dark-fantasy:bell-monastery
 *   pnpm --filter @ai-trpg/server check:names --game <gameId|slug>
 *
 * 退出码：0 干净；1 有冲突；2 参数、内容或数据库错误。
 */

import { parseArgs } from "node:util";
import { CONTENT_PACKS } from "../seeds";
import { openDatabase } from "../src/db/connect";
import { auditEntityIdentities } from "../src/game/entity-identity/collisions";
import { collectWorldIdentityEntries } from "../src/game/entity-identity/content";
import { collectGameIdentityEntries } from "../src/game/entity-identity/game";
import type {
  IdentityAudit,
  IdentityCollision,
  IdentityDuplicate,
  IdentityEntry,
} from "../src/game/entity-identity/types";
import { findGame } from "../src/game/persistence/games";

const options = {
  seed: { type: "string", multiple: true, short: "s" },
  game: { type: "string", short: "g" },
  help: { type: "boolean", short: "h" },
} as const;

function printHelp(): void {
  console.log(`用法：check-names [选项]

  --seed, -s <name>  只检查一个内置内容包，可重复；省略时检查全部
  --game, -g <ref>   检查一局已创建的游戏（gameId 或 slug）
  -h, --help         显示本帮助

退出码：0 干净；1 有冲突；2 参数、内容或数据库错误。`);
}

function safeAudit(entries: readonly IdentityEntry[]): IdentityAudit {
  return auditEntityIdentities(entries);
}

function summarize(audit: IdentityAudit) {
  return {
    entries: audit.entries.length,
    collisions: audit.collisions.length,
    allowedDuplicates: audit.allowed.length,
  };
}

function serializeCollision(collision: IdentityCollision) {
  return {
    name: collision.name,
    normalizedName: collision.normalizedName,
    reason: collision.reason,
    entries: collision.entries.map((entry) => ({
      kind: entry.kind,
      key: entry.key,
      name: entry.name,
      path: entry.path,
    })),
  };
}

function serializeDuplicate(duplicate: IdentityDuplicate) {
  return {
    name: duplicate.name,
    normalizedName: duplicate.normalizedName,
    reason: duplicate.reason,
    entries: duplicate.entries.map((entry) => ({
      kind: entry.kind,
      key: entry.key,
      name: entry.name,
      path: entry.path,
    })),
  };
}

function contentReport(name: string) {
  const pack = CONTENT_PACKS[name as keyof typeof CONTENT_PACKS];
  if (!pack) {
    throw new Error(`未知内容包: ${name}；可用: ${Object.keys(CONTENT_PACKS).join(", ")}`);
  }
  const audit = safeAudit(collectWorldIdentityEntries(pack.world));
  return {
    name,
    ok: audit.collisions.length === 0,
    summary: summarize(audit),
    collisions: audit.collisions.map(serializeCollision),
    allowedDuplicates: audit.allowed.map(serializeDuplicate),
  };
}

async function gameReport(ref: string) {
  const { db, pool } = openDatabase();
  try {
    const game = await findGame(db, ref);
    if (!game) {
      throw new Error(`游戏不存在: ${ref}`);
    }
    const audit = safeAudit(await collectGameIdentityEntries(db, game.id));
    return {
      game: { id: game.id, slug: game.slug, name: game.name },
      ok: audit.collisions.length === 0,
      summary: summarize(audit),
      collisions: audit.collisions.map(serializeCollision),
      allowedDuplicates: audit.allowed.map(serializeDuplicate),
    };
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ args: process.argv.slice(2), options });
  if (values.help === true) {
    printHelp();
    return;
  }

  const seeds = values.seed ?? [];
  if (values.game !== undefined && seeds.length > 0) {
    throw new Error("--seed 与 --game 不能同时使用");
  }

  if (values.game !== undefined) {
    const report = await gameReport(values.game);
    process.stdout.write(
      `${JSON.stringify({ action: "check-names", mode: "game", ...report }, null, 2)}\n`,
    );
    if (!report.ok) {
      process.exitCode = 1;
    }
    return;
  }

  const names = seeds.length > 0 ? seeds : Object.keys(CONTENT_PACKS);
  const packs = names.map(contentReport);
  const ok = packs.every((pack) => pack.ok);
  process.stdout.write(
    `${JSON.stringify(
      {
        action: "check-names",
        mode: "content",
        ok,
        summary: {
          packs: packs.length,
          collisions: packs.reduce((total, pack) => total + pack.summary.collisions, 0),
        },
        packs,
      },
      null,
      2,
    )}\n`,
  );
  if (!ok) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      ok: false,
      action: "check-names",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exitCode = 2;
});
