import { Schema } from "effect";
import { History, LogbookEntry, Target } from "@timmo001/effect-ha";

// How many of the newest items to keep; 1000 when left out.
const limit = Schema.optional(Schema.Int.check(Schema.isGreaterThan(0)));

// Each entity's states between two ISO times; up to now when `end_time` is
// left out. The target and `domain` work as in `TargetRequest`, and the limit
// is for each entity.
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

export type HistoryRequest = typeof HistoryRequest.Type;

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

export type HistoryResult = typeof HistoryResult.Type;

// Logbook entries for the target's entities and devices, or every entry
// without a target.
const logbookFields = {
  target: Schema.optional(Target),
  domain: Schema.optional(Schema.String),
};

// Logbook entries between two ISO times; up to now when `end_time` is left
// out.
export const LogbookRequest = Schema.Struct({
  ...logbookFields,
  start_time: Schema.String,
  end_time: Schema.optional(Schema.String),
  limit,
});

export type LogbookRequest = typeof LogbookRequest.Type;

export const LogbookResult = Schema.Struct({
  // Set when older entries were left out at the limit, with the time of the
  // first entry kept.
  truncated: Schema.optionalKey(
    Schema.Struct({ limit: Schema.Int, complete_from: Schema.String }),
  ),
  // Oldest first.
  entries: Schema.Array(LogbookEntry),
});

export type LogbookResult = typeof LogbookResult.Type;

// New logbook entries as they happen.
export const WatchLogbookRequest = Schema.Struct(logbookFields);

export type WatchLogbookRequest = typeof WatchLogbookRequest.Type;
