import { Schema } from "effect";

// Mirrors the Home Assistant frontend computeEntityName / formatEntityName
// model from the entity naming migration (home-assistant/epics#44).
const separator = " ";

const stripSuffixes = [" ", ": ", " - "];

const OptionalString = Schema.optionalKey(Schema.NullOr(Schema.String));

/**
 * Schema for `config/entity_registry/list_for_display`, which uses compact
 * keys: `ei` entity ID, `di` device ID, `ai` area ID and `en` name. Disabled
 * entities are left out.
 */
export const EntityRegistryDisplay = Schema.Struct({
  entities: Schema.Array(
    Schema.Struct({
      ei: Schema.String,
      di: OptionalString,
      ai: OptionalString,
      en: OptionalString,
    }),
  ),
});

/**
 * Schema for the device registry list. Child devices (Home Assistant 2026.9+)
 * come back stripped, with `parent_device_id` set.
 */
export const DeviceRegistry = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    name: OptionalString,
    name_by_user: OptionalString,
    area_id: OptionalString,
    parent_device_id: OptionalString,
    disabled_by: OptionalString,
    manufacturer: OptionalString,
    model: OptionalString,
  }),
);

/** The device's user-set name, else its own, else an empty string. */
export const deviceName = (device: {
  readonly name?: string | null;
  readonly name_by_user?: string | null;
}): string => device.name_by_user?.trim() || device.name?.trim() || "";

// A Map that its readers can't change.
const readonlyMap = <Key, Value>(
  entries: ReadonlyArray<readonly [Key, Value]>,
): ReadonlyMap<Key, Value> => new Map(entries);

/** Builds a namer from the entity and device registries. */
export const entityNamerFrom = (
  display: typeof EntityRegistryDisplay.Type,
  devices: typeof DeviceRegistry.Type,
) =>
  ({
    entityNames: readonlyMap(
      display.entities.map((entry) => [
        entry.ei,
        {
          deviceId: entry.di ?? "",
          areaId: entry.ai ?? "",
          name: entry.en ?? "",
        } as const,
      ]),
    ),
    deviceNames: readonlyMap(
      devices.map((device) => [device.id, deviceName(device)]),
    ),
    /** Child device ID to parent device ID. */
    parentDeviceIds: readonlyMap(
      devices.flatMap((device) =>
        device.parent_device_id ? [[device.id, device.parent_device_id]] : [],
      ),
    ),
    /** Device ID to its own area, when it has one. */
    deviceAreaIds: readonlyMap(
      devices.flatMap((device) =>
        device.area_id ? [[device.id, device.area_id]] : [],
      ),
    ),
  }) as const;

/** The registry lookups used to name entities. */
export type EntityNamer = ReturnType<typeof entityNamerFrom>;

const capitalizeFirst = (value: string): string => {
  const characters = Array.from(value);

  if (characters.length === 0) {
    return value;
  }

  const upper = Array.from(characters[0].toUpperCase())[0];

  return upper + characters.slice(1).join("");
};

/**
 * Removes a device or area name from the start of an entity name, as
 * dashboards do. Returns an empty string when there is nothing to remove or
 * nothing would be left.
 */
export const stripPrefixFromEntityName = (
  entityName: string,
  prefix: string,
): string => {
  const lowerName = entityName.toLowerCase();

  for (const suffix of stripSuffixes) {
    const prefixWithSuffix = prefix.toLowerCase() + suffix;

    if (!lowerName.startsWith(prefixWithSuffix)) {
      continue;
    }

    const newName = entityName.slice(prefixWithSuffix.length);

    if (newName === "") {
      continue;
    }

    // Keep the casing when the first word already has an upper-case letter,
    // for example a brand name.
    const space = newName.indexOf(" ");
    const firstWord = space >= 0 ? newName.slice(0, space) : "";

    return firstWord.toLowerCase() === firstWord
      ? capitalizeFirst(newName)
      : newName;
  }

  return "";
};

/**
 * Schema for an entity's name parts. `entity` is undefined when the entity is
 * named after its device.
 */
export const EntityNameParts = Schema.Struct({
  entity: Schema.UndefinedOr(Schema.String),
  device: Schema.UndefinedOr(Schema.String),
  parentDevice: Schema.UndefinedOr(Schema.String),
});

/** An entity's name parts. */
export type EntityNameParts = typeof EntityNameParts.Type;

/**
 * Gets every name part, including ones a dashboard leaves out. Undefined when
 * the entity is not in the registry. `displayName` decides which parts to
 * show.
 */
export const entityNameParts = (
  namer: EntityNamer | undefined,
  entityId: string,
): EntityNameParts | undefined => {
  const entry = namer?.entityNames.get(entityId);

  if (namer === undefined || entry === undefined) {
    return undefined;
  }

  const device = namer.deviceNames.get(entry.deviceId);

  if (device === undefined) {
    return {
      entity: entry.name.trim() || undefined,
      device: undefined,
      parentDevice: undefined,
    };
  }

  const parentId = namer.parentDeviceIds.get(entry.deviceId);

  const parentDevice =
    parentId === undefined ? undefined : namer.deviceNames.get(parentId);

  const entity = entry.name.trim();

  return {
    // A name that only repeats the device is the device's name.
    entity: entity === "" || entity === device ? undefined : entity,
    device: device || undefined,
    parentDevice: parentDevice || undefined,
  };
};

// Home Assistant 2026.11 dashboards follow `next_name_part`. An entity with
// its own area is named on its own. Otherwise the device name comes first,
// and a child device without its own area also starts with its parent. An
// entity with no name of its own still uses the device name.
const shownParts = (
  namer: EntityNamer,
  entityId: string,
  parts: EntityNameParts,
) => {
  const entry = namer.entityNames.get(entityId);

  if (entry === undefined) {
    return [parts.parentDevice, parts.device, parts.entity];
  }

  const linksToDevice = entry.areaId === "" && entry.deviceId !== "";
  const includeDevice = linksToDevice || parts.entity === undefined;

  const includeParent =
    linksToDevice &&
    !namer.deviceAreaIds.has(entry.deviceId) &&
    namer.parentDeviceIds.has(entry.deviceId);

  const entity =
    includeDevice && parts.entity !== undefined && parts.device !== undefined
      ? stripPrefixFromEntityName(parts.entity, parts.device) || parts.entity
      : parts.entity;

  return [
    includeParent ? parts.parentDevice : undefined,
    includeDevice ? parts.device : undefined,
    entity,
  ];
};

/** The name Home Assistant dashboards show by default. */
export const displayName = (
  namer: EntityNamer | undefined,
  entityId: string,
  fallback: string,
): string => {
  const parts = entityNameParts(namer, entityId);

  if (parts === undefined || namer === undefined) {
    return fallback;
  }

  return (
    shownParts(namer, entityId, parts)
      .filter((part) => part !== undefined)
      .join(separator) || fallback
  );
};
