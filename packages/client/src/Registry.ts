import { Schema } from "effect";

const Ids = Schema.Array(Schema.String);

/**
 * Schema for registry items by kind. Entities take entity IDs; devices and
 * areas take IDs or names. Nothing is expanded, so an area is the area itself,
 * not what's in it.
 */
export const RegistryItems = Schema.Struct({
  entity_id: Schema.optional(Ids),
  device_id: Schema.optional(Ids),
  area_id: Schema.optional(Ids),
});

/** Registry items by kind. */
export type RegistryItems = typeof RegistryItems.Type;

/** Schema for the kind of a registry item. */
export const RegistryKind = Schema.Literals(["entity", "device", "area"]);

/** The kind of a registry item. */
export type RegistryKind = typeof RegistryKind.Type;

/**
 * Schema for the labels, categories and area of an entity, device or area,
 * with their names.
 */
export const RegistryEntry = Schema.Struct({
  kind: RegistryKind,
  id: Schema.String,
  // The ID its integration gave it, which stays when the entity ID changes.
  // A script's is the name of its action. Null when it isn't text. Only for
  // entities.
  unique_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  // The name set in Home Assistant, else the integration's; null when it
  // has neither.
  name: Schema.NullOr(Schema.String),
  // An entity's own area or a device's, null without one. An entity
  // without one follows its device's. Left out for areas.
  area: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        area_id: Schema.String,
        name: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  // An entity's device, null without one. Only for entities.
  device_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  labels: Schema.Array(
    Schema.Struct({
      label_id: Schema.String,
      name: Schema.NullOr(Schema.String),
    }),
  ),
  // The entity's category in each scope, such as automation. Only for
  // entities.
  categories: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        scope: Schema.String,
        category_id: Schema.String,
        name: Schema.NullOr(Schema.String),
      }),
    ),
  ),
});

/** The labels, categories and area of an entity, device or area. */
export type RegistryEntry = typeof RegistryEntry.Type;

/** Schema for a label by ID or name. */
export const LabelRequest = Schema.Struct({ label: Schema.String });

/** A label by ID or name. */
export type LabelRequest = typeof LabelRequest.Type;

// `color` is a theme colour, such as indigo, or a hex colour such as
// #ff0000. null clears a field.
const labelFields = {
  icon: Schema.optional(Schema.NullOr(Schema.String)),
  color: Schema.optional(Schema.NullOr(Schema.String)),
  description: Schema.optional(Schema.NullOr(Schema.String)),
};

/** Schema for a new label. */
export const CreateLabelRequest = Schema.Struct({
  name: Schema.String,
  ...labelFields,
});

/** A new label. */
export type CreateLabelRequest = typeof CreateLabelRequest.Type;

/** Schema for changes to a label. Only the fields it names change. */
export const UpdateLabelRequest = Schema.Struct({
  label: Schema.String,
  name: Schema.optional(Schema.String),
  ...labelFields,
});

/** Changes to a label. */
export type UpdateLabelRequest = typeof UpdateLabelRequest.Type;

/**
 * Schema for adding and removing labels, by ID or name, keeping the items'
 * other labels.
 */
export const ChangeLabelsRequest = Schema.Struct({
  ...RegistryItems.fields,
  add: Schema.optional(Ids),
  remove: Schema.optional(Ids),
});

/** Labels to add to and remove from registry items. */
export type ChangeLabelsRequest = typeof ChangeLabelsRequest.Type;

/**
 * Schema for a scope's categories: automation, script, scene or helpers in
 * Home Assistant's own pages.
 */
export const CategoriesRequest = Schema.Struct({ scope: Schema.String });

/** A scope whose categories to list. */
export type CategoriesRequest = typeof CategoriesRequest.Type;

/** Schema for a category by ID or name, within its scope. */
export const CategoryRequest = Schema.Struct({
  scope: Schema.String,
  category: Schema.String,
});

/** A category by ID or name, within its scope. */
export type CategoryRequest = typeof CategoryRequest.Type;

/** Schema for a new category in a scope. */
export const CreateCategoryRequest = Schema.Struct({
  scope: Schema.String,
  name: Schema.String,
  icon: Schema.optional(Schema.NullOr(Schema.String)),
});

/** A new category in a scope. */
export type CreateCategoryRequest = typeof CreateCategoryRequest.Type;

/**
 * Schema for changes to a category. Only the fields it names change; null
 * clears the icon.
 */
export const UpdateCategoryRequest = Schema.Struct({
  ...CategoryRequest.fields,
  name: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Changes to a category. */
export type UpdateCategoryRequest = typeof UpdateCategoryRequest.Type;

/**
 * Schema for putting entities in a category, by ID or name, or taking them out
 * with null. Each entity keeps its categories in other scopes. The scope
 * defaults to the entity's domain for automations, scripts and scenes; other
 * entities, such as helpers, need it.
 */
export const SetCategoryRequest = Schema.Struct({
  entity_id: Ids,
  scope: Schema.optional(Schema.String),
  category: Schema.NullOr(Schema.String),
});

/** Entities to put in or take out of a category. */
export type SetCategoryRequest = typeof SetCategoryRequest.Type;

/**
 * Schema for moving devices, by ID or name, to an area by ID or name, or out
 * of their area with null.
 */
export const SetDeviceAreaRequest = Schema.Struct({
  device_id: Ids,
  area: Schema.NullOr(Schema.String),
});

/** Devices to move to or out of an area. */
export type SetDeviceAreaRequest = typeof SetDeviceAreaRequest.Type;

/**
 * Schema for giving entities an area of their own by ID or name, or clearing
 * it with null so each follows its device's area again. Works for automations,
 * scripts and helpers as well as device entities.
 */
export const SetEntityAreaRequest = Schema.Struct({
  entity_id: Ids,
  area: Schema.NullOr(Schema.String),
});

/** Entities to give or clear an area of their own. */
export type SetEntityAreaRequest = typeof SetEntityAreaRequest.Type;
