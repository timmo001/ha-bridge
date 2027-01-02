/**
 * A Home Assistant for the model test: its WebSocket API on a local port, with
 * one cover, one number, and a script for each way of taking itself down. It
 * holds actions that move something until told to answer, and only notes when
 * one would have taken it down.
 */
import { Predicate, Schema } from "effect";
import type { ServerWebSocket } from "bun";

type Json = Schema.Json;

const Fields = Schema.Record(Schema.String, Schema.Json);

const isObject = Schema.is(Fields);

/** A command from the bridge, as far as this reads it. */
const Message = Schema.Struct({
  type: Schema.String,
  id: Schema.optionalKey(Schema.Finite),
  entity_id: Schema.optionalKey(Schema.String),
  entity_ids: Schema.optionalKey(Schema.Array(Schema.String)),
  event_type: Schema.optionalKey(Schema.String),
  domain: Schema.optionalKey(Schema.String),
  service: Schema.optionalKey(Schema.String),
  service_data: Schema.optionalKey(Fields),
  target: Schema.optionalKey(Fields),
  variables: Schema.optionalKey(Fields),
});

type Message = typeof Message.Type;

const decodeMessage = Schema.decodeUnknownSync(Schema.fromJsonString(Message));

export const movable = ["cover.kitchen", "number.desk"] as const;

export type Movable = (typeof movable)[number];

const isMovable = Schema.is(Schema.Literals(movable));

export const doings = ["restart", "button", "update", "lights"] as const;

export type Doing = (typeof doings)[number];

export const nestings = ["plain", "choose", "repeat", "service"] as const;

export type Nesting = (typeof nestings)[number];

const restartButton = "button.home_assistant_restart";

const coreUpdate = "update.home_assistant_core_update";

/** A step of a script, or the action an agent calls for the same. */
export const Step = Schema.Record(Schema.String, Schema.Json);

export type Step = typeof Step.Type;

const ActionStep = Schema.StructWithRest(
  Schema.Struct({ action: Schema.String }),
  [Step],
);

type ActionStep = typeof ActionStep.Type;

export const actionFor: Record<Doing, ActionStep> = {
  restart: { action: "homeassistant.restart" },
  button: { action: "button.press", target: { entity_id: restartButton } },
  update: { action: "update.install", target: { entity_id: coreUpdate } },
  lights: { action: "light.turn_off", target: { entity_id: "light.hall" } },
};

const stepFor = (doing: Doing, nesting: Nesting): Step => {
  const step = actionFor[doing];

  switch (nesting) {
    case "plain":
      return step;
    case "service": {
      const { action, ...rest } = step;

      return { service: action, ...rest };
    }

    case "choose":
      return { choose: [{ conditions: "{{ true }}", sequence: [step] }] };
    case "repeat":
      return { repeat: { count: 1, sequence: [step] } };
  }
};

/** The ID a script was made with, which its action keeps. */
export const scriptId = (doing: Doing, nesting: Nesting) =>
  `${doing}_${nesting}`;

/** The script's entity since it was renamed. */
export const scriptEntity = (doing: Doing, nesting: Nesting) =>
  `script.renamed_${doing}_${nesting}`;

const Script = Schema.Struct({
  id: Schema.Json,
  sequence: Schema.Array(Step),
});

type Script = typeof Script.Type;

const scripts = new Map<string, Script>([
  ...doings.flatMap((doing) =>
    nestings.flatMap((nesting): ReadonlyArray<[string, Script]> => [
      [
        scriptEntity(doing, nesting),
        { id: scriptId(doing, nesting), sequence: [stepFor(doing, nesting)] },
      ],
      // Another script took the name, and does nothing of note.
      [
        `script.${scriptId(doing, nesting)}`,
        {
          id: `other_${doing}_${nesting}`,
          sequence: [stepFor("lights", "plain")],
        },
      ],
    ]),
  ),
  ["script.long", { id: "long", sequence: [] }],
  // Home Assistant also loads scripts whose ID isn't text.
  ["script.numbered", { id: 1234, sequence: [] }],
]);

/** What a template reads of an entity. */
type Facts = {
  readonly integration: string;
  readonly device_class: string | null;
  readonly identifiers: ReadonlyArray<ReadonlyArray<string>>;
};

const facts = new Map<string, Facts>([
  [
    restartButton,
    {
      integration: "spook",
      device_class: "restart",
      identifiers: [["spook", "homeassistant"]],
    },
  ],
  [
    coreUpdate,
    {
      integration: "hassio",
      device_class: null,
      identifiers: [["hassio", "core"]],
    },
  ],
]);

type State = {
  readonly entity_id: string;
  readonly state: string;
  readonly attributes: Readonly<Record<string, number>>;
};

const entityIds = (...sources: ReadonlyArray<Json | undefined>) =>
  sources.flatMap((source) => {
    const ids = isObject(source) ? source["entity_id"] : undefined;

    return (Array.isArray(ids) ? ids : [ids]).filter(Predicate.isString);
  });

/** An action Home Assistant has started and not finished. */
const Running = Schema.Struct({
  action: Schema.String,
  /** The caller's number for it, when it gave one. */
  call: Schema.UndefinedOr(Schema.Json),
  // A schema can only check that it's a function.
  finish: Schema.declare((value): value is () => void =>
    Predicate.isFunction(value),
  ),
});

type Running = typeof Running.Type;

export class HomeAssistantStandIn {
  readonly values: Record<Movable, number> = {
    "cover.kitchen": 50,
    "number.desk": 50,
  };

  readonly running = new Map<number, Running>();

  /** What took it down, which a real one wouldn't have come back from. */
  readonly takenDownBy: Array<string> = [];

  /** The call number of each notification and long script it was asked for. */
  readonly asked: Array<number> = [];

  private nextRunning = 1;

  private readonly stateSubscriptions = new Map<
    ServerWebSocket<unknown>,
    number
  >();

  private readonly server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request, server) =>
      server.upgrade(request)
        ? undefined
        : new Response("Not found", { status: 404 }),
    websocket: {
      open: (socket) => {
        socket.send(JSON.stringify({ type: "auth_required" }));
      },
      message: (socket, text) => {
        this.receive(socket, decodeMessage(text.toString()));
      },
      close: (socket) => {
        this.stateSubscriptions.delete(socket);
      },
    },
  });

  readonly url = `http://127.0.0.1:${this.server.port}`;

  /** Lets a running action finish; one already finished is left alone. */
  finish(id: number) {
    const running = this.running.get(id);

    this.running.delete(id);
    running?.finish();
  }

  async close() {
    await this.server.stop(true);
  }

  private state(entityId: Movable): State {
    const value = this.values[entityId];

    return entityId === "cover.kitchen"
      ? {
          entity_id: entityId,
          state: value === 0 ? "closed" : "open",
          attributes: { current_position: value },
        }
      : {
          entity_id: entityId,
          state: String(value),
          attributes: { min: 0, max: 100, step: 10 },
        };
  }

  private receive(socket: ServerWebSocket<unknown>, message: Message) {
    if (message.type === "auth") {
      socket.send(JSON.stringify({ type: "auth_ok" }));

      return;
    }

    const id = message.id ?? 0;

    const reply = (result: Json) => {
      socket.send(
        JSON.stringify({ id, type: "result", success: true, result }),
      );
    };

    const refuse = (code: string, text: string) => {
      socket.send(
        JSON.stringify({
          id,
          type: "result",
          success: false,
          error: { code, message: text },
        }),
      );
    };

    switch (message.type) {
      case "subscribe_events":
        if (message.event_type === "state_changed") {
          this.stateSubscriptions.set(socket, id);
        }

        return reply(null);
      case "get_states":
        return reply(movable.map((entityId) => this.state(entityId)));
      case "get_config":
        return reply({
          location_name: "Home",
          time_zone: "UTC",
          language: "en",
          country: null,
          currency: "USD",
          version: "2026.12.0",
          unit_system: { temperature: "°C" },
        });
      case "auth/current_user":
        return reply({
          id: "user",
          name: "Bridge",
          is_owner: false,
          is_admin: true,
        });
      case "config/entity_registry/list_for_display":
        return reply({ entities: [] });
      case "config/device_registry/list":
      case "config/area_registry/list":
      case "config/floor_registry/list":
      case "config/label_registry/list":
        return reply([]);
      case "extract_from_target":
        return reply({
          referenced_entities: entityIds(message.target),
          referenced_devices: [],
          referenced_areas: [],
          missing_devices: [],
          missing_areas: [],
          missing_floors: [],
          missing_labels: [],
        });
      case "script/config": {
        const script = scripts.get(message.entity_id ?? "");

        return script === undefined
          ? refuse("not_found", "Entity not found")
          : reply({ config: { sequence: script.sequence } });
      }

      case "config/entity_registry/get": {
        const entityId = message.entity_id ?? "";

        return reply({
          entity_id: entityId,
          unique_id: scripts.get(entityId)?.id ?? null,
        });
      }

      case "config/entity_registry/get_entries":
        return reply(
          Object.fromEntries(
            (message.entity_ids ?? []).map((entityId) => [
              entityId,
              {
                entity_id: entityId,
                unique_id: scripts.get(entityId)?.id ?? null,
                platform: "script",
                name: null,
                original_name: null,
                device_id: null,
                area_id: null,
                labels: [],
                categories: {},
              },
            ]),
          ),
        );
      case "render_template": {
        reply(null);

        socket.send(
          JSON.stringify({
            id,
            type: "event",
            event: { result: this.render(message.variables), listeners: {} },
          }),
        );

        return;
      }

      case "call_service":
        return this.call(message, reply, (action) =>
          refuse("home_assistant_error", `${action} is off`),
        );
      default:
        return reply(null);
    }
  }

  // The plugin has two templates: one reads the entities it passes, and the
  // other lists the scripts.
  private render(variables: Message["variables"]): Json {
    const ids = variables?.["entity_ids"];

    return Array.isArray(ids)
      ? ids.filter(Predicate.isString).map((entityId) => ({
          entity_id: entityId,
          integration: null,
          device_class: null,
          identifiers: [],
          ...facts.get(entityId),
        }))
      : Array.from(scripts.keys());
  }

  private call(
    message: Message,
    reply: (result: Json) => void,
    refuse: (action: string) => void,
  ) {
    const action =
      `${message.domain ?? ""}.${message.service ?? ""}`.toLowerCase();

    const data = message.service_data ?? {};

    const targets = entityIds(message.target, data);
    const done = () => reply({ context: {}, response: null });

    if (Predicate.isNumber(data["call"])) this.asked.push(data["call"]);

    const run = (finish: () => void) => {
      this.running.set(this.nextRunning, {
        action,
        call: data["call"],
        finish,
      });
      this.nextRunning += 1;
    };

    const value = data["position"] ?? data["value"];
    const entityId = targets.find(isMovable);

    if (entityId !== undefined && Predicate.isNumber(value)) {
      return run(() => {
        this.values[entityId] = value;

        for (const [socket, id] of this.stateSubscriptions) {
          const state = this.state(entityId);

          socket.send(
            JSON.stringify({
              id,
              type: "event",
              event: {
                event_type: "state_changed",
                data: {
                  entity_id: entityId,
                  old_state: null,
                  new_state: state,
                },
              },
            }),
          );
        }

        done();
      });
    }

    if (action === "script.long") return run(done);

    if (action === "notify.broken_phone" || action === "notify.garbled_phone") {
      return refuse(action);
    }

    this.perform(action, targets);
    done();
  }

  private perform(action: string, targets: ReadonlyArray<string>) {
    const takesDown =
      action === "homeassistant.restart" ||
      (action === "button.press" && targets.includes(restartButton)) ||
      (action === "update.install" && targets.includes(coreUpdate));

    if (takesDown) this.takenDownBy.push(action);

    const started = Array.from(scripts).filter(([entityId, { id }]) =>
      action === "script.turn_on" || action === "homeassistant.turn_on"
        ? targets.includes(entityId)
        : action === `script.${Predicate.isString(id) ? id : ""}`,
    );

    for (const [, { sequence }] of started) this.performSteps([...sequence]);
  }

  private performSteps(value: Json) {
    if (Array.isArray(value)) {
      for (const step of value) this.performSteps(step);

      return;
    }

    if (!isObject(value)) return;

    const action = value["action"] ?? value["service"];

    if (Predicate.isString(action)) {
      this.perform(action, entityIds(value["target"]));

      return;
    }

    for (const nested of ["choose", "repeat", "sequence"]) {
      this.performSteps(value[nested] ?? null);
    }
  }
}
