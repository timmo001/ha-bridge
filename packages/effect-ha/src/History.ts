import { Effect, Schema } from "effect";
import { HomeAssistantError } from "./HomeAssistantError.js";

// Home Assistant sends times as seconds since the epoch.
const isoTime = (seconds: number) => new Date(seconds * 1000).toISOString();

// A state from `history/history_during_period`, in its compressed form.
// `lc` is left out when it equals `lu`, and `s` is null from when the entity
// was removed.
const CompressedState = Schema.Struct({
  s: Schema.NullOr(Schema.String),
  a: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  lc: Schema.optionalKey(Schema.Finite),
  lu: Schema.Finite,
});

const decodeHistory = Schema.decodeUnknownEffect(
  Schema.Record(Schema.String, Schema.Array(CompressedState)),
);

/** Schema for a state an entity had, with ISO times. */
export const HistoryState = Schema.Struct({
  state: Schema.String,
  // Left out unless they were asked for.
  attributes: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  last_changed: Schema.String,
  last_updated: Schema.String,
});

/** A state an entity had. */
export type HistoryState = typeof HistoryState.Type;

/** Schema for each entity's states, oldest first, keyed by entity ID. */
export const History = Schema.Record(Schema.String, Schema.Array(HistoryState));

/** Each entity's states, keyed by entity ID. */
export type History = typeof History.Type;

/**
 * Schema for a state as Home Assistant recorded it, null from when the entity
 * was removed.
 */
export const RecordedState = Schema.Struct({
  ...HistoryState.fields,
  state: Schema.NullOr(Schema.String),
});

/** A state as Home Assistant recorded it. */
export type RecordedState = typeof RecordedState.Type;

/** Reads a `history/history_during_period` result. */
export const historyFrom = (result: Schema.Json | null) =>
  decodeHistory(result).pipe(
    Effect.map((history): Record<string, ReadonlyArray<RecordedState>> =>
      Object.fromEntries(
        Object.entries(history).map(([entityId, states]) => [
          entityId,
          states.map((state) => ({
            state: state.s,
            attributes: state.a,
            last_changed: isoTime(state.lc ?? state.lu),
            last_updated: isoTime(state.lu),
          })),
        ]),
      ),
    ),
    Effect.mapError(
      (error) =>
        new HomeAssistantError({ message: `decode history: ${error.message}` }),
    ),
  );

const LogbookFields = {
  entity_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  name: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  domain: Schema.optionalKey(Schema.String),
  icon: Schema.optionalKey(Schema.String),
  // What caused the entry, such as an automation's trigger.
  source: Schema.optionalKey(Schema.NullOr(Schema.String)),
  context_id: Schema.optionalKey(Schema.String),
  context_user_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  context_event_type: Schema.optionalKey(Schema.String),
  context_domain: Schema.optionalKey(Schema.String),
  context_service: Schema.optionalKey(Schema.String),
  context_entity_id: Schema.optionalKey(Schema.String),
  context_entity_id_name: Schema.optionalKey(Schema.String),
  context_name: Schema.optionalKey(Schema.String),
  context_message: Schema.optionalKey(Schema.String),
  context_state: Schema.optionalKey(Schema.String),
  context_source: Schema.optionalKey(Schema.NullOr(Schema.String)),
};

const WireLogbookEntry = Schema.Struct({
  when: Schema.Finite,
  ...LogbookFields,
});

/** Schema for a logbook entry, with `when` as an ISO time. */
export const LogbookEntry = Schema.Struct({
  when: Schema.String,
  ...LogbookFields,
});

/** A logbook entry. */
export type LogbookEntry = typeof LogbookEntry.Type;

const toLogbookEntry = (entry: typeof WireLogbookEntry.Type): LogbookEntry => ({
  ...entry,
  when: isoTime(entry.when),
});

const decodeLogbook = Schema.decodeUnknownEffect(
  Schema.Array(WireLogbookEntry),
);

const decodeLogbookEvent = Schema.decodeUnknownEffect(
  Schema.Struct({
    events: Schema.Array(WireLogbookEntry),
    // Only batches of past entries have a range; live ones don't.
    start_time: Schema.optionalKey(Schema.Finite),
    // Set on every historical chunk except the last. The last chunk can
    // arrive after live entries have already started.
    partial: Schema.optionalKey(Schema.Boolean),
  }),
);

const logbookError = (error: Schema.SchemaError) =>
  new HomeAssistantError({ message: `decode logbook: ${error.message}` });

/** Reads a `logbook/get_events` result. */
export const logbookFrom = (result: Schema.Json | null) =>
  decodeLogbook(result).pipe(
    Effect.map((entries) => entries.map(toLogbookEntry)),
    Effect.mapError(logbookError),
  );

/**
 * Reads a `logbook/event_stream` event: its entries, whether they are past
 * entries, and where a historical chunk starts. A query longer than a day is
 * split, and the newest day is sent before the older remainder.
 */
export const logbookEventFrom = (event: Schema.Json) =>
  decodeLogbookEvent(event).pipe(
    Effect.map(({ events, start_time, partial }) => ({
      past: start_time !== undefined,
      partial: partial === true,
      startTime:
        start_time === undefined ? undefined : Math.round(start_time * 1000),
      entries: events.map(toLogbookEntry),
    })),
    Effect.mapError(logbookError),
  );
