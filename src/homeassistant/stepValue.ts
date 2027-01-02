import {
  type Action,
  Climate,
  Counter,
  Cover,
  type EntityState,
  Humidifier,
  InputNumber,
  Light,
  MediaPlayer,
  NumberEntity,
  numberAttribute,
  Valve,
  WaterHeater,
} from "@timmo001/effect-ha";
import type { StepSetting } from "@timmo001/effect-ha-bridge";
import { Predicate, Schema } from "effect";

export const Range = Schema.Struct({
  min: Schema.Number,
  max: Schema.Number,
});

export type Range = typeof Range.Type;

// A schema can only check that a value is a function, not what it takes or
// returns.
const func = <F>() =>
  Schema.declare((value): value is F => Predicate.isFunction(value));

export const StepSpec = Schema.Struct({
  // Says what the entity lacks when it has no current value.
  label: Schema.String,
  current: func<(state: EntityState) => number | undefined>(),
  range: func<(state: EntityState) => Range>(),
  // The entity's own step size, when it reports one.
  ownStep: func<(state: EntityState) => number | undefined>(),
  // Used without an own step; `temperature` is 1 in °F and 0.5 otherwise.
  defaultStep: Schema.Union([Schema.Number, Schema.Literal("temperature")]),
  // Sent as a whole number, such as a position or a percentage.
  whole: Schema.Boolean,
  // Still moving towards the value an earlier step set.
  moving: func<(state: EntityState) => boolean>(),
  toAction: func<(entityId: string, value: number) => Action>(),
});

export type StepSpec = typeof StepSpec.Type;

const percent: Range = { min: 0, max: 100 };

const rangeFrom =
  (minName: string, maxName: string, fallback: Range) =>
  (state: EntityState): Range => ({
    min: numberAttribute(state, minName) ?? fallback.min,
    max: numberAttribute(state, maxName) ?? fallback.max,
  });

const unbounded: Range = {
  min: Number.NEGATIVE_INFINITY,
  max: Number.POSITIVE_INFINITY,
};

const attributeValue = (name: string) => (state: EntityState) =>
  numberAttribute(state, name);

const stateValue = (state: EntityState) => {
  const value = state.state.trim() === "" ? Number.NaN : Number(state.state);

  return Number.isFinite(value) ? value : undefined;
};

const ownAttribute = (name: string) => (state: EntityState) => {
  const step = numberAttribute(state, name);

  return step !== undefined && step > 0 ? step : undefined;
};

const never = () => false;

const travelling = (state: EntityState) =>
  state.state === "opening" || state.state === "closing";

const entity = (entityId: string) => ({ entity_id: entityId });

// A light that only turns on and off has no brightness to step.
const dimmable = (state: EntityState) => {
  const modes = state.attributes?.["supported_color_modes"];

  return (
    Array.isArray(modes) &&
    modes.some((mode) => mode !== "onoff" && mode !== "unknown")
  );
};

// In percent. An off light is at 0, and Home Assistant turns a light off at
// 0, so stepping up turns it on.
const lightBrightness = (state: EntityState) => {
  if (!dimmable(state)) {
    return undefined;
  }

  if (state.state === "off") {
    return 0;
  }

  const brightness = numberAttribute(state, "brightness");

  return brightness === undefined ? undefined : (brightness / 255) * 100;
};

export const stepSpecs: Record<StepSetting, StepSpec> = {
  "cover.position": {
    label: "position",
    current: attributeValue("current_position"),
    range: () => percent,
    ownStep: () => undefined,
    defaultStep: 10,
    whole: true,
    moving: travelling,
    toAction: (entityId, value) => Cover.setPosition(entity(entityId), value),
  },
  "cover.tilt_position": {
    label: "tilt position",
    current: attributeValue("current_tilt_position"),
    range: () => percent,
    ownStep: () => undefined,
    defaultStep: 10,
    whole: true,
    moving: travelling,
    toAction: (entityId, value) =>
      Cover.setTiltPosition(entity(entityId), value),
  },
  "valve.position": {
    label: "position",
    current: attributeValue("current_position"),
    range: () => percent,
    ownStep: () => undefined,
    defaultStep: 10,
    whole: true,
    moving: travelling,
    toAction: (entityId, value) => Valve.setPosition(entity(entityId), value),
  },
  "light.brightness": {
    label: "brightness",
    current: lightBrightness,
    range: () => percent,
    ownStep: () => undefined,
    defaultStep: 10,
    whole: true,
    moving: never,
    toAction: (entityId, value) =>
      Light.turnOn(entity(entityId), { brightness_pct: value }),
  },
  "climate.temperature": {
    label: "single target temperature",
    current: attributeValue("temperature"),
    range: rangeFrom("min_temp", "max_temp", unbounded),
    ownStep: ownAttribute("target_temp_step"),
    defaultStep: "temperature",
    whole: false,
    moving: never,
    toAction: (entityId, value) =>
      Climate.setTemperature(entity(entityId), { temperature: value }),
  },
  "climate.humidity": {
    label: "target humidity",
    current: attributeValue("humidity"),
    range: rangeFrom("min_humidity", "max_humidity", percent),
    ownStep: ownAttribute("target_humidity_step"),
    defaultStep: 1,
    whole: true,
    moving: never,
    toAction: (entityId, value) => Climate.setHumidity(entity(entityId), value),
  },
  "humidifier.humidity": {
    label: "target humidity",
    current: attributeValue("humidity"),
    range: rangeFrom("min_humidity", "max_humidity", percent),
    ownStep: ownAttribute("target_humidity_step"),
    defaultStep: 1,
    whole: true,
    moving: never,
    toAction: (entityId, value) =>
      Humidifier.setHumidity(entity(entityId), value),
  },
  "water_heater.temperature": {
    label: "target temperature",
    current: attributeValue("temperature"),
    range: rangeFrom("min_temp", "max_temp", unbounded),
    ownStep: ownAttribute("target_temp_step"),
    defaultStep: "temperature",
    whole: false,
    moving: never,
    toAction: (entityId, value) =>
      WaterHeater.setTemperature(entity(entityId), value),
  },
  "number.value": {
    label: "value",
    current: stateValue,
    range: rangeFrom("min", "max", unbounded),
    ownStep: ownAttribute("step"),
    defaultStep: 1,
    whole: false,
    moving: never,
    toAction: (entityId, value) =>
      NumberEntity.setValue(entity(entityId), value),
  },
  "input_number.value": {
    label: "value",
    current: stateValue,
    range: rangeFrom("min", "max", unbounded),
    ownStep: ownAttribute("step"),
    defaultStep: 1,
    whole: false,
    moving: never,
    toAction: (entityId, value) =>
      InputNumber.setValue(entity(entityId), value),
  },
  "counter.value": {
    label: "count",
    current: stateValue,
    range: rangeFrom("minimum", "maximum", unbounded),
    ownStep: ownAttribute("step"),
    defaultStep: 1,
    whole: true,
    moving: never,
    toAction: (entityId, value) => Counter.setValue(entity(entityId), value),
  },
  "media_player.volume": {
    label: "volume",
    current: attributeValue("volume_level"),
    range: () => ({ min: 0, max: 1 }),
    ownStep: () => undefined,
    defaultStep: 0.1,
    whole: false,
    moving: never,
    toAction: (entityId, value) =>
      MediaPlayer.setVolume(entity(entityId), value),
  },
};

/** How long a step's value is built on, from the last step. */
export const stepMemoryMillis = 5_000;

/** How long it's built on while a cover or valve still reports moving. */
export const movingMemoryMillis = 60_000;

export const Remembered = Schema.Struct({
  value: Schema.Number,
  at: Schema.Number,
  // What the steps that added up to the value reported and set on the way.
  path: Range,
  // The contexts Home Assistant ran those steps in.
  contexts: Schema.ReadonlySet(Schema.String),
  // The context of the state the last of them started from.
  before: Schema.UndefinedOr(Schema.String),
});

export type Remembered = typeof Remembered.Type;

// Whether something other than the remembered steps has set the entity since,
// such as a scene, a script or someone at the wall. The value alone can't
// say: a light or cover reports values in between on its way to the step's.
export const setElsewhere = (
  state: EntityState,
  reported: number | undefined,
  { path, contexts, before }: Remembered,
) => {
  const { context } = state;

  if (
    contexts.size === 0 ||
    context === undefined ||
    contexts.has(context.id)
  ) {
    return false;
  }

  const parent = context.parent_id ?? undefined;
  const user = context.user_id ?? undefined;

  const byAnotherCall =
    context.id !== before &&
    (parent === undefined ? user !== undefined : !contexts.has(parent));

  // Home Assistant stops giving an entity's reports the step's context after
  // 5 seconds, while a slow cover still moves. Nothing then says who set it,
  // so the steps did as long as the value is on their way.
  return (
    byAnotherCall ||
    (reported !== undefined && (reported < path.min || reported > path.max))
  );
};

// Whether a remembered step is still fresh enough to build on: 5 seconds
// normally, or 60 seconds while a cover or valve still reports moving.
export const isFresh = (
  remembered: Remembered,
  now: number,
  moving: boolean,
) => {
  const age = now - remembered.at;

  return age < stepMemoryMillis || (moving && age < movingMemoryMillis);
};

const decimals = (value: number) => {
  const [, fraction = ""] = value.toString().split(".");

  return Math.min(fraction.length, 10);
};

// Rounds away floating point noise, such as 0.1 + 0.2, to the precision of
// the start and the step, then keeps the result within the range.
export const nextValue = (options: {
  readonly start: number;
  readonly step: number;
  readonly direction: "increase" | "decrease";
  readonly range: Range;
  readonly whole: boolean;
}) => {
  const { start, step, direction, range, whole } = options;
  const raw = direction === "increase" ? start + step : start - step;

  const rounded = whole
    ? Math.round(raw)
    : Number(raw.toFixed(Math.max(decimals(start), decimals(step))));

  return Math.min(range.max, Math.max(range.min, rounded));
};
