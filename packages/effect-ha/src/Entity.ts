import { Option, Schema } from "effect";

const EntityContext = Schema.Struct({
  id: Schema.String,
  parent_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  user_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/**
 * Schema for an entity's state. Everything past `state` is optional: a frame
 * that fails to decode is dropped whole, and `get_states` decodes every state
 * as one array.
 */
export const EntityState = Schema.Struct({
  entity_id: Schema.String,
  state: Schema.String,
  attributes: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  last_changed: Schema.optionalKey(Schema.String),
  last_reported: Schema.optionalKey(Schema.String),
  last_updated: Schema.optionalKey(Schema.String),
  context: Schema.optionalKey(EntityContext),
});

/** An entity's state. */
export type EntityState = typeof EntityState.Type;

const attribute =
  <A>(schema: Schema.Codec<A>) =>
  (state: EntityState, name: string): A | undefined =>
    Option.getOrUndefined(
      Schema.decodeUnknownOption(schema)(state.attributes?.[name]),
    );

/** Reads a state attribute as a string, if it is one. */
export const stringAttribute = attribute(Schema.String);

/** Reads a state attribute as a finite number, if it is one. */
export const numberAttribute = attribute(Schema.Finite);

/** The entity's `friendly_name` attribute, or an empty string. */
export const friendlyName = (state: EntityState): string =>
  stringAttribute(state, "friendly_name") ?? "";

/** The entity's state followed by its unit of measurement, if any. */
export const stateWithUnit = (state: EntityState): string => {
  const unit = stringAttribute(state, "unit_of_measurement");

  return unit ? `${state.state} ${unit}` : state.state;
};
