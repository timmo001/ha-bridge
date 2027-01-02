import { Schema } from "effect";
import { History, LogbookEntry, Target } from "@timmo001/effect-ha";

// How many of the newest items to keep; 1000 when left out.
const limit = Schema.optional(Schema.Int.check(Schema.isGreaterThan(0)));

/**
 * Schema for each entity's states between two ISO times, up to now when
 * `end_time` is left out. The target and `domain` work as in `TargetRequest`,
 * and the limit is for each entity.
 */
export const HistoryRequest = Schema.Struct({
  target: Target,
  domain: Schema.optional(Schema.String),
  start_time: Schema.String,
  end_time: Schema.optional(Schema.String),
  // Includes attributes, which makes long histories much larger.
  attributes: Schema.optional(Schema.Boolean),
  // Also lists changes to attributes only, for entities whose attribute
  // changes Home Assistant treats as insignificant.
  all_changes: Schema.optional(Schema.Boolean),
  limit,
});

/** A request for entities' states between two times. */
export type HistoryRequest = typeof HistoryRequest.Type;

/** Schema for each entity's states, noting any cut at the limit. */
export const HistoryResult = Schema.Struct({
  // Set when older states were left out at the limit. `complete_from` has the
  // time of the first state kept, for each entity that was cut.
  truncated: Schema.optionalKey(
    Schema.Struct({
      limit: Schema.Int,
      complete_from: Schema.Record(Schema.String, Schema.String),
    }),
  ),
  states: History,
});

/** Each entity's states, noting any cut at the limit. */
export type HistoryResult = typeof HistoryResult.Type;

// Logbook entries for the target's entities and devices, or every entry
// without a target.
const logbookFields = {
  target: Schema.optional(Target),
  domain: Schema.optional(Schema.String),
};

/**
 * Schema for logbook entries between two ISO times, up to now when `end_time`
 * is left out. Without a target, every entry is read.
 */
export const LogbookRequest = Schema.Struct({
  ...logbookFields,
  start_time: Schema.String,
  end_time: Schema.optional(Schema.String),
  limit,
});

/** A request for logbook entries between two times. */
export type LogbookRequest = typeof LogbookRequest.Type;

/** Schema for logbook entries, noting any cut at the limit. */
export const LogbookResult = Schema.Struct({
  // Set when older entries were left out at the limit, with the time of the
  // first entry kept.
  truncated: Schema.optionalKey(
    Schema.Struct({ limit: Schema.Int, complete_from: Schema.String }),
  ),
  // Oldest first.
  entries: Schema.Array(LogbookEntry),
});

/** Logbook entries, noting any cut at the limit. */
export type LogbookResult = typeof LogbookResult.Type;

/** Schema for watching new logbook entries as they happen. */
export const WatchLogbookRequest = Schema.Struct(logbookFields);

/** A request to watch new logbook entries. */
export type WatchLogbookRequest = typeof WatchLogbookRequest.Type;
