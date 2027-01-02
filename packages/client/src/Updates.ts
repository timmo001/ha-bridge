import { Schema } from "effect";
import { Target, UpdateFeature } from "@timmo001/effect-ha";

/**
 * Schema for which updates to read: every update entity, or only those the
 * target refers to. Takes IDs or names, like every target.
 */
export const UpdatesRequest = Schema.Struct({
  target: Schema.optional(Target),
  // Only those with a newer version waiting that isn't skipped.
  available: Schema.optional(Schema.Boolean),
});

/** Which updates to read. */
export type UpdatesRequest = typeof UpdatesRequest.Type;

/**
 * Schema for one update entity: Core, the OS, the Supervisor, an app, a
 * device's firmware or anything else an integration offers updates for.
 */
export const UpdateStatus = Schema.Struct({
  entity_id: Schema.String,
  // The name Home Assistant dashboards show.
  name: Schema.String,
  // What gets updated, such as Home Assistant Core, when the integration
  // says.
  title: Schema.NullOr(Schema.String),
  // on with an update waiting, off when up to date or the latest version is
  // skipped, unavailable or unknown otherwise.
  state: Schema.String,
  installed_version: Schema.NullOr(Schema.String),
  latest_version: Schema.NullOr(Schema.String),
  skipped_version: Schema.NullOr(Schema.String),
  in_progress: Schema.Boolean,
  // From 0 to 100 while installing, when the integration reports it.
  update_percentage: Schema.NullOr(Schema.Finite),
  auto_update: Schema.Boolean,
  release_summary: Schema.NullOr(Schema.String),
  release_url: Schema.NullOr(Schema.String),
  features: Schema.Array(UpdateFeature),
});

/** The state of one update entity. */
export type UpdateStatus = typeof UpdateStatus.Type;

/**
 * Schema for reading one update. The target must match exactly one update
 * entity.
 */
export const UpdateRequest = Schema.Struct({ target: Target });

/** A request for one update. */
export type UpdateRequest = typeof UpdateRequest.Type;

/**
 * Schema for a message Home Assistant shows above an update's release notes,
 * such as a warning not to unplug the device. Added in Home Assistant 2026.12.
 */
export const ReleaseNotesMessage = Schema.Struct({
  severity: Schema.Literals(["info", "warning", "error"]),
  message: Schema.String,
});

/** A message shown above an update's release notes. */
export type ReleaseNotesMessage = typeof ReleaseNotesMessage.Type;

/** Schema for one update in full, with its integration and release notes. */
export const UpdateDetails = Schema.Struct({
  ...UpdateStatus.fields,
  // The integration behind it, such as hassio or esphome, when the entity
  // is in the registry.
  integration: Schema.NullOr(Schema.String),
  // Markdown, for entities that support release notes and have some.
  release_notes: Schema.NullOr(Schema.String),
  // Empty before Home Assistant 2026.12, and when there is nothing to say.
  release_notes_messages: Schema.Array(ReleaseNotesMessage),
});

/** One update in full. */
export type UpdateDetails = typeof UpdateDetails.Type;

/**
 * Schema for checking every update entity for new versions, or only those the
 * target refers to. With a Supervisor and an admin token, the Supervisor
 * checks first and reloads its app store, as Settings > Updates does.
 */
export const CheckUpdatesRequest = Schema.Struct({
  target: Schema.optional(Target),
});

/** A request to check for new versions. */
export type CheckUpdatesRequest = typeof CheckUpdatesRequest.Type;

/** Schema for how a check for updates went. */
export const UpdatesCheck = Schema.Struct({
  // Whether the Supervisor checked first: skipped without a Supervisor or
  // an admin token.
  supervisor: Schema.Literals(["checked", "no-supervisor", "not-admin"]),
  // The update entities asked to check again.
  entities: Schema.Array(Schema.String),
});

/** How a check for updates went. */
export type UpdatesCheck = typeof UpdatesCheck.Type;
