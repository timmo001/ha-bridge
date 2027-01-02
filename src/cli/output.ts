import { Predicate, Schema } from "effect";
import {
  numberAttribute,
  stateWithUnit,
  stringAttribute,
  type EntityState,
} from "@timmo001/effect-ha";
import type { SearchMatch } from "@timmo001/effect-ha-bridge";
import type { CommandMatch } from "../search/commands.js";

export const EntityBarOptions = Schema.Struct({
  icon: Schema.String,
  text: Schema.String,
  textOn: Schema.String,
  textOff: Schema.String,
  tooltip: Schema.String,
  tooltipOn: Schema.String,
  tooltipOff: Schema.String,
  className: Schema.String,
  classOn: Schema.String,
  classOff: Schema.String,
  onStates: Schema.Array(Schema.String),
});

export type EntityBarOptions = typeof EntityBarOptions.Type;

const BarPayload = Schema.Struct({
  text: Schema.String,
  tooltip: Schema.String,
  className: Schema.String,
  name: Schema.String,
});

type BarPayload = typeof BarPayload.Type;

// Keys stay in the order Go Automate's sorted map output used, so bar
// consumers see the same lines.
export const encodeBar = ({ text, tooltip, className, name }: BarPayload) =>
  JSON.stringify(
    name === ""
      ? { class: className, text, tooltip }
      : { class: className, name, text, tooltip },
  );

const appendBarText = (baseText: string, label: string) => {
  if (label === "") {
    return baseText;
  }

  return baseText === "" ? label : `${baseText} ${label}`;
};

// Field paths and templates read the state plus these derived values.
const fieldSource = (state: EntityState, name: string): Schema.Json => ({
  ...state,
  name,
  unit: stringAttribute(state, "unit_of_measurement") ?? "",
  state_with_unit: stateWithUnit(state),
});

const isJsonArray = Schema.is(Schema.Array(Schema.Json));

const isJsonObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

const fieldStep = (
  value: Schema.Json | undefined,
  key: string,
): Schema.Json | undefined => {
  if (isJsonArray(value)) {
    return /^\d+$/.test(key) ? value[Number(key)] : undefined;
  }

  return isJsonObject(value) && Object.hasOwn(value, key)
    ? value[key]
    : undefined;
};

// Dotted path such as attributes.hs_color.0; number parts index lists.
const fieldValue = (source: Schema.Json, path: string) =>
  path.split(".").reduce(fieldStep, source);

const fieldText = (value: Schema.Json | undefined) =>
  Predicate.isString(value)
    ? value
    : Predicate.isNullish(value)
      ? ""
      : JSON.stringify(value);

const renderTemplate = (template: string, source: Schema.Json) =>
  template.replaceAll(/\{([^{}]+)\}/g, (_, path: string) =>
    fieldText(fieldValue(source, path)),
  );

// One field's raw text, with objects and lists as JSON.
export const entityField = (state: EntityState, name: string, path: string) =>
  fieldText(fieldValue(fieldSource(state, name), path));

// Every requested path, with null for missing ones so each key is present.
export const entityFieldValues = (
  state: EntityState,
  name: string,
  paths: ReadonlyArray<string>,
): Record<string, Schema.Json> => {
  const source = fieldSource(state, name);

  return Object.fromEntries(
    paths.map((path) => [path, fieldValue(source, path) ?? null]),
  );
};

// The paths with nothing at them, as opposed to a null value.
export const missingEntityFields = (
  state: EntityState,
  name: string,
  paths: ReadonlyArray<string>,
) => {
  const source = fieldSource(state, name);

  return paths.filter((path) => fieldValue(source, path) === undefined);
};

// Why a path found nothing, with a hint for paths that start a level too
// high, such as state.attributes.brightness.
export const missingFieldMessage = (entityId: string, path: string) => {
  const hint = path.startsWith("state.")
    ? `; paths start from the state object, so try ${path.slice("state.".length)}`
    : "";

  return `${entityId} has nothing at ${path}, so it prints as empty or null${hint}`;
};

// A set flag wins even when its template renders empty.
export const entityBar = (
  state: EntityState,
  name: string,
  options: EntityBarOptions,
) => {
  const source = fieldSource(state, name);
  const render = (template: string) => renderTemplate(template, source);

  const pick = (template: string, fallback: string) =>
    template === "" ? fallback : render(template);

  const on = (
    options.onStates.length === 0 ? ["on"] : options.onStates
  ).includes(state.state);

  const text = appendBarText(
    pick(options.icon || options.text, stateWithUnit(state)),
    render(on ? options.textOn : options.textOff),
  );

  return encodeBar({
    text,
    tooltip: pick(
      (on ? options.tooltipOn : options.tooltipOff) || options.tooltip,
      stateWithUnit(state),
    ),
    className: pick(
      (on ? options.classOn : options.classOff) || options.className,
      state.state,
    ),
    name,
  });
};

const fanModeLabels = new Map([
  ["1", "Low"],
  ["2", "High"],
]);

export const climateStateText = (state: EntityState) => {
  if (state.state === "unavailable") {
    return "unavailable";
  }

  const parts = [state.state === "cool" ? "Cool" : state.state];
  const fanMode = stringAttribute(state, "fan_mode") ?? "";
  const fanLabel = fanModeLabels.get(fanMode) ?? fanMode;

  if (fanLabel !== "") {
    parts.push(fanLabel);
  }

  const temperature = numberAttribute(state, "temperature");

  if (temperature !== undefined) {
    parts.push(`${temperature} °C`);
  }

  return parts.join(" • ");
};

export const coverStateText = (state: EntityState) => {
  if (state.state === "unavailable") {
    return "unavailable";
  }

  const tiltPosition = numberAttribute(state, "current_tilt_position");

  return tiltPosition === undefined
    ? state.state
    : `${state.state} • ${tiltPosition}%`;
};

export const stateTextBar = (
  state: EntityState,
  name: string,
  toText: (state: EntityState) => string,
) => {
  const text = toText(state);

  return encodeBar({ text, tooltip: text, className: state.state, name });
};

// Tab-separated kind, ID, name and context, one result per line.
export const searchLine = (result: SearchMatch | CommandMatch) => {
  const columns =
    result.kind === "command"
      ? [
          `ha-bridge ${result.id}`,
          result.description,
          result.alias === undefined ? "" : `ha-bridge ${result.alias}`,
        ]
      : [
          result.id,
          result.name,
          [
            result.kind === "device" ? result.parentDevice : undefined,
            result.area,
            result.floor,
          ]
            .filter((part) => part !== undefined)
            .join(", "),
        ];

  return [result.kind, ...columns].join("\t").trimEnd();
};

// A line per entity, its ID first. In a terminal the IDs are padded so that
// what follows lines up; elsewhere a tab follows each ID, for scripts.
export const entityLines = (
  rows: ReadonlyArray<readonly [entityId: string, line: string]>,
  terminal: boolean,
) => {
  const width = rows.reduce(
    (max, [entityId]) => Math.max(max, entityId.length),
    0,
  );

  return rows.map(([entityId, line]) =>
    terminal
      ? `${entityId.padEnd(width)}  ${line}`.trimEnd()
      : `${entityId}\t${line}`,
  );
};

// Text results print as they are; numbers, lists and objects as JSON.
export const templateText = (result: Schema.Json) =>
  Predicate.isString(result) ? result : JSON.stringify(result);

const TemplateBarFields = Schema.Struct({
  text: Schema.String,
  tooltip: Schema.optionalKey(Schema.String),
  class: Schema.optionalKey(Schema.String),
});

const isTemplateBarFields = Schema.is(TemplateBarFields);

// A result with `text`, and optionally `tooltip` and `class`, sets those;
// any other result is the text.
export const templateBar = (result: Schema.Json) =>
  isTemplateBarFields(result)
    ? encodeBar({
        text: result.text,
        tooltip: result.tooltip ?? "",
        className: result.class ?? "",
        name: "",
      })
    : encodeBar({
        text: templateText(result),
        tooltip: "",
        className: "",
        name: "",
      });
