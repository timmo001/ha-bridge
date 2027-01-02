import { Clock, DateTime, Effect, Option, Schema } from "effect";
import {
  HomeAssistantError,
  type HomeAssistantSession,
} from "@timmo001/effect-ha";

// How many states of an entity, or logbook entries, an answer keeps unless
// asked for another number.
export const defaultLimit = 1000;

const day = 24 * 60 * 60;

// The longest a piece gets after a reply with rows, and after one with none at
// all. The second has an end too, so a target that was busy long ago doesn't
// come back as one huge reply.
const longestSpan = day;

const longestEmptySpan = 30 * day;

// A piece grows after a reply with fewer items than this, and shrinks after
// one with more than `manyItems`, so quiet times take few requests and busy
// ones keep small replies.
const fewItems = 250;

const manyItems = 2000;

const isoSeconds = (seconds: number) => new Date(seconds * 1000).toISOString();

const timePattern =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

// Reads a time as Home Assistant does: one without an offset is in Home
// Assistant's own time zone.
const parseTime = Effect.fn("HomeAssistant.parseTime")(function* (
  session: HomeAssistantSession,
  field: "start_time" | "end_time",
  value: string,
) {
  const match = timePattern.exec(value.trim());

  const parsed: Option.Option<DateTime.DateTime> =
    match === null
      ? Option.none()
      : match[1] === undefined
        ? DateTime.makeZoned(`${match[0]}Z`, {
            timeZone: (yield* session.getConfig).time_zone,
            adjustForTimeZone: true,
          })
        : DateTime.make(match[0]);

  if (Option.isNone(parsed)) {
    return yield* new HomeAssistantError({
      message: `Invalid ${field}: use an ISO time such as 2026-10-01T09:30:00+01:00`,
    });
  }

  return DateTime.toEpochMillis(parsed.value);
});

export const Piece = Schema.Struct({
  // Keep only items from this ISO time on; empty for the oldest piece, which
  // keeps them all. Joins are whole seconds, so ISO times compare exactly.
  from: Schema.String,
  // What to ask Home Assistant for. It starts before `from`, because Home
  // Assistant leaves out both ends of a range.
  start_time: Schema.String,
  end_time: Schema.UndefinedOr(Schema.String),
});

export type Piece = typeof Piece.Type;

export const PieceReply = <Item extends Schema.Constraint>(item: Item) =>
  Schema.Struct({
    // Oldest first, and only those from the piece's start on.
    items: Schema.Array(item),
    // How many rows Home Assistant sent, with those left out of `items`.
    rows: Schema.Number,
    // Whether there can be anything before the piece.
    older: Schema.Boolean,
  });

export type PieceReply<A> = ReturnType<
  typeof PieceReply<Schema.Schema<A>>
>["Type"];

export const Newest = <Item extends Schema.Constraint>(item: Item) =>
  Schema.Struct({
    items: Schema.Array(item),
    // Set when older items were left out: the time from which none is missing.
    completeFrom: Schema.UndefinedOr(Schema.String),
  });

export type Newest<A> = ReturnType<typeof Newest<Schema.Schema<A>>>["Type"];

// Reads a range in pieces, one request after another. It starts with the
// newest and stops once it has more than the limit, so what the answer would
// drop is never asked for. Any piece failing fails the whole read.
export const readNewest = Effect.fn("HomeAssistant.readNewest")(function* <
  A,
  E,
  R,
>(
  session: HomeAssistantSession,
  request: {
    readonly start_time: string;
    readonly end_time?: string | undefined;
    readonly limit?: number | undefined;
  },
  options: {
    // The newest piece's length in seconds.
    readonly firstSpan: number;
    // How many seconds before its first item a piece starts, at least 1.
    readonly lead: number;
    readonly timeOf: (item: A) => string;
    readonly read: (piece: Piece) => Effect.Effect<PieceReply<A>, E, R>;
  },
) {
  const limit = request.limit ?? defaultLimit;
  const start = yield* parseTime(session, "start_time", request.start_time);
  const now = yield* Clock.currentTimeMillis;

  const end =
    request.end_time === undefined
      ? now
      : Math.min(yield* parseTime(session, "end_time", request.end_time), now);

  const replies: Array<ReadonlyArray<A>> = [];
  let count = 0;
  let span = options.firstSpan;
  let join = Math.floor(end / 1000);
  let endTime = request.end_time;
  let older = true;

  while (older && count <= limit) {
    join -= span;

    const oldest = join * 1000 <= start;
    const from = oldest ? "" : isoSeconds(join);

    const reply = yield* options.read({
      from,
      start_time:
        (join - options.lead) * 1000 <= start
          ? request.start_time
          : isoSeconds(join - options.lead),
      end_time: endTime,
    });

    replies.push(reply.items);
    count += reply.items.length;
    older = !oldest && reply.older;
    endTime = from;

    if (reply.items.length < fewItems) {
      span *= 2;
    } else if (reply.items.length > manyItems) {
      span = Math.ceil(span / 2);
    }

    span = Math.min(span, reply.rows === 0 ? longestEmptySpan : longestSpan);
  }

  const items = replies.reverse().flat();
  const timeAt = (index: number) => options.timeOf(items[index]);
  let first = Math.max(items.length - limit, 0);

  // Items sharing the oldest kept time stay together, so nothing from that
  // time on is missing.
  while (first > 0 && timeAt(first - 1) === timeAt(first)) {
    first -= 1;
  }

  return {
    items: items.slice(first),
    completeFrom:
      count > limit && (first > 0 || older) ? timeAt(first) : undefined,
  } satisfies Newest<A>;
});
