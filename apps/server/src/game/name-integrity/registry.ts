import { and, eq } from "drizzle-orm";
import { globalNames } from "../../db/schema";
import { GameError, type GameErrorCode } from "../errors";
import type { Executor } from "../persistence/rows";
import { auditEntityNames, formatNameCollision } from "./collisions";
import { collectGameNameEntries, findItemNameConflict } from "./game";
import { normalizeEntityName } from "./normalize";
import { type GlobalNameKind, isGlobalNameKind, NAME_KIND_LABELS, type NameEntry } from "./types";

/** 全局名字注册表：按定义占名；道具名不入表。 */

export type GlobalNameClaim = {
  gameId: string;
  kind: GlobalNameKind;
  name: string;
  definitionKey: string;
  entityId?: string;
  errorCode?: GameErrorCode;
};

export type GlobalNameClaimResult = {
  status: "claimed" | "existing";
  normalizedName: string;
};

export type GlobalNameRow = typeof globalNames.$inferSelect;

/** 占一个全局名；同一个定义重复占名幂等，不同定义同名抛错。 */
export async function claimGlobalName(
  executor: Executor,
  claim: GlobalNameClaim,
): Promise<GlobalNameClaimResult> {
  await ensureGameGlobalNames(executor, claim.gameId);
  return claimGlobalNameDirect(executor, claim, { checkItemNames: true });
}

/** 道具创建前查全局名；不占名。 */
export async function findGlobalNameConflict(
  executor: Executor,
  gameId: string,
  name: string,
): Promise<GlobalNameRow | undefined> {
  await ensureGameGlobalNames(executor, gameId);
  const normalizedName = normalizeEntityName(name);
  const [row] = await executor
    .select()
    .from(globalNames)
    .where(and(eq(globalNames.gameId, gameId), eq(globalNames.normalizedName, normalizedName)))
    .limit(1);
  return row;
}

/** 建局全量审计并写入注册表；冲突时抛错。 */
export async function assertGameNamesUnique(executor: Executor, gameId: string): Promise<void> {
  const entries = await collectGameNameEntries(executor, gameId);
  const audit = auditEntityNames(entries);
  // 同作用域道具允许重名；这里只守全局名与道具遮蔽全局名。
  const collisions = audit.collisions.filter((collision) => collision.reason !== "item-scope");
  if (collisions.length > 0) {
    throw new GameError(
      "invalid_state",
      collisions.map((collision) => formatNameCollision(collision)).join("；"),
    );
  }
  for (const entry of entries) {
    if (entry.scope !== "global" || !isGlobalNameKind(entry.kind)) {
      continue;
    }
    await claimGlobalNameDirect(executor, entryToClaim(gameId, entry), { checkItemNames: false });
  }
}

/** 注册表为空时补建。 */
export async function ensureGameGlobalNames(executor: Executor, gameId: string): Promise<void> {
  const [existing] = await executor
    .select({ normalizedName: globalNames.normalizedName })
    .from(globalNames)
    .where(eq(globalNames.gameId, gameId))
    .limit(1);
  if (existing) {
    return;
  }
  await assertGameNamesUnique(executor, gameId);
}

/** 不触发 ensure 的内部占名。 */
async function claimGlobalNameDirect(
  executor: Executor,
  claim: GlobalNameClaim,
  options: { checkItemNames: boolean },
): Promise<GlobalNameClaimResult> {
  const normalizedName = normalizeEntityName(claim.name);
  const errorCode = claim.errorCode ?? "invalid_state";
  if (normalizedName.length === 0) {
    throw new GameError(errorCode, "名字不能为空");
  }

  const byDefinition = await findDefinition(
    executor,
    claim.gameId,
    claim.kind,
    claim.definitionKey,
  );
  if (byDefinition) {
    if (byDefinition.normalizedName !== normalizedName) {
      throw new GameError(
        errorCode,
        `名字定义已经有名字: ${byDefinition.normalizedName}；同一定义不能再用「${normalizedName}」`,
      );
    }
    return { status: "existing", normalizedName };
  }

  const byName = await findName(executor, claim.gameId, normalizedName);
  if (byName) {
    if (byName.kind === claim.kind && byName.definitionKey === claim.definitionKey) {
      return { status: "existing", normalizedName };
    }
    throw new GameError(
      errorCode,
      `名字重复: ${normalizedName}（${NAME_KIND_LABELS[byName.kind]} 已占用）`,
    );
  }

  if (options.checkItemNames) {
    const itemConflict = await findItemNameConflict(executor, claim.gameId, normalizedName);
    if (itemConflict) {
      throw new GameError(errorCode, `名字重复: ${normalizedName}（道具 已占用）`);
    }
  }

  const inserted = await executor
    .insert(globalNames)
    .values({
      gameId: claim.gameId,
      normalizedName,
      kind: claim.kind,
      definitionKey: claim.definitionKey,
      entityId: claim.entityId ?? null,
    })
    .onConflictDoNothing()
    .returning({ normalizedName: globalNames.normalizedName });
  if (inserted.length > 0) {
    return { status: "claimed", normalizedName };
  }

  // 并发冲突后回读唯一索引的裁决。
  const [byNameAfter] = await executor
    .select()
    .from(globalNames)
    .where(
      and(eq(globalNames.gameId, claim.gameId), eq(globalNames.normalizedName, normalizedName)),
    )
    .limit(1);
  if (
    byNameAfter &&
    byNameAfter.kind === claim.kind &&
    byNameAfter.definitionKey === claim.definitionKey
  ) {
    return { status: "existing", normalizedName };
  }
  const byDefinitionAfter = await findDefinition(
    executor,
    claim.gameId,
    claim.kind,
    claim.definitionKey,
  );
  if (byDefinitionAfter?.normalizedName === normalizedName) {
    return { status: "existing", normalizedName };
  }
  throw new GameError(errorCode, `名字重复: ${normalizedName}`);
}

async function findDefinition(
  executor: Executor,
  gameId: string,
  kind: GlobalNameKind,
  definitionKey: string,
): Promise<GlobalNameRow | undefined> {
  const [row] = await executor
    .select()
    .from(globalNames)
    .where(
      and(
        eq(globalNames.gameId, gameId),
        eq(globalNames.kind, kind),
        eq(globalNames.definitionKey, definitionKey),
      ),
    )
    .limit(1);
  return row;
}

async function findName(
  executor: Executor,
  gameId: string,
  normalizedName: string,
): Promise<GlobalNameRow | undefined> {
  const [row] = await executor
    .select()
    .from(globalNames)
    .where(and(eq(globalNames.gameId, gameId), eq(globalNames.normalizedName, normalizedName)))
    .limit(1);
  return row;
}

function entryToClaim(gameId: string, entry: NameEntry): GlobalNameClaim {
  if (!isGlobalNameKind(entry.kind)) {
    throw new GameError("invalid_state", `道具不进入全局名字表: ${entry.name}`);
  }
  return {
    gameId,
    kind: entry.kind,
    name: entry.name,
    definitionKey: entry.definitionKey,
    ...(entry.entityId === undefined ? {} : { entityId: entry.entityId }),
  };
}
