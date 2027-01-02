import { Schema } from "effect";

const Variables = Schema.Record(Schema.String, Schema.Json);

// One automation trigger config, or a list of them, as in YAML.
const TriggerConfig = Schema.Union([Variables, Schema.Array(Variables)]);

// One automation condition config, as in YAML. Combine several with an `and`
// condition.
const ConditionConfig = Variables;

/**
 * Schema for triggers to listen for, as in an automation's `triggers`. Needs
 * an admin token.
 */
export const TriggerRequest = Schema.Struct({
  trigger: TriggerConfig,
  // Variables the triggers' templates read.
  variables: Schema.optional(Variables),
});

/** Triggers to listen for. */
export type TriggerRequest = typeof TriggerRequest.Type;

/**
 * Schema for a trigger firing: the `trigger` variable and others an automation
 * would see, and the context that caused it.
 */
export const TriggerEvent = Schema.Struct({
  variables: Variables,
  context: Schema.NullOr(Schema.Json),
});

/** A trigger firing. */
export type TriggerEvent = typeof TriggerEvent.Type;

/**
 * Schema for a condition to check, as in an automation's `conditions`. Needs
 * an admin token.
 */
export const ConditionRequest = Schema.Struct({
  condition: ConditionConfig,
  // Variables the conditions' templates read.
  variables: Schema.optional(Variables),
});

/** A condition to check. */
export type ConditionRequest = typeof ConditionRequest.Type;

/**
 * Schema for a condition to keep checking. Home Assistant checks it every
 * second.
 */
export const WatchConditionRequest = Schema.Struct({
  condition: ConditionConfig,
});

/** A condition to keep checking. */
export type WatchConditionRequest = typeof WatchConditionRequest.Type;

// Template errors are recorded rather than failing the check, such as an
// undefined variable.
const templateErrors = Schema.optionalKey(Schema.Array(Schema.String));

/** Schema for whether the conditions pass. */
export const ConditionResult = Schema.Struct({
  result: Schema.Boolean,
  template_errors: templateErrors,
});

/** Whether the conditions pass. */
export type ConditionResult = typeof ConditionResult.Type;

/**
 * Schema for a change in whether the conditions pass, or an error checking
 * them.
 */
export const ConditionUpdate = Schema.Union([
  ConditionResult,
  Schema.Struct({ error: Schema.String, template_errors: templateErrors }),
]);

/** A change in whether the conditions pass, or an error checking them. */
export type ConditionUpdate = typeof ConditionUpdate.Type;

// One field Home Assistant rejected. `path` is inside that part, such as
// `[0, "entity_id"]` for the first trigger. Home Assistant 2026.12 sends
// every field; older versions only send `error`.
const ConfigFieldError = Schema.Struct({
  message: Schema.String,
  path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
});

/**
 * Schema for the `validate_config` result: each part sent, and whether Home
 * Assistant accepts it.
 */
export const ConfigCheck = Schema.Record(
  Schema.String,
  Schema.Struct({
    valid: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    errors: Schema.optionalKey(Schema.Array(ConfigFieldError)),
  }),
);

/** Whether Home Assistant accepts each part of a config. */
export type ConfigCheck = typeof ConfigCheck.Type;

/**
 * Schema for the `get_services` result: every action's fields, by domain and
 * then action name.
 */
export const ActionDescriptions = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Json),
);

/** Every action's fields, by domain and then action name. */
export type ActionDescriptions = typeof ActionDescriptions.Type;
