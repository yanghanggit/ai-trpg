export {
  auditEntityIdentities,
  formatIdentityCollision,
} from "./collisions";
export { collectWorldIdentityEntries, collectWorldItemDefinitions } from "./content";
export { collectGameIdentityEntries } from "./game";
export { normalizeEntityName } from "./normalize";
export {
  assertGameIdentitiesUnique,
  claimIdentity,
  type IdentityClaim,
  type IdentityClaimResult,
  recordItemIdentities,
  recordItemIdentity,
} from "./registry";
export * from "./types";
