import type {
  ActorFrozenFields,
  ActorIdentity,
  ActorRuntimeFields,
  ActorState,
  StageFrozenFields,
  StageIdentity,
  StageRuntimeFields,
  StageState,
} from "./actor-state";
import type {
  ItemBaseState,
  ItemFrozenFields,
  ItemIdentity,
  ItemRuntimeFields,
  ItemState,
} from "./item-state";
import type {
  StageAnchorFrozenFields,
  StageAnchorIdentity,
  StageAnchorRuntimeFields,
  StageAnchorState,
} from "./stage-anchor";
import type {
  StageGateFrozenFields,
  StageGateIdentity,
  StageGateRuntimeFields,
  StageGateState,
} from "./stage-gate";
import type {
  StagePassageFrozenFields,
  StagePassageIdentity,
  StagePassageRuntimeFields,
  StagePassageState,
  WorldFrozenFields,
  WorldIdentity,
  WorldRuntimeFields,
  WorldState,
} from "./world-state";

/** 只在特定大类上出现的冻结字段。 */
type ItemVariantFrozenFields =
  | { readonly source: string | null }
  | { readonly participatesInAppearance: boolean };

/** 编译期守卫：各状态字段必须全部归组且组间不重名；导出只让这些类型参与检查。 */
type AssertTrue<T extends true> = T;

type UnionKeys<T> = T extends unknown ? keyof T : never;

type KeyCheck<Keys, Allowed extends PropertyKey> = [Exclude<Keys, Allowed>] extends [never]
  ? true
  : false;

type PartitionCoverage<State, Groups extends readonly object[]> = KeyCheck<
  keyof State,
  UnionKeys<Groups[number]>
>;

type GroupOverlap<A extends object, B extends object> = KeyCheck<Extract<keyof A, keyof B>, never>;

export type StatePartitionChecks = [
  AssertTrue<PartitionCoverage<ActorState, [ActorIdentity, ActorFrozenFields, ActorRuntimeFields]>>,
  AssertTrue<GroupOverlap<ActorIdentity, ActorFrozenFields>>,
  AssertTrue<GroupOverlap<ActorIdentity, ActorRuntimeFields>>,
  AssertTrue<GroupOverlap<ActorFrozenFields, ActorRuntimeFields>>,
  AssertTrue<PartitionCoverage<WorldState, [WorldIdentity, WorldFrozenFields, WorldRuntimeFields]>>,
  AssertTrue<GroupOverlap<WorldIdentity, WorldFrozenFields>>,
  AssertTrue<GroupOverlap<WorldIdentity, WorldRuntimeFields>>,
  AssertTrue<GroupOverlap<WorldFrozenFields, WorldRuntimeFields>>,
  AssertTrue<PartitionCoverage<StageState, [StageIdentity, StageFrozenFields, StageRuntimeFields]>>,
  AssertTrue<GroupOverlap<StageIdentity, StageFrozenFields>>,
  AssertTrue<GroupOverlap<StageIdentity, StageRuntimeFields>>,
  AssertTrue<GroupOverlap<StageFrozenFields, StageRuntimeFields>>,
  AssertTrue<
    PartitionCoverage<
      StageAnchorState,
      [StageAnchorIdentity, StageAnchorFrozenFields, StageAnchorRuntimeFields]
    >
  >,
  AssertTrue<GroupOverlap<StageAnchorIdentity, StageAnchorFrozenFields>>,
  AssertTrue<GroupOverlap<StageAnchorIdentity, StageAnchorRuntimeFields>>,
  AssertTrue<GroupOverlap<StageAnchorFrozenFields, StageAnchorRuntimeFields>>,
  AssertTrue<
    PartitionCoverage<
      StageGateState,
      [StageGateIdentity, StageGateFrozenFields, StageGateRuntimeFields]
    >
  >,
  AssertTrue<GroupOverlap<StageGateIdentity, StageGateFrozenFields>>,
  AssertTrue<GroupOverlap<StageGateIdentity, StageGateRuntimeFields>>,
  AssertTrue<GroupOverlap<StageGateFrozenFields, StageGateRuntimeFields>>,
  AssertTrue<
    PartitionCoverage<
      StagePassageState,
      [StagePassageIdentity, StagePassageFrozenFields, StagePassageRuntimeFields]
    >
  >,
  AssertTrue<GroupOverlap<StagePassageIdentity, StagePassageFrozenFields>>,
  AssertTrue<GroupOverlap<StagePassageIdentity, StagePassageRuntimeFields>>,
  AssertTrue<GroupOverlap<StagePassageFrozenFields, StagePassageRuntimeFields>>,
  AssertTrue<PartitionCoverage<ItemBaseState, [ItemIdentity, ItemFrozenFields, ItemRuntimeFields]>>,
  AssertTrue<GroupOverlap<ItemIdentity, ItemFrozenFields>>,
  AssertTrue<GroupOverlap<ItemIdentity, ItemRuntimeFields>>,
  AssertTrue<GroupOverlap<ItemFrozenFields, ItemRuntimeFields>>,
  AssertTrue<
    KeyCheck<
      UnionKeys<ItemState>,
      | UnionKeys<[ItemIdentity, ItemFrozenFields, ItemRuntimeFields][number]>
      | UnionKeys<ItemVariantFrozenFields>
    >
  >,
];
