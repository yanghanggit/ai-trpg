export { auditEntityNames, formatNameCollision } from "./collisions";
export { collectWorldNameEntries } from "./content";
export { collectGameNameEntries } from "./game";
export { normalizeEntityName } from "./normalize";
export {
  assertGameNamesUnique,
  claimGlobalName,
  ensureGameGlobalNames,
  findGlobalNameConflict,
  type GlobalNameClaim,
  type GlobalNameClaimResult,
  type GlobalNameRow,
} from "./registry";
export * from "./types";
