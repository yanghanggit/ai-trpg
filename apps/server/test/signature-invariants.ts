import { and, inArray, isNull } from "drizzle-orm";
import { expect } from "vitest";
import type { Database } from "../src/db/pool";
import { actorSignatures, appearances } from "../src/db/schema";

/**
 * 「每个 actor 恰好一条当前签名，且这条签名恰好一条当前外观行」。
 *
 * 这是外观投影成立的前提：`getGameState` 读不到当前外观行就直接报错。它由多个写入口
 * 各自约定（建局、快照分叉、渲染落账），所以在每个入口之后都断言一次，而不是等读侧崩。
 */
export async function expectSignatureInvariants(
  db: Database,
  actorIds: readonly string[],
): Promise<void> {
  if (actorIds.length === 0) {
    return;
  }
  const currents = await db
    .select({ actorId: actorSignatures.actorId, signatureId: actorSignatures.id })
    .from(actorSignatures)
    .where(and(inArray(actorSignatures.actorId, [...actorIds]), isNull(actorSignatures.endedAt)));

  const perActor = new Map<string, string[]>();
  for (const row of currents) {
    perActor.set(row.actorId, [...(perActor.get(row.actorId) ?? []), row.signatureId]);
  }
  expect([...perActor.keys()].sort()).toEqual([...actorIds].sort());
  expect([...perActor.values()].map((ids) => ids.length)).toEqual(actorIds.map(() => 1));

  const signatureIds = currents.map((row) => row.signatureId);
  const currentAppearances = await db
    .select({ signatureId: appearances.signatureId })
    .from(appearances)
    .where(and(inArray(appearances.signatureId, signatureIds), isNull(appearances.supersededAt)));
  expect(currentAppearances.map((row) => row.signatureId).sort()).toEqual([...signatureIds].sort());
}
