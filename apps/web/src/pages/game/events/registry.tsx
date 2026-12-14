import type { ComponentType } from "react";
import type { EventCategory } from "../../../features/events/presentation";
import {
  ActionEventDialog,
  AmbientEventDialog,
  AppearanceEventDialog,
  CombatEventDialog,
  DeathEventDialog,
  DialogueEventDialog,
  type EventDialogProps,
  GenericEventDialog,
  InventoryEventDialog,
  MovementEventDialog,
} from "./EventDialogs";

/** 呈现类 → 特化弹窗；缺项落通用兜底。 */
const REGISTRY: Readonly<Record<EventCategory, ComponentType<EventDialogProps>>> = {
  dialogue: DialogueEventDialog,
  combat: CombatEventDialog,
  movement: MovementEventDialog,
  inventory: InventoryEventDialog,
  appearance: AppearanceEventDialog,
  death: DeathEventDialog,
  ambient: AmbientEventDialog,
  action: ActionEventDialog,
  generic: GenericEventDialog,
};

export function eventDialogFor(category: EventCategory): ComponentType<EventDialogProps> {
  return REGISTRY[category] ?? GenericEventDialog;
}
