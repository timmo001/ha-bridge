import { Schema } from "effect";

const OptionalString = Schema.optionalKey(Schema.NullOr(Schema.String));

const NullableString = Schema.NullOr(Schema.String);

/** Schema for the `config/area_registry/list` result. */
export const AreaRegistry = Schema.Array(
  Schema.Struct({
    area_id: Schema.String,
    name: Schema.String,
    floor_id: OptionalString,
  }),
);

/** The areas in the area registry. */
export type AreaRegistry = typeof AreaRegistry.Type;

/** Schema for the `config/floor_registry/list` result. */
export const FloorRegistry = Schema.Array(
  Schema.Struct({
    floor_id: Schema.String,
    name: Schema.String,
  }),
);

/** The floors in the floor registry. */
export type FloorRegistry = typeof FloorRegistry.Type;

/** Schema for the `config/label_registry/list` result. */
export const LabelRegistry = Schema.Array(
  Schema.Struct({
    label_id: Schema.String,
    name: Schema.String,
  }),
);

/** The labels in the label registry. */
export type LabelRegistry = typeof LabelRegistry.Type;

/**
 * Schema for one label as `config/label_registry/list`, `create` and `update`
 * send it. `color` is a theme colour, such as indigo, or a hex colour.
 */
export const Label = Schema.Struct({
  label_id: Schema.String,
  name: Schema.String,
  icon: NullableString,
  color: NullableString,
  description: NullableString,
});

/** One label. */
export type Label = typeof Label.Type;

/**
 * Schema for one category as `config/category_registry/list`, `create` and
 * `update` send it. Categories belong to a scope, such as automation, script,
 * scene or helpers, and their IDs are ULIDs.
 */
export const Category = Schema.Struct({
  category_id: Schema.String,
  name: Schema.String,
  icon: NullableString,
});

/** One category. */
export type Category = typeof Category.Type;

/**
 * Schema for the registry fields of an entity that labels, categories and
 * areas change, from `config/entity_registry/get_entries` and `update`.
 * `categories` maps each scope to a category ID. `area_id` is the entity's own
 * area; without one, it follows its device's. `unique_id` should be text, but
 * Home Assistant keeps whatever an integration gave.
 */
export const EntityRegistryEntry = Schema.Struct({
  entity_id: Schema.String,
  unique_id: Schema.optionalKey(Schema.Unknown),
  name: OptionalString,
  original_name: OptionalString,
  device_id: OptionalString,
  area_id: OptionalString,
  labels: Schema.Array(Schema.String),
  categories: Schema.Record(Schema.String, Schema.String),
});

/** An entity's label, category and area registry fields. */
export type EntityRegistryEntry = typeof EntityRegistryEntry.Type;

/**
 * Schema for a device's registry fields, from `config/device_registry/list`
 * and `update`. Child devices carry these fields too.
 */
export const DeviceRegistryEntry = Schema.Struct({
  id: Schema.String,
  name: OptionalString,
  name_by_user: OptionalString,
  area_id: OptionalString,
  labels: Schema.Array(Schema.String),
});

/** A device's registry fields. */
export type DeviceRegistryEntry = typeof DeviceRegistryEntry.Type;

/**
 * Schema for an area's registry fields, from `config/area_registry/list` and
 * `update`.
 */
export const AreaRegistryEntry = Schema.Struct({
  area_id: Schema.String,
  name: Schema.String,
  labels: Schema.Array(Schema.String),
});

/** An area's registry fields. */
export type AreaRegistryEntry = typeof AreaRegistryEntry.Type;
