import { Schema } from "effect";
import { LogSource } from "@timmo001/effect-ha";

/**
 * Why a log can't be read: the bridge's token doesn't belong to an admin,
 * there is no Supervisor for the log, the Supervisor refused a Home Assistant
 * app without the access the log needs, or Core is too old for it. The bridge
 * checks before asking where it can, so clients can skip the log rather than
 * treat it as a failure.
 */
export class LogUnavailable extends Schema.TaggedError<LogUnavailable>()(
  "LogUnavailable",
  {
    reason: Schema.Literals([
      "admin",
      "supervisor",
      "permission",
      "unsupported",
    ]),
    message: Schema.String,
  },
) {}

// Keeps only what fuzzily matches `search`, as the bridge's entity search
// does, in time order.
const searchField = {
  search: Schema.optional(Schema.String),
};

/**
 * Schema for reading Core's logged errors and warnings. A search looks at the
 * messages, logger, source file and traceback.
 */
export const SystemLogRequest = Schema.Struct(searchField);

/** A request for Core's logged errors and warnings. */
export type SystemLogRequest = typeof SystemLogRequest.Type;

const Lines = Schema.Int.check(Schema.isGreaterThan(0));

const watchLogFields = {
  source: LogSource,
  // How many of the latest records to start with.
  lines: Schema.optional(Lines),
  // Adds the time, host and process to each line. Supervisor logs only.
  verbose: Schema.optional(Schema.Boolean),
  // Only this integration's records, such as mqtt, including the libraries
  // it uses. Core's log only.
  integration: Schema.optional(Schema.String),
  ...searchField,
};

/**
 * Schema for a log's latest records, oldest first. Core's log is read from the
 * Supervisor when there is one, otherwise from Core's log file, and from
 * Core's live log for an integration.
 */
export const LogRequest = Schema.Struct({
  ...watchLogFields,
  // A boot by offset: 0 for this one, -1 for the one before, and so on.
  boot: Schema.optional(Schema.Int),
  // Only what was logged since Core last started. Core's log only.
  latest: Schema.optional(Schema.Boolean),
});

/** A request for a log's latest records. */
export type LogRequest = typeof LogRequest.Type;

/**
 * Schema for a log's latest records, then each new one, following reconnects.
 * Core's comes from its live log, the rest from the Supervisor.
 */
export const WatchLogRequest = Schema.Struct(watchLogFields);

/** A request to follow a log. */
export type WatchLogRequest = typeof WatchLogRequest.Type;

/**
 * Schema for the host's boots by offset, the current one at 0, with their boot
 * IDs.
 */
export const LogBoots = Schema.Record(Schema.String, Schema.String);

/** The host's boot IDs, keyed by offset. */
export type LogBoots = typeof LogBoots.Type;

/** Schema for an installed app, whose slug reads its log. */
export const LogApp = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  state: Schema.String,
  version: Schema.NullOr(Schema.String),
});

/** An installed app. */
export type LogApp = typeof LogApp.Type;

/** Schema for where a log search looks: Core's logged errors, or a log. */
export const LogSearchSource = Schema.Union([
  Schema.Literal("errors"),
  LogSource,
]);

/** Where a log search looks. */
export type LogSearchSource = typeof LogSearchSource.Type;

/**
 * Schema for a fuzzy search across logs, ranking matches as the bridge's
 * entity search does.
 */
export const LogSearchRequest = Schema.Struct({
  query: Schema.String,
  // Core's errors and Core's log when left out.
  sources: Schema.optional(Schema.Array(LogSearchSource)),
  // How many of each log's latest records to search; 1000 when left out.
  lines: Schema.optional(Lines),
  limit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  offset: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
});

/** A fuzzy search across logs. */
export type LogSearchRequest = typeof LogSearchRequest.Type;

/** Schema for one record that matched a log search. */
export const LogSearchMatch = Schema.Struct({
  // errors, an area such as core, or an app's slug.
  source: Schema.String,
  record: Schema.String,
  // From 1 to 100; higher is closer.
  score: Schema.Finite,
});

/** One record that matched a log search. */
export type LogSearchMatch = typeof LogSearchMatch.Type;

/** Schema for a page of log search results. */
export const LogSearchResults = Schema.Struct({
  results: Schema.Array(LogSearchMatch),
  // Every close match, before the offset and limit.
  total: Schema.Int,
});

/** A page of log search results. */
export type LogSearchResults = typeof LogSearchResults.Type;
