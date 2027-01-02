import {
  AreaRegistry,
  DeviceRegistry,
  type EntityNamer,
  EntityRegistryDisplay,
  FloorRegistry,
  LabelRegistry,
} from "@timmo001/effect-ha";
import { Predicate, Schema } from "effect";

const Namer = Schema.declare((value): value is EntityNamer =>
  Predicate.hasProperty(value, "entityNames"),
);

// The registries the bridge caches. Each is undefined until it loads, and
// keeps its last value when a refresh fails.
export const Registries = Schema.Struct({
  entities: Schema.UndefinedOr(EntityRegistryDisplay),
  devices: Schema.UndefinedOr(DeviceRegistry),
  areas: Schema.UndefinedOr(AreaRegistry),
  floors: Schema.UndefinedOr(FloorRegistry),
  labels: Schema.UndefinedOr(LabelRegistry),
  // Built from the entity and device registries when both are loaded.
  namer: Schema.UndefinedOr(Namer),
});

export type Registries = typeof Registries.Type;

export const emptyRegistries: Registries = {
  entities: undefined,
  devices: undefined,
  areas: undefined,
  floors: undefined,
  labels: undefined,
  namer: undefined,
};

export const unavailableRegistries = (registries: Registries): Array<string> =>
  (
    [
      ["entity_registry", registries.entities],
      ["device_registry", registries.devices],
      ["area_registry", registries.areas],
      ["floor_registry", registries.floors],
      ["label_registry", registries.labels],
    ] as const
  ).flatMap(([name, value]) => (value === undefined ? [name] : []));
