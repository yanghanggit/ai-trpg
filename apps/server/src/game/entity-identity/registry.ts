import { and, eq } from "drizzle-orm";
import {
  actorIdentities,
  affixIdentities,
  gateIdentities,
  itemIdentities,
  stageIdentities,
  statusEffectIdentities,
  worldIdentities,
  zoneIdentities,
} from "../../db/schema";
import { GameError, type GameErrorCode } from "../errors";
import type { Executor } from "../persistence/rows";
import { auditEntityIdentities, formatIdentityCollision } from "./collisions";
import { collectGameIdentityEntries } from "./game";
import { normalizeEntityName } from "./normalize";
import { IDENTITY_KIND_LABELS, type IdentityEntry, type IdentityKind } from "./types";

/** 分类型身份表：占名与建局审计。 */

export type IdentityClaim = {
  gameId: string;
  kind: IdentityKind;
  key: string;
  name: string;
  /** 名字作用域；区域必须给所属舞台 key，其它类型省略。 */
  scope?: string;
  entityId?: string;
  errorCode?: GameErrorCode;
};

export type IdentityClaimResult = {
  status: "claimed" | "existing";
  normalizedName: string;
};

type IdentityTable = typeof worldIdentities;

const IDENTITY_TABLES: Record<Exclude<IdentityKind, "zone">, IdentityTable> = {
  world: worldIdentities,
  stage: stageIdentities as unknown as IdentityTable,
  gate: gateIdentities as unknown as IdentityTable,
  actor: actorIdentities as unknown as IdentityTable,
  affix: affixIdentities as unknown as IdentityTable,
  statusEffect: statusEffectIdentities as unknown as IdentityTable,
};

type DefinitionRow = {
  key: string;
  normalizedName: string;
  scope?: string;
};

/** 同 key 同名幂等；同 key 异名或同类同名抛错。 */
export async function claimIdentity(
  executor: Executor,
  claim: IdentityClaim,
): Promise<IdentityClaimResult> {
  const normalizedName = normalizeEntityName(claim.name);
  const key = claim.key.trim();
  const scope = claim.scope?.trim() ?? "";
  const errorCode = claim.errorCode ?? "invalid_state";
  if (key.length === 0) {
    throw new GameError(errorCode, "定义 key 不能为空");
  }
  if (normalizedName.length === 0) {
    throw new GameError(errorCode, "名字不能为空");
  }
  if (claim.kind === "zone" && scope.length === 0) {
    throw new GameError(errorCode, "区域身份缺少所属舞台作用域");
  }

  const byKey = await findDefinition(executor, claim.kind, claim.gameId, key);
  if (byKey) {
    if (byKey.normalizedName !== normalizedName) {
      throw new GameError(
        errorCode,
        `定义 key 已经有名字: ${byKey.normalizedName}；同一定义不能再用「${normalizedName}」`,
      );
    }
    return { status: "existing", normalizedName };
  }

  const byName = await findName(executor, claim.kind, claim.gameId, scope, normalizedName);
  if (byName) {
    if (byName.key === key) {
      return { status: "existing", normalizedName };
    }
    throw new GameError(
      errorCode,
      `名字重复: ${normalizedName}（${IDENTITY_KIND_LABELS[claim.kind]} 已占用）`,
    );
  }

  const inserted =
    claim.kind === "zone"
      ? await executor
          .insert(zoneIdentities)
          .values({
            gameId: claim.gameId,
            scope,
            key,
            name: claim.name,
            normalizedName,
            entityId: claim.entityId ?? null,
          })
          .onConflictDoNothing()
          .returning({ key: zoneIdentities.key })
      : await insertGlobalIdentity(executor, IDENTITY_TABLES[claim.kind], {
          gameId: claim.gameId,
          key,
          name: claim.name,
          normalizedName,
          entityId: claim.entityId ?? null,
        });
  if (inserted.length > 0) {
    return { status: "claimed", normalizedName };
  }

  // 并发冲突后回读唯一约束的裁决。
  const byKeyAfter = await findDefinition(executor, claim.kind, claim.gameId, key);
  if (byKeyAfter?.normalizedName === normalizedName) {
    return { status: "existing", normalizedName };
  }
  const byNameAfter = await findName(executor, claim.kind, claim.gameId, scope, normalizedName);
  if (byNameAfter?.key === key) {
    return { status: "existing", normalizedName };
  }
  throw new GameError(
    errorCode,
    `名字重复: ${normalizedName}（${IDENTITY_KIND_LABELS[claim.kind]} 已占用）`,
  );
}

async function insertGlobalIdentity(
  executor: Executor,
  table: IdentityTable,
  values: {
    gameId: string;
    key: string;
    name: string;
    normalizedName: string;
    entityId: string | null;
  },
): Promise<{ key: string }[]> {
  return executor.insert(table).values(values).onConflictDoNothing().returning({ key: table.key });
}

/** 改写定义的名字，key 保持不变；名字仍受同类唯一约束。 */
export async function renameIdentity(
  executor: Executor,
  input: {
    gameId: string;
    kind: IdentityKind;
    key: string;
    name: string;
    scope?: string;
    errorCode?: GameErrorCode;
  },
): Promise<{ status: "renamed" | "unchanged"; normalizedName: string }> {
  const normalizedName = normalizeEntityName(input.name);
  const key = input.key.trim();
  const scope = input.scope?.trim() ?? "";
  const errorCode = input.errorCode ?? "invalid_state";
  if (key.length === 0) {
    throw new GameError(errorCode, "定义 key 不能为空");
  }
  if (normalizedName.length === 0) {
    throw new GameError(errorCode, "名字不能为空");
  }
  if (input.kind === "zone" && scope.length === 0) {
    throw new GameError(errorCode, "区域身份缺少所属舞台作用域");
  }

  const byKey = await findDefinition(executor, input.kind, input.gameId, key);
  if (!byKey) {
    // 旧快照分叉出的局可能没有身份行：按新名字补占位。
    await claimIdentity(executor, input);
    return { status: "renamed", normalizedName };
  }
  if (byKey.normalizedName === normalizedName) {
    return { status: "unchanged", normalizedName };
  }

  const byName = await findName(executor, input.kind, input.gameId, scope, normalizedName);
  if (byName && byName.key !== key) {
    throw new GameError(
      errorCode,
      `名字重复: ${normalizedName}（${IDENTITY_KIND_LABELS[input.kind]} 已占用）`,
    );
  }

  if (input.kind === "zone") {
    await executor
      .update(zoneIdentities)
      .set({ name: input.name, normalizedName })
      .where(
        and(
          eq(zoneIdentities.gameId, input.gameId),
          eq(zoneIdentities.key, key),
          eq(zoneIdentities.scope, scope),
        ),
      );
  } else {
    const table = IDENTITY_TABLES[input.kind];
    await executor
      .update(table)
      .set({ name: input.name, normalizedName })
      .where(and(eq(table.gameId, input.gameId), eq(table.key, key)));
  }
  return { status: "renamed", normalizedName };
}

/** 建局全量审计并写入各类型身份表；同类冲突时抛错。 */
export async function assertGameIdentitiesUnique(
  executor: Executor,
  gameId: string,
): Promise<void> {
  const entries = await collectGameIdentityEntries(executor, gameId);
  const audit = auditEntityIdentities(entries);
  if (audit.collisions.length > 0) {
    throw new GameError(
      "invalid_state",
      audit.collisions.map((collision) => formatIdentityCollision(collision)).join("；"),
    );
  }
  for (const entry of entries) {
    await claimIdentity(executor, entryToClaim(gameId, entry));
  }
}

/** 只插入，不查重、不阻挡。 */
export async function recordItemIdentity(
  executor: Executor,
  input: { gameId: string; key: string; name: string; entityId?: string },
): Promise<void> {
  await executor.insert(itemIdentities).values({
    gameId: input.gameId,
    key: input.key,
    name: input.name,
    normalizedName: normalizeEntityName(input.name),
    entityId: input.entityId ?? null,
  });
}

export async function recordItemIdentities(
  executor: Executor,
  gameId: string,
  entries: readonly { key: string; name: string; entityId?: string }[],
): Promise<void> {
  for (const entry of entries) {
    await recordItemIdentity(executor, { gameId, ...entry });
  }
}

async function findDefinition(
  executor: Pick<Executor, "select">,
  kind: IdentityKind,
  gameId: string,
  key: string,
): Promise<DefinitionRow | undefined> {
  if (kind === "zone") {
    const [row] = await executor
      .select({
        key: zoneIdentities.key,
        normalizedName: zoneIdentities.normalizedName,
        scope: zoneIdentities.scope,
      })
      .from(zoneIdentities)
      .where(and(eq(zoneIdentities.gameId, gameId), eq(zoneIdentities.key, key)))
      .limit(1);
    return row;
  }
  const table = IDENTITY_TABLES[kind];
  const [row] = await executor
    .select({ key: table.key, normalizedName: table.normalizedName })
    .from(table)
    .where(and(eq(table.gameId, gameId), eq(table.key, key)))
    .limit(1);
  return row;
}

async function findName(
  executor: Pick<Executor, "select">,
  kind: IdentityKind,
  gameId: string,
  scope: string,
  normalizedName: string,
): Promise<{ key: string } | undefined> {
  if (kind === "zone") {
    const [row] = await executor
      .select({ key: zoneIdentities.key })
      .from(zoneIdentities)
      .where(
        and(
          eq(zoneIdentities.gameId, gameId),
          eq(zoneIdentities.scope, scope),
          eq(zoneIdentities.normalizedName, normalizedName),
        ),
      )
      .limit(1);
    return row;
  }
  const table = IDENTITY_TABLES[kind];
  const [row] = await executor
    .select({ key: table.key })
    .from(table)
    .where(and(eq(table.gameId, gameId), eq(table.normalizedName, normalizedName)))
    .limit(1);
  return row;
}

function entryToClaim(gameId: string, entry: IdentityEntry): IdentityClaim {
  return {
    gameId,
    kind: entry.kind,
    key: entry.key,
    name: entry.name,
    ...(entry.scope === undefined ? {} : { scope: entry.scope }),
    ...(entry.entityId === undefined ? {} : { entityId: entry.entityId }),
  };
}
