import { Schema } from "effect";
import { EntityState } from "@timmo001/effect-ha";

/**
 * Schema for an entity's state with the display name the bridge resolved for
 * it.
 */
export const EntityUpdate = Schema.Struct({
  state: EntityState,
  name: Schema.String,
});

/** An entity's state with the display name the bridge resolved for it. */
export type EntityUpdate = typeof EntityUpdate.Type;
