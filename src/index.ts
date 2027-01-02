import { BunRuntime, BunServices, BunSocket } from "@effect/platform-bun";
import {
  Cause,
  Console,
  Data,
  DateTime,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Logger,
  Match,
  Option,
  Predicate,
  Schema,
  Stream,
} from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";
import { RpcClientError } from "effect/rpc/RpcClientError";
import packageJson from "../package.json" with { type: "json" };
import {
  AssistSatellite,
  AssistSatelliteAnnounceOptions,
  AssistSatelliteAskQuestionData,
  AiTask,
  AlarmControlPanel,
  AssistSatelliteStartConversationData,
  Automation,
  Button,
  Camera,
  Calendar,
  CalendarActions,
  Climate,
  CollectionImage,
  type CollectionImageStepOptions,
  Conversation,
  Counter,
  DateEntity,
  DateString,
  DateTimeEntity,
  DateTimeString,
  DeviceTracker,
  DeviceTrackerSeeData,
  DurationValue,
  type LogbookEntry,
  ConditionRequest,
  TriggerRequest,
  Fan,
  FanTurnOnData,
  Group,
  GroupSetData,
  HomeAssistantCore,
  Humidifier,
  Image,
  ImageProcessing,
  ClimateSetTemperatureData,
  Cover,
  HvacMode,
  InputBoolean,
  InputButton,
  InputDateTime,
  InputDateTimeSetData,
  InputSelect,
  InputText,
  InputNumber,
  LawnMower,
  Light,
  Lock,
  MediaPlayer,
  MediaPlayerPlayMediaData,
  Notify,
  NumberEntity,
  PersistentNotification,
  Scene,
  SceneCreateData,
  SceneEntities,
  Schedule,
  Script,
  Select,
  Text,
  TimeEntity,
  TimeString,
  Todo,
  TodoItemFields,
  Tts,
  Update,
  Vacuum,
  Weather,
  WaterHeater,
  Timer,
  TimerList,
  TimerListStatus,
  Alert,
  Backup,
  BackupFolder,
  Cloud,
  Ffmpeg,
  GoogleAssistant,
  Hassio,
  type TemplateRequest,
  Lovelace,
  HomeAssistantError,
  PythonScript,
  RestCommand,
  ShellCommand,
  HassioBackupFullData,
  HassioBackupPartialData,
  HassioRestorePartialData,
  Frontend,
  FrontendSetThemeData,
  LogLevel,
  Logbook,
  LoggerActions,
  Recorder,
  RecorderGetHistoryData,
  RecorderGetStatisticsData,
  RecorderPurgeData,
  StatisticType,
  StatisticsPeriod,
  SystemLog,
  type SystemLogEntry,
  SystemLogLevel,
  LogArea,
  type LogSource,
  logSourceName,
  UtilityMeter,
  WakeOnLan,
  WakeOnLanData,
  YamlReloadDomain,
  reloadYaml,
  Remote,
  RemoteLearnCommandData,
  RemoteSendCommandData,
  Siren,
  SirenTurnOnData,
  Valve,
  LightTurnOffData,
  LightTurnOnData,
  Switch,
  isEntityIdIn,
  ConfigItem,
  type Action,
  type ConfigDomain,
  type CoverMoveOptions,
  type CalendarEventWhen,
  type LockOptions,
  type SelectStepOptions,
  type Target,
} from "@timmo001/effect-ha";
import {
  BridgeClient,
  type ConfigUnavailable,
  type LogRequest,
  type LogSearchSource,
  type LogUnavailable,
  type WatchLogRequest,
  resolveSocketPath,
  type EntityUpdate,
  type RegistryEntry,
  type TargetError,
  type SearchMatch,
  type SearchResults,
  type StepRequest,
  type StepSetting,
  type UpdateDetails,
  type UpdateStatus,
} from "@timmo001/effect-ha-bridge";
import { agentToolNames, callAgentTool, manifest } from "./agent/tools.js";
import { serve as serveBridge } from "./bridge/Server.js";
import {
  invalidAnswerOptionMessage,
  parseAnswerOptions,
} from "./homeassistant/assistSatellite.js";
import {
  climateStateText,
  coverStateText,
  entityBar,
  entityField,
  entityFieldValues,
  entityLines,
  missingEntityFields,
  missingFieldMessage,
  searchLine,
  stateTextBar,
  templateBar,
  templateText,
} from "./cli/output.js";
import {
  targetConfig,
  type TargetInput,
  targetFlags,
  toTarget,
} from "./cli/target.js";
import { BridgeConfig } from "./config/Config.js";
import {
  invalidInputNumberMessage,
  parseInputNumberValue,
} from "./homeassistant/inputNumber.js";
import { lightData } from "./homeassistant/light.js";
import {
  exactlyOne,
  isEmptyTarget,
  isSingleEntityTarget,
} from "./homeassistant/target.js";
import {
  commandItems,
  commandKeys,
  toCommandMatch,
  type CommandMatch,
} from "./search/commands.js";
import { Search, selectResults } from "./search/Search.js";

const haBridge = Command.make("ha-bridge").pipe(
  Command.withSharedFlags({
    socket: Flag.String("socket").pipe(
      Flag.withDescription(
        "Path to the bridge socket (default: $HA_BRIDGE_SOCK, then $XDG_RUNTIME_DIR/ha-bridge/ha-bridge.sock)",
      ),
      Flag.optional,
    ),
  }),
  Command.withDescription(
    "One shared Home Assistant connection for your machine, served to local apps over a single socket",
  ),
);

const socketPath = Effect.flatMap(haBridge, ({ socket }) =>
  resolveSocketPath(socket),
);

class CommandError extends Data.TaggedError("CommandError")<{
  readonly message: string;
}> {}

// Only a failed open means the bridge never got the call. After that, an action
// may have run before the bridge went away.
const bridgeFailure = (path: string, { message, reason }: RpcClientError) =>
  Predicate.isTagged(reason, "SocketOpenError")
    ? `Could not reach the bridge at ${path} (is ha-bridge serve running?): ${message}`
    : `Lost the bridge at ${path} before it answered. If this was an action, it may or may not have run, so check before running it again: ${
        Predicate.isTagged(reason, "RpcClientDefect") ? reason.message : message
      }`;

// Runs a client effect against the bridge socket, explaining connection failures.
const withBridge = <A, E, R>(
  effect: Effect.Effect<A, E | RpcClientError, R | BridgeClient>,
) =>
  Effect.gen(function* () {
    const path = yield* socketPath;

    return yield* effect.pipe(
      Effect.catchIf(
        (error) => error instanceof RpcClientError,
        (error) => failWith(bridgeFailure(path, error)),
      ),
      Effect.provide(BridgeClient.layer(path)),
    );
  });

const failWith = (message: string) =>
  Effect.fail(new CommandError({ message }));

const noTarget = (target?: Target) =>
  failWith(
    target?.exclude === undefined
      ? "give at least one entity, device, area, floor or label"
      : "an exclusion needs an entity, device, area, floor or label to exclude from",
  );

const callAction = Effect.fn("callAction")(function* (action: Action) {
  if (action.target !== undefined && isEmptyTarget(action.target)) {
    return yield* noTarget(action.target);
  }

  const client = yield* BridgeClient;

  return yield* client.CallAction(action).pipe(
    Effect.catchTag("HomeAssistantError", (error) =>
      Effect.fail(
        new CommandError({
          message:
            error.message === ""
              ? `home assistant action ${action.action} failed without saying why`
              : `home assistant action ${action.action} failed: ${error.message}`,
        }),
      ),
    ),
  );
});

const getEntities = Effect.fn("getEntities")(function* (
  target: Target,
  domain?: string,
) {
  if (isEmptyTarget(target)) {
    return yield* noTarget(target);
  }

  const client = yield* BridgeClient;

  return yield* client
    .GetEntities({ target, domain })
    .pipe(
      Effect.catchTag("HomeAssistantError", (error) =>
        failWith(`could not read entities: ${error.message}`),
      ),
    );
});

// The ID of the one entity in the domain that the target matches.
const resolveOne = Effect.fn("resolveOne")(function* <
  const Domain extends string,
>(domain: Domain, target: Target) {
  const updates = yield* getEntities(target, domain);

  return yield* exactlyOne(
    updates.map(({ state }) => state.entity_id).filter(isEntityIdIn(domain)),
    (entityId) => entityId,
    `${domain} entity`,
  );
});

const domainCommand = <
  const Subcommands extends ReadonlyArray<Command.Command.SubcommandEntry>,
>(
  name: string,
  alias: string | undefined,
  description: string,
  subcommands: Subcommands,
) =>
  Command.make(name).pipe(
    (command) =>
      alias === undefined ? command : command.pipe(Command.withAlias(alias)),
    Command.withDescription(description),
    Command.withSubcommands(subcommands),
  );

const entityActionCommand = (
  domain: string,
  name: string,
  toAction: (target: Target) => Action,
  description: string,
) =>
  Command.make(name, { target: targetConfig(domain) }, (input) =>
    callAction(toAction(toTarget(domain, input.target))).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const toggleCommands = (
  domain: string,
  actions: Record<"turnOn" | "turnOff" | "toggle", (target: Target) => Action>,
) => [
  entityActionCommand(domain, "turn-on", actions.turnOn, "Turn on").pipe(
    Command.withAlias("on"),
  ),
  entityActionCommand(domain, "turn-off", actions.turnOff, "Turn off").pipe(
    Command.withAlias("off"),
  ),
  entityActionCommand(domain, "toggle", actions.toggle, "Toggle").pipe(
    Command.withAlias("t"),
  ),
];

const reloadCommand = (domain: string, toAction: () => Action) =>
  Command.make("reload", {}, () =>
    callAction(toAction()).pipe(withBridge),
  ).pipe(Command.withDescription(`Reload the ${domain} YAML configuration`));

const optionalFlag = <A>(flag: Flag.Flag<A>, description: string) =>
  flag.pipe(Flag.withDescription(description), Flag.optional);

// Leaves unset options out, so schemas see missing keys rather than undefined.
const setFields = (
  fields: Readonly<Record<string, Option.Option<Schema.Json>>>,
) =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([key, value]) =>
      Option.isSome(value) ? [[key, value.value]] : [],
    ),
  );

// Reports a failed effect-ha schema check on data built from flags.
const decodeData = <A>(
  label: string,
  decoded: Effect.Effect<A, Schema.SchemaError>,
) =>
  decoded.pipe(
    Effect.mapError(
      (error) =>
        new CommandError({ message: `invalid ${label}: ${error.message}` }),
    ),
  );

const parsePercent = (value: string) => {
  const position = /^[+-]?\d+$/.test(value) ? Number(value) : Number.NaN;

  return position >= 0 && position <= 100
    ? Effect.succeed(position)
    : failWith("value must be an integer from 0 to 100");
};

const percentArgument = Argument.String("position").pipe(
  Argument.withDescription("Position from 0 to 100"),
);

// The bridge works out each entity's new value, so quick steps build on each
// other even when the entity reports its value late.
const stepValue = Effect.fn("stepValue")(function* (request: StepRequest) {
  if (isEmptyTarget(request.target)) {
    return yield* noTarget(request.target);
  }

  if (request.step !== undefined && !(request.step > 0)) {
    return yield* failWith("--step must be more than 0");
  }

  const client = yield* BridgeClient;

  yield* client
    .Step(request)
    .pipe(
      Effect.catchTag("HomeAssistantError", (error) =>
        failWith(`could not step ${request.setting}: ${error.message}`),
      ),
    );
});

const stepFlag = (description: string) =>
  optionalFlag(Flag.Finite("step"), description);

const stepRequest = (
  target: Target,
  setting: StepSetting,
  direction: StepRequest["direction"],
  step: Option.Option<number>,
): StepRequest =>
  Option.match(step, {
    onNone: () => ({ target, setting, direction }),
    onSome: (size) => ({ target, setting, direction, step: size }),
  });

// Raise and lower commands for a number Home Assistant has no step action
// for, built from its current value and its set action.
const stepCommands = (
  domain: string,
  setting: StepSetting,
  names: Readonly<Record<StepRequest["direction"], string>>,
  label: string,
  stepDescription: string,
) =>
  (["increase", "decrease"] as const).map((direction) =>
    Command.make(
      names[direction],
      { step: stepFlag(stepDescription), target: targetConfig(domain) },
      (input) =>
        stepValue(
          stepRequest(
            toTarget(domain, input.target),
            setting,
            direction,
            input.step,
          ),
        ).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        `${direction === "increase" ? "Raise" : "Lower"} the ${label} by a step`,
      ),
    ),
  );

// A Home Assistant step action, which steps by the entity's own size, or
// the bridge's stepping when --step gives another size.
const nativeStepCommand = (
  domain: string,
  setting: StepSetting,
  name: string,
  direction: StepRequest["direction"],
  toAction: (target: Target) => Action,
  description: string,
  stepDescription: string,
) =>
  Command.make(
    name,
    { step: stepFlag(stepDescription), target: targetConfig(domain) },
    (input) => {
      const target = toTarget(domain, input.target);

      return (
        Option.isNone(input.step)
          ? callAction(toAction(target))
          : stepValue(stepRequest(target, setting, direction, input.step))
      ).pipe(Effect.asVoid, withBridge);
    },
  ).pipe(Command.withDescription(description));

const watchUpdates = (target: Target, domain?: string) =>
  Stream.unwrap(
    Effect.gen(function* () {
      if (isEmptyTarget(target)) {
        return yield* noTarget(target);
      }

      const client = yield* BridgeClient;

      return client.WatchEntities({ target, domain });
    }),
  );

const stateWatchCommand = (
  domain: string,
  toText: (state: EntityUpdate["state"]) => string,
) =>
  Command.make("watch", { target: targetConfig(domain) }, (input) =>
    Effect.gen(function* () {
      const entityId = yield* resolveOne(
        domain,
        toTarget(domain, input.target),
      );

      yield* watchUpdates({ entity_id: entityId }, domain).pipe(
        Stream.runForEach(({ state, name }) =>
          Console.log(stateTextBar(state, name, toText)),
        ),
      );
    }).pipe(withBridge),
  ).pipe(
    Command.withAlias("w"),
    Command.withDescription("Print bar JSON now and on every change"),
  );

const preannounceFlags = {
  preannounce: optionalFlag(
    Flag.Boolean("preannounce"),
    "Play the pre-announcement sound first (the default); --no-preannounce skips it",
  ),
  preannounce_media_id: optionalFlag(
    Flag.String("preannounce-media-id"),
    "Media ID to play as the pre-announcement",
  ),
};

const decodeAnnounceOptions = Schema.decodeUnknownEffect(
  AssistSatelliteAnnounceOptions,
);

const decodeStartConversation = Schema.decodeUnknownEffect(
  AssistSatelliteStartConversationData,
);

const decodeAskQuestion = Schema.decodeUnknownEffect(
  AssistSatelliteAskQuestionData,
);

const assistSatellite = domainCommand(
  "assist_satellite",
  "as",
  "Assist satellite actions",
  [
    Command.make(
      "announce",
      {
        message: Argument.String("message").pipe(
          Argument.withDescription("Message to announce"),
        ),
        media_id: optionalFlag(
          Flag.String("media-id"),
          "Media ID to play instead of speaking the message",
        ),
        ...preannounceFlags,
        target: targetConfig("assist_satellite"),
      },
      ({ target, message, ...flags }) =>
        Effect.gen(function* () {
          const options = yield* decodeData(
            "announce options",
            decodeAnnounceOptions(setFields(flags)),
          );

          yield* callAction(
            AssistSatellite.announce(
              toTarget("assist_satellite", target),
              message,
              options,
            ),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("a"),
      Command.withDescription("Announce a message on satellites"),
    ),
    Command.make(
      "start-conversation",
      {
        message: Argument.String("message").pipe(
          Argument.withDescription("Message to start with"),
        ),
        start_media_id: optionalFlag(
          Flag.String("media-id"),
          "Media ID to play instead of speaking the message",
        ),
        extra_system_prompt: optionalFlag(
          Flag.String("extra-system-prompt"),
          "Context for the conversation agent, such as why it was started",
        ),
        ...preannounceFlags,
        target: targetConfig("assist_satellite"),
      },
      ({ target, message, ...flags }) =>
        Effect.gen(function* () {
          const data = yield* decodeData(
            "conversation options",
            decodeStartConversation({
              start_message: message,
              ...setFields(flags),
            }),
          );

          yield* callAction(
            AssistSatellite.startConversation(
              toTarget("assist_satellite", target),
              data,
            ),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("c"),
      Command.withDescription(
        "Speak a message on satellites, then listen for a reply",
      ),
    ),
    Command.make(
      "ask-question",
      {
        question: Argument.String("question").pipe(
          Argument.withDescription("Question to ask"),
        ),
        answers: Flag.String("answer").pipe(
          Flag.withDescription(
            "Possible answer as id=sentence,sentence; repeat for more answers",
          ),
          Flag.atLeast(0),
        ),
        question_media_id: optionalFlag(
          Flag.String("media-id"),
          "Media ID to play instead of speaking the question",
        ),
        ...preannounceFlags,
        target: targetConfig("assist_satellite"),
      },
      ({ target, question, answers, ...flags }) =>
        Effect.gen(function* () {
          const answerOptions = parseAnswerOptions(answers);

          if (answerOptions === undefined) {
            return yield* failWith(invalidAnswerOptionMessage);
          }

          const data = yield* decodeData(
            "question options",
            decodeAskQuestion({
              question,
              ...setFields({
                ...flags,
                answers: Option.some(answerOptions).pipe(
                  Option.filter((options) => options.length > 0),
                ),
              }),
            }),
          );

          const response = yield* callAction(
            AssistSatellite.askQuestion(
              yield* resolveOne(
                "assist_satellite",
                toTarget("assist_satellite", target),
              ),
              data,
            ),
          );

          const reply = yield* AssistSatellite.answerFrom(response).pipe(
            Effect.mapError(
              (error) => new CommandError({ message: error.message }),
            ),
          );

          yield* Console.log(JSON.stringify(reply));
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("q"),
      Command.withDescription(
        "Ask a question on a satellite and print the reply as JSON",
      ),
    ),
  ],
);

const inputNumber = domainCommand(
  "input_number",
  "in",
  "Input number actions",
  [
    nativeStepCommand(
      "input_number",
      "input_number.value",
      "increment",
      "increase",
      InputNumber.increment,
      "Raise the value by a step",
      "Amount to raise by (default: the entity's step)",
    ),
    nativeStepCommand(
      "input_number",
      "input_number.value",
      "decrement",
      "decrease",
      InputNumber.decrement,
      "Lower the value by a step",
      "Amount to lower by (default: the entity's step)",
    ),
    Command.make(
      "set-value",
      {
        value: Argument.String("value").pipe(
          Argument.withDescription("New value"),
        ),
        target: targetConfig("input_number"),
      },
      (input) =>
        Effect.gen(function* () {
          const value = parseInputNumberValue(input.value);

          if (value === undefined) {
            return yield* failWith(invalidInputNumberMessage);
          }

          yield* callAction(
            InputNumber.setValue(toTarget("input_number", input.target), value),
          );
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Set the value")),
    reloadCommand("input_number", InputNumber.reload),
  ],
);

const lightOffFlags = {
  transition: optionalFlag(
    Flag.String("transition"),
    "Transition time in seconds",
  ),
  flash: optionalFlag(
    Flag.Literals("flash", ["short", "long"]),
    "Flash the light",
  ),
};

const lightOnFlags = {
  ...lightOffFlags,
  brightness: optionalFlag(
    Flag.String("brightness"),
    "Brightness from 0 to 255",
  ),
  brightness_pct: optionalFlag(
    Flag.String("brightness-pct"),
    "Brightness from 0 to 100 percent",
  ),
  brightness_step: optionalFlag(
    Flag.String("brightness-step"),
    "Change the brightness by -255 to 255",
  ),
  brightness_step_pct: optionalFlag(
    Flag.String("brightness-step-pct"),
    "Change the brightness by -100 to 100 percent",
  ),
  profile: optionalFlag(
    Flag.String("profile"),
    "Light profile, for example relax",
  ),
  color_name: optionalFlag(
    Flag.String("color-name"),
    "Colour name, for example red",
  ),
  color_temp_kelvin: optionalFlag(
    Flag.String("color-temp-kelvin"),
    "Colour temperature in kelvin",
  ),
  hs_color: optionalFlag(
    Flag.String("hs-color"),
    "Hue and saturation, for example 300,70",
  ),
  rgb_color: optionalFlag(
    Flag.String("rgb-color"),
    "Red, green and blue, for example 255,100,100",
  ),
  rgbw_color: optionalFlag(
    Flag.String("rgbw-color"),
    "Red, green, blue and white, for example 255,100,100,50",
  ),
  rgbww_color: optionalFlag(
    Flag.String("rgbww-color"),
    "Red, green, blue, cold and warm white, for example 255,100,100,50,70",
  ),
  xy_color: optionalFlag(
    Flag.String("xy-color"),
    "XY colour, for example 0.52,0.43",
  ),
  white: optionalFlag(
    Flag.String("white"),
    "true for white mode, or a white brightness from 0 to 255",
  ),
  effect: optionalFlag(
    Flag.String("effect"),
    "Effect from the light's effect_list",
  ),
};

const decodeLightTurnOn = Schema.decodeUnknownEffect(LightTurnOnData);

const decodeLightTurnOff = Schema.decodeUnknownEffect(LightTurnOffData);

const lightOnCommand = (
  name: string,
  toAction: (target: Target, data: LightTurnOnData) => Action,
  description: string,
) =>
  Command.make(
    name,
    { ...lightOnFlags, target: targetConfig("light") },
    ({ target, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "light options",
          decodeLightTurnOn(lightData(flags)),
        );

        yield* callAction(toAction(toTarget("light", target), data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const light = domainCommand("light", "l", "Light actions", [
  lightOnCommand("turn-on", Light.turnOn, "Turn on").pipe(
    Command.withAlias("on"),
  ),
  Command.make(
    "turn-off",
    { ...lightOffFlags, target: targetConfig("light") },
    ({ target, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "light options",
          decodeLightTurnOff(lightData(flags)),
        );

        yield* callAction(Light.turnOff(toTarget("light", target), data));
      }).pipe(withBridge),
  ).pipe(Command.withAlias("off"), Command.withDescription("Turn off")),
  lightOnCommand("toggle", Light.toggle, "Toggle").pipe(Command.withAlias("t")),
  ...stepCommands(
    "light",
    "light.brightness",
    { increase: "increase-brightness", decrease: "decrease-brightness" },
    "brightness",
    "Percent to change by (default: 10); 0 turns the light off",
  ),
]);

const speedFlag = Flag.String("speed").pipe(
  Flag.withDescription("Speed, one of the cover's supported_speeds"),
  Flag.optional,
);

const coverMoveCommand = (
  name: string,
  toAction: (target: Target, options: CoverMoveOptions) => Action,
  description: string,
) =>
  Command.make(
    name,
    { speed: speedFlag, target: targetConfig("cover") },
    (input) =>
      callAction(
        toAction(toTarget("cover", input.target), {
          speed: Option.getOrUndefined(input.speed),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const cover = domainCommand("cover", "c", "Cover actions", [
  stateWatchCommand("cover", coverStateText),
  coverMoveCommand("open", Cover.open, "Open the cover"),
  coverMoveCommand("close", Cover.close, "Close the cover"),
  entityActionCommand(
    "cover",
    "toggle",
    Cover.toggle,
    "Open or close the cover",
  ),
  entityActionCommand("cover", "stop", Cover.stop, "Stop the cover"),
  Command.make(
    "position",
    {
      position: percentArgument,
      speed: speedFlag,
      target: targetConfig("cover"),
    },
    (input) =>
      Effect.gen(function* () {
        const position = yield* parsePercent(input.position);
        yield* callAction(
          Cover.setPosition(toTarget("cover", input.target), position, {
            speed: Option.getOrUndefined(input.speed),
          }),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set the position")),
  ...stepCommands(
    "cover",
    "cover.position",
    { increase: "increase-position", decrease: "decrease-position" },
    "position",
    "Percent to move by (default: 10)",
  ),
  entityActionCommand("cover", "open-tilt", Cover.openTilt, "Open the tilt"),
  entityActionCommand("cover", "close-tilt", Cover.closeTilt, "Close the tilt"),
  entityActionCommand(
    "cover",
    "toggle-tilt",
    Cover.toggleTilt,
    "Open or close the tilt",
  ),
  entityActionCommand("cover", "stop-tilt", Cover.stopTilt, "Stop the tilt"),
  Command.make(
    "tilt-position",
    { position: percentArgument, target: targetConfig("cover") },
    (input) =>
      Effect.gen(function* () {
        const position = yield* parsePercent(input.position);
        yield* callAction(
          Cover.setTiltPosition(toTarget("cover", input.target), position),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set the tilt position")),
  ...stepCommands(
    "cover",
    "cover.tilt_position",
    { increase: "increase-tilt", decrease: "decrease-tilt" },
    "tilt position",
    "Percent to tilt by (default: 10)",
  ),
]);

// Sets a mode the entity lists in an attribute, such as `fan_modes`.
const climateModeCommand = (
  name: string,
  label: string,
  example: string,
  toAction: (target: Target, mode: string) => Action,
) =>
  Command.make(
    name,
    {
      mode: Argument.String("mode").pipe(
        Argument.withDescription(`${label}, for example ${example}`),
      ),
      target: targetConfig("climate"),
    },
    (input) =>
      Effect.gen(function* () {
        if (input.mode === "") {
          return yield* failWith(`climate ${label.toLowerCase()} is required`);
        }

        yield* callAction(
          toAction(toTarget("climate", input.target), input.mode),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription(`Set the ${label.toLowerCase()}`));

const decodeClimateSetTemperature = Schema.decodeUnknownEffect(
  ClimateSetTemperatureData,
);

const climate = domainCommand("climate", "cl", "Climate actions", [
  stateWatchCommand("climate", climateStateText),
  ...toggleCommands("climate", Climate),
  Command.make(
    "hvac-mode",
    {
      mode: Argument.Literals("mode", HvacMode.literals).pipe(
        Argument.withDescription("HVAC mode"),
      ),
      target: targetConfig("climate"),
    },
    (input) =>
      callAction(
        Climate.setHvacMode(toTarget("climate", input.target), input.mode),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Set the HVAC mode")),
  Command.make(
    "temperature",
    {
      temperature: optionalFlag(
        Flag.Finite("temperature"),
        "Target temperature, or set a range instead",
      ),
      targetTempLow: optionalFlag(
        Flag.Finite("target-temp-low"),
        "Lower target temperature, set with --target-temp-high",
      ),
      targetTempHigh: optionalFlag(
        Flag.Finite("target-temp-high"),
        "Upper target temperature, set with --target-temp-low",
      ),
      hvacMode: optionalFlag(
        Flag.Literals("hvac-mode", HvacMode.literals),
        "HVAC mode to switch to",
      ),
      target: targetConfig("climate"),
    },
    (input) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "climate temperature",
          decodeClimateSetTemperature(
            setFields({
              temperature: input.temperature,
              target_temp_low: input.targetTempLow,
              target_temp_high: input.targetTempHigh,
              hvac_mode: input.hvacMode,
            }),
          ),
        );

        yield* callAction(
          Climate.setTemperature(toTarget("climate", input.target), data),
        );
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Set the target temperature with --temperature, or a range with --target-temp-low and --target-temp-high",
    ),
  ),
  Command.make(
    "humidity",
    {
      humidity: Argument.Int("humidity").pipe(
        Argument.withDescription("Target humidity in percent"),
      ),
      target: targetConfig("climate"),
    },
    (input) =>
      callAction(
        Climate.setHumidity(toTarget("climate", input.target), input.humidity),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Set the target humidity")),
  ...stepCommands(
    "climate",
    "climate.temperature",
    { increase: "increase-temperature", decrease: "decrease-temperature" },
    "target temperature",
    "Degrees to change by (default: the entity's target_temp_step, else 0.5 °C or 1 °F)",
  ),
  ...stepCommands(
    "climate",
    "climate.humidity",
    { increase: "increase-humidity", decrease: "decrease-humidity" },
    "target humidity",
    "Percent to change by (default: the entity's target_humidity_step, else 1)",
  ),
  climateModeCommand(
    "preset-mode",
    "Preset mode",
    "away",
    Climate.setPresetMode,
  ),
  climateModeCommand("fan-mode", "Fan mode", "1 or auto", Climate.setFanMode),
  climateModeCommand("swing-mode", "Swing mode", "on", Climate.setSwingMode),
  climateModeCommand(
    "swing-horizontal-mode",
    "Horizontal swing mode",
    "on",
    Climate.setSwingHorizontalMode,
  ),
]);

const serverFilenameArgument = Argument.String("filename").pipe(
  Argument.withDescription(
    "Path on the Home Assistant host, in allowlist_external_dirs",
  ),
);

// A single media player given by entity ID, object ID or name.
const mediaPlayerFlag = (description: string) =>
  Flag.String("media-player").pipe(
    Flag.withDescription(`${description}: entity ID, object ID or name`),
  );

const resolveMediaPlayer = (value: string) =>
  resolveOne("media_player", { entity_id: value });

const camera = Command.make("camera").pipe(
  Command.withDescription("Camera actions"),
  Command.withSubcommands([
    Command.make(
      "snapshot",
      {
        output: Argument.String("output").pipe(
          Argument.withDescription("File to write the image to"),
        ),
        target: targetConfig("camera"),
      },
      (input) =>
        Effect.gen(function* () {
          const target = toTarget("camera", input.target);

          if (isEmptyTarget(target)) {
            return yield* noTarget(target);
          }

          const client = yield* BridgeClient;
          const fs = yield* FileSystem.FileSystem;

          const snapshot = yield* client
            .CameraSnapshot({ target })
            .pipe(
              Effect.mapError(
                (error) => new CommandError({ message: error.message }),
              ),
            );

          // Write beside the target, then rename, so readers never see a partial image.
          const temporary = `${input.output}.tmp.${process.pid}`;

          yield* fs.writeFile(temporary, snapshot.data, { mode: 0o600 }).pipe(
            Effect.andThen(fs.rename(temporary, input.output)),
            Effect.onError(() =>
              fs.remove(temporary, { force: true }).pipe(Effect.ignore),
            ),
          );
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Save the camera's current image")),
    entityActionCommand("camera", "turn-on", Camera.turnOn, "Turn on").pipe(
      Command.withAlias("on"),
    ),
    entityActionCommand("camera", "turn-off", Camera.turnOff, "Turn off").pipe(
      Command.withAlias("off"),
    ),
    entityActionCommand(
      "camera",
      "enable-motion-detection",
      Camera.enableMotionDetection,
      "Enable motion detection",
    ),
    entityActionCommand(
      "camera",
      "disable-motion-detection",
      Camera.disableMotionDetection,
      "Disable motion detection",
    ),
    Command.make(
      "server-snapshot",
      { filename: serverFilenameArgument, target: targetConfig("camera") },
      (input) =>
        callAction(
          Camera.snapshot(toTarget("camera", input.target), input.filename),
        ).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Save the camera's current image on the Home Assistant host",
      ),
    ),
    Command.make(
      "record",
      {
        filename: serverFilenameArgument,
        duration: optionalFlag(
          Flag.Int("duration"),
          "Seconds to record (default: 30)",
        ),
        lookback: optionalFlag(
          Flag.Int("lookback"),
          "Seconds from before the call to include (default: 0)",
        ),
        target: targetConfig("camera"),
      },
      (input) =>
        callAction(
          Camera.record(toTarget("camera", input.target), input.filename, {
            duration: Option.getOrUndefined(input.duration),
            lookback: Option.getOrUndefined(input.lookback),
          }),
        ).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Record the camera's stream on the Home Assistant host",
      ),
    ),
    Command.make(
      "play-stream",
      {
        mediaPlayer: mediaPlayerFlag("Media player to play the stream on"),
        target: targetConfig("camera"),
      },
      (input) =>
        Effect.gen(function* () {
          const mediaPlayer = yield* resolveMediaPlayer(input.mediaPlayer);

          yield* callAction(
            Camera.playStream(toTarget("camera", input.target), mediaPlayer),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription("Play the camera's stream on a media player"),
    ),
  ]),
);

const codeFlag = optionalFlag(Flag.String("code"), "The lock's code");

const lockCommand = (
  name: string,
  toAction: (target: Target, options: LockOptions) => Action,
  description: string,
) =>
  Command.make(
    name,
    { code: codeFlag, target: targetConfig("lock") },
    (input) =>
      callAction(
        toAction(toTarget("lock", input.target), {
          code: Option.getOrUndefined(input.code),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const lock = domainCommand("lock", undefined, "Lock actions", [
  lockCommand("lock", Lock.lock, "Lock"),
  lockCommand("unlock", Lock.unlock, "Unlock"),
  lockCommand("open", Lock.open, "Open the latch"),
]);

const button = domainCommand("button", undefined, "Button actions", [
  entityActionCommand("button", "press", Button.press, "Press the button"),
]);

const inputButton = domainCommand(
  "input_button",
  undefined,
  "Input button actions",
  [
    entityActionCommand(
      "input_button",
      "press",
      InputButton.press,
      "Press the button",
    ),
    reloadCommand("input_button", InputButton.reload),
  ],
);

const valve = domainCommand("valve", undefined, "Valve actions", [
  entityActionCommand("valve", "open", Valve.open, "Open the valve"),
  entityActionCommand("valve", "close", Valve.close, "Close the valve"),
  entityActionCommand(
    "valve",
    "toggle",
    Valve.toggle,
    "Open or close the valve",
  ),
  entityActionCommand("valve", "stop", Valve.stop, "Stop the valve"),
  Command.make(
    "position",
    { position: percentArgument, target: targetConfig("valve") },
    (input) =>
      Effect.gen(function* () {
        const position = yield* parsePercent(input.position);

        yield* callAction(
          Valve.setPosition(toTarget("valve", input.target), position),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set the position")),
  ...stepCommands(
    "valve",
    "valve.position",
    { increase: "increase-position", decrease: "decrease-position" },
    "position",
    "Percent to move by (default: 10)",
  ),
]);

const decodeSirenTurnOn = Schema.decodeUnknownEffect(SirenTurnOnData);

const siren = domainCommand("siren", undefined, "Siren actions", [
  Command.make(
    "turn-on",
    {
      tone: optionalFlag(
        Flag.String("tone"),
        "Tone, one of the siren's available_tones",
      ),
      duration: optionalFlag(Flag.Int("duration"), "Seconds to sound for"),
      volume_level: optionalFlag(
        Flag.Finite("volume-level"),
        "Volume from 0 to 1",
      ),
      target: targetConfig("siren"),
    },
    ({ target, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "siren options",
          decodeSirenTurnOn(setFields(flags)),
        );

        yield* callAction(Siren.turnOn(toTarget("siren", target), data));
      }).pipe(withBridge),
  ).pipe(Command.withAlias("on"), Command.withDescription("Turn on")),
  entityActionCommand("siren", "turn-off", Siren.turnOff, "Turn off").pipe(
    Command.withAlias("off"),
  ),
  entityActionCommand("siren", "toggle", Siren.toggle, "Toggle").pipe(
    Command.withAlias("t"),
  ),
]);

// Not --device, which picks remotes by their Home Assistant device.
const deviceFlag = optionalFlag(
  Flag.String("remote-device"),
  "Device the command is for, as the remote's integration names it",
);

const commandsFlag = Flag.String("command").pipe(
  Flag.withDescription("Command; repeat for a sequence"),
  Flag.atLeast(1),
);

const decodeRemoteSendCommand = Schema.decodeUnknownEffect(
  RemoteSendCommandData,
);

const decodeRemoteLearnCommand = Schema.decodeUnknownEffect(
  RemoteLearnCommandData,
);

const remote = domainCommand("remote", undefined, "Remote actions", [
  Command.make(
    "turn-on",
    {
      activity: optionalFlag(
        Flag.String("activity"),
        "Activity, one of the remote's activity_list",
      ),
      target: targetConfig("remote"),
    },
    (input) =>
      callAction(
        Remote.turnOn(toTarget("remote", input.target), {
          activity: Option.getOrUndefined(input.activity),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withAlias("on"), Command.withDescription("Turn on")),
  entityActionCommand("remote", "turn-off", Remote.turnOff, "Turn off").pipe(
    Command.withAlias("off"),
  ),
  entityActionCommand("remote", "toggle", Remote.toggle, "Toggle").pipe(
    Command.withAlias("t"),
  ),
  Command.make(
    "send-command",
    {
      command: commandsFlag,
      device: deviceFlag,
      num_repeats: optionalFlag(
        Flag.Int("num-repeats"),
        "Times to repeat the commands (default: 1)",
      ),
      delay_secs: optionalFlag(
        Flag.Finite("delay-secs"),
        "Seconds between commands (default: 0.4)",
      ),
      hold_secs: optionalFlag(
        Flag.Finite("hold-secs"),
        "Seconds to hold each command (default: 0)",
      ),
      target: targetConfig("remote"),
    },
    ({ target, command, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "remote command",
          decodeRemoteSendCommand({ command, ...setFields(flags) }),
        );

        yield* callAction(Remote.sendCommand(toTarget("remote", target), data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Send commands")),
  Command.make(
    "learn-command",
    {
      command: Flag.String("command").pipe(
        Flag.withDescription("Name for a command to learn; repeat for more"),
        Flag.atLeast(0),
      ),
      device: deviceFlag,
      command_type: optionalFlag(
        Flag.Literals("command-type", ["ir", "rf"]),
        "Command type (default: ir)",
      ),
      alternative: optionalFlag(
        Flag.Boolean("alternative"),
        "Learn an alternative code for the command",
      ),
      timeout: optionalFlag(
        Flag.Int("timeout"),
        "Seconds to wait for each command",
      ),
      target: targetConfig("remote"),
    },
    ({ target, command, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "remote learn options",
          decodeRemoteLearnCommand(
            setFields({
              ...flags,
              command: Option.some(command).pipe(
                Option.filter((commands) => commands.length > 0),
              ),
            }),
          ),
        );

        yield* callAction(
          Remote.learnCommand(toTarget("remote", target), data),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Learn commands from a physical remote")),
  Command.make(
    "delete-command",
    {
      command: commandsFlag,
      device: deviceFlag,
      target: targetConfig("remote"),
    },
    (input) =>
      callAction(
        Remote.deleteCommand(toTarget("remote", input.target), input.command, {
          device: Option.getOrUndefined(input.device),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Delete learned commands")),
]);

const cycleFlag = optionalFlag(
  Flag.Boolean("cycle"),
  "Wrap round at the end (the default); --no-cycle stops there",
);

const selectCommands = (
  domain: string,
  actions: {
    readonly selectOption: (target: Target, option: string) => Action;
    readonly selectFirst: (target: Target) => Action;
    readonly selectLast: (target: Target) => Action;
    readonly selectNext: (target: Target, options: SelectStepOptions) => Action;
    readonly selectPrevious: (
      target: Target,
      options: SelectStepOptions,
    ) => Action;
  },
) => {
  const stepCommand = (
    name: string,
    toAction: (target: Target, options: SelectStepOptions) => Action,
    description: string,
  ) =>
    Command.make(
      name,
      { cycle: cycleFlag, target: targetConfig(domain) },
      (input) =>
        callAction(
          toAction(toTarget(domain, input.target), {
            cycle: Option.getOrUndefined(input.cycle),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription(description));

  return [
    Command.make(
      "select-option",
      {
        option: Argument.String("option").pipe(
          Argument.withDescription("Option to select"),
        ),
        target: targetConfig(domain),
      },
      (input) =>
        callAction(
          actions.selectOption(toTarget(domain, input.target), input.option),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Select an option")),
    entityActionCommand(
      domain,
      "select-first",
      actions.selectFirst,
      "Select the first option",
    ),
    entityActionCommand(
      domain,
      "select-last",
      actions.selectLast,
      "Select the last option",
    ),
    stepCommand("select-next", actions.selectNext, "Select the next option"),
    stepCommand(
      "select-previous",
      actions.selectPrevious,
      "Select the previous option",
    ),
  ];
};

// A `set-value` command whose value is checked by `decode` before sending.
const setValueCommand = <A>(
  domain: string,
  description: string,
  decode: (value: string) => Effect.Effect<A, CommandError>,
  toAction: (target: Target, value: A) => Action,
) =>
  Command.make(
    "set-value",
    {
      value: Argument.String("value").pipe(
        Argument.withDescription(description),
      ),
      target: targetConfig(domain),
    },
    (input) =>
      Effect.gen(function* () {
        const value = yield* decode(input.value);

        yield* callAction(toAction(toTarget(domain, input.target), value));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set the value"));

const anyText = (value: string) => Effect.succeed(value);

const finiteNumber = (value: string) => {
  const number = parseInputNumberValue(value);

  return number === undefined
    ? failWith("value must be a finite number")
    : Effect.succeed(number);
};

const wholeNumber = (value: string) => {
  const number = parseInputNumberValue(value);

  return number === undefined || !Number.isInteger(number)
    ? failWith("value must be a whole number")
    : Effect.succeed(number);
};

const schemaText =
  (
    label: string,
    decode: (value: string) => Effect.Effect<string, Schema.SchemaError>,
  ) =>
  (value: string) =>
    decodeData(label, decode(value));

const decodeDate = Schema.decodeUnknownEffect(DateString);

const decodeTime = Schema.decodeUnknownEffect(TimeString);

const decodeDateTime = Schema.decodeUnknownEffect(DateTimeString);

const decodeInputDateTimeSet = Schema.decodeUnknownEffect(InputDateTimeSetData);

const select = domainCommand(
  "select",
  undefined,
  "Select actions",
  selectCommands("select", Select),
);

const inputSelect = domainCommand(
  "input_select",
  undefined,
  "Input select actions",
  [
    ...selectCommands("input_select", InputSelect),
    Command.make(
      "set-options",
      {
        options: Flag.String("option").pipe(
          Flag.withDescription("Option; repeat for each option"),
          Flag.atLeast(1),
        ),
        target: targetConfig("input_select"),
      },
      (input) =>
        Effect.gen(function* () {
          const [first, ...rest] = input.options;

          if (first === undefined) {
            return yield* failWith("set at least one option");
          }

          yield* callAction(
            InputSelect.setOptions(toTarget("input_select", input.target), [
              first,
              ...rest,
            ]),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Replace the options until Home Assistant restarts or reloads",
      ),
    ),
    reloadCommand("input_select", InputSelect.reload),
  ],
);

const number = domainCommand("number", undefined, "Number actions", [
  setValueCommand("number", "New value", finiteNumber, NumberEntity.setValue),
  ...stepCommands(
    "number",
    "number.value",
    { increase: "increment", decrease: "decrement" },
    "value",
    "Amount to change by (default: the entity's step)",
  ),
]);

const text = domainCommand("text", undefined, "Text actions", [
  setValueCommand("text", "New text", anyText, Text.setValue),
]);

const inputText = domainCommand("input_text", undefined, "Input text actions", [
  setValueCommand("input_text", "New text", anyText, InputText.setValue),
  reloadCommand("input_text", InputText.reload),
]);

const date = domainCommand("date", undefined, "Date actions", [
  setValueCommand(
    "date",
    "Date as YYYY-MM-DD",
    schemaText("date", decodeDate),
    DateEntity.setValue,
  ),
]);

const time = domainCommand("time", undefined, "Time actions", [
  setValueCommand(
    "time",
    "Time as HH:MM or HH:MM:SS",
    schemaText("time", decodeTime),
    TimeEntity.setValue,
  ),
]);

const dateTime = domainCommand("datetime", undefined, "Date and time actions", [
  setValueCommand(
    "datetime",
    'Date and time, such as "2026-10-01 18:30"',
    schemaText("date and time", decodeDateTime),
    DateTimeEntity.setValue,
  ),
]);

const inputDateTime = domainCommand(
  "input_datetime",
  undefined,
  "Input date and time actions",
  [
    Command.make(
      "set-datetime",
      {
        date: optionalFlag(Flag.String("date"), "Date as YYYY-MM-DD"),
        time: optionalFlag(Flag.String("time"), "Time as HH:MM or HH:MM:SS"),
        datetime: optionalFlag(
          Flag.String("datetime"),
          'Date and time, such as "2026-10-01 18:30"',
        ),
        timestamp: optionalFlag(
          Flag.Finite("timestamp"),
          "Seconds since the Unix epoch",
        ),
        target: targetConfig("input_datetime"),
      },
      ({ target, ...flags }) =>
        Effect.gen(function* () {
          const data = yield* decodeData(
            "date and time",
            decodeInputDateTimeSet(setFields(flags)),
          );

          yield* callAction(
            InputDateTime.setDateTime(toTarget("input_datetime", target), data),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Set the date, time or both, or a date and time or timestamp",
      ),
    ),
    reloadCommand("input_datetime", InputDateTime.reload),
  ],
);

const counter = domainCommand("counter", undefined, "Counter actions", [
  nativeStepCommand(
    "counter",
    "counter.value",
    "increment",
    "increase",
    Counter.increment,
    "Raise the count by a step",
    "Amount to raise by (default: the counter's step)",
  ),
  nativeStepCommand(
    "counter",
    "counter.value",
    "decrement",
    "decrease",
    Counter.decrement,
    "Lower the count by a step",
    "Amount to lower by (default: the counter's step)",
  ),
  entityActionCommand(
    "counter",
    "reset",
    Counter.reset,
    "Reset to the initial value",
  ),
  setValueCommand("counter", "New count", wholeNumber, Counter.setValue),
]);

const printJson = (value: Schema.Json | null) =>
  Console.log(JSON.stringify(value));

const decodeScriptVariables = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

const variablesFlag = optionalFlag(
  Flag.String("variables"),
  'Script variables as a JSON object, such as \'{"room":"office"}\'',
);

// Parses an optional flag or argument, leaving it undefined when unset.
const parseOptional = <A, E>(
  value: Option.Option<string>,
  parse: (value: string) => Effect.Effect<A, E>,
): Effect.Effect<A | undefined, E> =>
  Effect.map(
    Effect.transposeOption(Option.map(value, parse)),
    Option.getOrUndefined,
  );

const parseVariables = (value: Option.Option<string>) =>
  parseOptional(value, (json) =>
    decodeData("variables", decodeScriptVariables(json)),
  );

// A config that can't be read or written is reported plainly: a token
// without admin rights, or one defined outside the editor's YAML.
const configFailures = (action: string) => ({
  HomeAssistantError: (error: HomeAssistantError) =>
    failWith(`could not ${action}: ${error.message}`),
  ConfigUnavailable: (error: ConfigUnavailable) => failWith(error.message),
});

const decodeConfigItem = Schema.decodeUnknownEffect(ConfigItem);

// A config from a YAML or JSON file, or stdin for -.
const readConfigItem = Effect.fn("readConfigItem")(function* (file: string) {
  const text =
    file === "-"
      ? yield* Effect.tryPromise({
          try: () => Bun.stdin.text(),
          catch: () => new CommandError({ message: "could not read stdin" }),
        })
      : yield* (yield* FileSystem.FileSystem)
          .readFileString(file)
          .pipe(
            Effect.mapError(
              (error) => new CommandError({ message: error.message }),
            ),
          );

  const invalid = new CommandError({
    message: `${file === "-" ? "stdin" : file} must hold one config object, as YAML or JSON`,
  });

  return yield* Effect.try({
    try: () => Bun.YAML.parse(text),
    catch: () => invalid,
  }).pipe(
    Effect.flatMap(decodeConfigItem),
    Effect.mapError(() => invalid),
  );
});

const configFileFlag = Flag.String("file").pipe(
  Flag.withAlias("f"),
  Flag.withDescription("YAML or JSON file holding the config, or - for stdin"),
);

const configJsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print as JSON"),
  Flag.withDefault(false),
);

// Reads and writes automations and scripts as Home Assistant's editor does.
const entityConfigCommand = (domain: ConfigDomain) => {
  const noun = domain === "automation" ? "an automation" : "a script";

  const entityArgument = Argument.String(domain).pipe(
    Argument.withDescription(
      `The ${domain}'s entity ID, with or without ${domain}.`,
    ),
  );

  // light.office stays as given, so the bridge says it isn't one.
  const entityId = (value: string) =>
    value.includes(".") ? value : `${domain}.${value}`;

  return domainCommand(
    "config",
    undefined,
    `Read and write ${domain} configs. Needs an admin token`,
    [
      Command.make(
        "get",
        {
          entity: entityArgument,
          json: configJsonFlag,
          editable: Flag.Boolean("editable").pipe(
            Flag.withDescription(
              `With --json, also say whether it can be changed here. Home Assistant parses all of ${domain}s.yaml to answer`,
            ),
            Flag.withDefault(false),
          ),
        },
        (input) =>
          Effect.gen(function* () {
            if (input.editable && !input.json) {
              return yield* failWith("--editable needs --json");
            }

            const client = yield* BridgeClient;

            const result = yield* client
              .GetEntityConfig({
                domain,
                entity_id: entityId(input.entity),
                editable: input.editable,
              })
              .pipe(Effect.catchTags(configFailures(`read the ${domain}`)));

            yield* Console.log(
              input.json
                ? JSON.stringify(result)
                : Bun.YAML.stringify(result.config, null, 2).trimEnd(),
            );
          }).pipe(withBridge),
      ).pipe(
        Command.withAlias("g"),
        Command.withDescription(
          `Print the config ${noun} was loaded from, as YAML. --json adds its ID`,
        ),
      ),
      Command.make(
        "create",
        {
          id: optionalFlag(
            Flag.String("id"),
            domain === "automation"
              ? "ID for the new automation (default: made up)"
              : "Key for the new script, such as morning_lights (default: from its alias)",
          ),
          file: configFileFlag,
        },
        (input) =>
          Effect.gen(function* () {
            const config = yield* readConfigItem(input.file);
            const client = yield* BridgeClient;

            const saved = yield* client
              .CreateEntityConfig({
                domain,
                id: Option.getOrUndefined(input.id),
                config,
              })
              .pipe(Effect.catchTags(configFailures(`create ${noun}`)));

            yield* Console.log(saved.id);
          }).pipe(withBridge),
      ).pipe(
        Command.withDescription(
          `Add ${noun} to ${domain}s.yaml once Home Assistant validates it, and print its ID`,
        ),
      ),
      Command.make(
        "update",
        { entity: entityArgument, file: configFileFlag },
        (input) =>
          Effect.gen(function* () {
            const config = yield* readConfigItem(input.file);
            const client = yield* BridgeClient;

            yield* client
              .UpdateEntityConfig({
                domain,
                entity_id: entityId(input.entity),
                config,
              })
              .pipe(Effect.catchTags(configFailures(`update the ${domain}`)));
          }).pipe(withBridge),
      ).pipe(
        Command.withDescription(
          `Replace all of ${noun}'s config in ${domain}s.yaml once Home Assistant validates it`,
        ),
      ),
      Command.make("delete", { entity: entityArgument }, (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          yield* client
            .DeleteEntityConfig({ domain, entity_id: entityId(input.entity) })
            .pipe(Effect.catchTags(configFailures(`delete the ${domain}`)));
        }).pipe(withBridge),
      ).pipe(
        Command.withDescription(
          `Remove ${noun} from ${domain}s.yaml, and its entity`,
        ),
      ),
      Command.make(
        "validate",
        { file: configFileFlag, json: configJsonFlag },
        (input) =>
          Effect.gen(function* () {
            const config = yield* readConfigItem(input.file);
            const client = yield* BridgeClient;

            const result = yield* client
              .ValidateEntityConfig({ domain, config })
              .pipe(
                Effect.catchTag("HomeAssistantError", (error) =>
                  failWith(
                    `could not validate the ${domain}: ${error.message}`,
                  ),
                ),
              );

            if (input.json) {
              yield* Console.log(JSON.stringify(result));
            } else {
              yield* Effect.forEach(result.errors, (error) =>
                Console.log(`${error.part}: ${error.message}`),
              );
              yield* Effect.forEach(result.unknown, (reference) =>
                Console.log(`unknown ${reference.kind}: ${reference.id}`),
              );
            }

            if (!result.valid) {
              return yield* failWith(`the ${domain} has problems`);
            }

            if (!input.json) {
              yield* Console.log("valid");
            }
          }).pipe(withBridge),
      ).pipe(
        Command.withAlias("v"),
        Command.withDescription(
          `Check ${noun} config without saving it: Home Assistant's own checks, then any entity, action, device, area, floor or label it names that doesn't exist. Exits 1 when it finds a problem`,
        ),
      ),
    ],
  );
};

const script = domainCommand("script", undefined, "Script actions", [
  Command.make(
    "turn-on",
    { variables: variablesFlag, target: targetConfig("script") },
    (input) =>
      Effect.gen(function* () {
        const variables = yield* parseVariables(input.variables);

        yield* callAction(
          Script.turnOn(toTarget("script", input.target), variables),
        );
      }).pipe(withBridge),
  ).pipe(
    Command.withAlias("on"),
    Command.withDescription("Start the script without waiting for it"),
  ),
  entityActionCommand(
    "script",
    "turn-off",
    Script.turnOff,
    "Stop the script",
  ).pipe(Command.withAlias("off")),
  entityActionCommand(
    "script",
    "toggle",
    Script.toggle,
    "Start or stop the script",
  ).pipe(Command.withAlias("t")),
  Command.make(
    "run",
    { variables: variablesFlag, target: targetConfig("script") },
    (input) =>
      Effect.gen(function* () {
        const variables = yield* parseVariables(input.variables);

        const script = yield* resolveOne(
          "script",
          toTarget("script", input.target),
        );

        const response = yield* callAction(Script.run(script, variables));

        yield* printJson(response);
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Run the script, wait for it to finish and print its response as JSON",
    ),
  ),
  reloadCommand("script", Script.reload),
  entityConfigCommand("script"),
]);

const automation = domainCommand(
  "automation",
  undefined,
  "Automation actions",
  [
    entityActionCommand(
      "automation",
      "turn-on",
      Automation.turnOn,
      "Turn on",
    ).pipe(Command.withAlias("on")),
    Command.make(
      "turn-off",
      {
        stopActions: optionalFlag(
          Flag.Boolean("stop-actions"),
          "Stop running actions (the default); --no-stop-actions lets them finish",
        ),
        target: targetConfig("automation"),
      },
      (input) =>
        callAction(
          Automation.turnOff(toTarget("automation", input.target), {
            stopActions: Option.getOrUndefined(input.stopActions),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withAlias("off"), Command.withDescription("Turn off")),
    entityActionCommand(
      "automation",
      "toggle",
      Automation.toggle,
      "Toggle",
    ).pipe(Command.withAlias("t")),
    Command.make(
      "trigger",
      {
        skipCondition: optionalFlag(
          Flag.Boolean("skip-condition"),
          "Skip the conditions (the default); --no-skip-condition checks them",
        ),
        target: targetConfig("automation"),
      },
      (input) =>
        callAction(
          Automation.trigger(toTarget("automation", input.target), {
            skipCondition: Option.getOrUndefined(input.skipCondition),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Run the automation's actions")),
    reloadCommand("automation", Automation.reload),
    entityConfigCommand("automation"),
  ],
);

const transitionFlag = optionalFlag(
  Flag.Finite("transition"),
  "Transition time in seconds",
);

const decodeSceneEntities = Schema.decodeUnknownEffect(
  Schema.fromJsonString(SceneEntities),
);

const decodeSceneCreate = Schema.decodeUnknownEffect(SceneCreateData);

const sceneEntitiesDescription =
  'Entity states as a JSON object, such as \'{"light.desk":{"state":"on","brightness":80}}\'';

const scene = domainCommand("scene", undefined, "Scene actions", [
  Command.make(
    "turn-on",
    { transition: transitionFlag, target: targetConfig("scene") },
    (input) =>
      callAction(
        Scene.turnOn(toTarget("scene", input.target), {
          transition: Option.getOrUndefined(input.transition),
        }),
      ).pipe(withBridge),
  ).pipe(
    Command.withAlias("on"),
    Command.withDescription("Activate the scene"),
  ),
  Command.make(
    "apply",
    {
      entities: Argument.String("entities").pipe(
        Argument.withDescription(sceneEntitiesDescription),
      ),
      transition: transitionFlag,
    },
    (input) =>
      Effect.gen(function* () {
        const entities = yield* decodeData(
          "scene entities",
          decodeSceneEntities(input.entities),
        );

        yield* callAction(
          Scene.apply(entities, {
            transition: Option.getOrUndefined(input.transition),
          }),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set entity states without making a scene")),
  Command.make(
    "create",
    {
      sceneId: Argument.String("scene_id").pipe(
        Argument.withDescription("ID for the new scene, such as before_movie"),
      ),
      entities: optionalFlag(Flag.String("entities"), sceneEntitiesDescription),
      snapshot: Flag.String("snapshot-entity").pipe(
        Flag.withDescription(
          "Entity ID whose current state to capture; repeat for more",
        ),
        Flag.atLeast(0),
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const entities = yield* parseOptional(input.entities, (json) =>
          decodeData("scene entities", decodeSceneEntities(json)),
        );

        const data = yield* decodeData(
          "scene",
          decodeSceneCreate({
            scene_id: input.sceneId,
            ...setFields({
              entities: Option.fromUndefinedOr(entities),
              snapshot_entities: Option.some(input.snapshot).pipe(
                Option.filter((ids) => ids.length > 0),
              ),
            }),
          }),
        );

        yield* callAction(Scene.create(data));
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Make a scene that lasts until Home Assistant restarts",
    ),
  ),
  entityActionCommand(
    "scene",
    "delete",
    Scene.delete,
    "Delete a scene made with create",
  ),
  reloadCommand("scene", Scene.reload),
]);

const decodeDuration = Schema.decodeUnknownEffect(DurationValue);

// A duration argument: seconds, or HH:MM:SS.
const parseDuration = (value: string) =>
  decodeData("duration", decodeDuration(parseInputNumberValue(value) ?? value));

const timer = domainCommand("timer", undefined, "Timer actions", [
  Command.make(
    "start",
    {
      duration: optionalFlag(
        Flag.String("duration"),
        "Seconds or HH:MM:SS (default: the timer's own duration)",
      ),
      target: targetConfig("timer"),
    },
    (input) =>
      Effect.gen(function* () {
        const duration = yield* parseOptional(input.duration, parseDuration);

        yield* callAction(
          Timer.start(toTarget("timer", input.target), duration),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Start or restart the timer")),
  entityActionCommand("timer", "pause", Timer.pause, "Pause the timer"),
  entityActionCommand("timer", "cancel", Timer.cancel, "Cancel the timer"),
  entityActionCommand("timer", "finish", Timer.finish, "Finish the timer now"),
  Command.make(
    "change",
    {
      duration: Argument.String("duration").pipe(
        Argument.withDescription(
          "Seconds or HH:MM:SS to add; negative to take away, after --",
        ),
      ),
      target: targetConfig("timer"),
    },
    (input) =>
      Effect.gen(function* () {
        const duration = yield* parseDuration(input.duration);

        yield* callAction(
          Timer.change(toTarget("timer", input.target), duration),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Add time to a running timer")),
  reloadCommand("timer", Timer.reload),
]);

const timerIdArgument = Argument.String("timer_id").pipe(
  Argument.withDescription("Timer ID, from create or get"),
);

const timerListDurationArgument = (description: string) =>
  Argument.String("duration").pipe(Argument.withDescription(description));

// A timer list action on one timer, by ID.
const timerListTimerCommand = (
  name: string,
  toAction: (target: Target, timerId: string) => Action,
  description: string,
) =>
  Command.make(
    name,
    { timerId: timerIdArgument, target: targetConfig("timer_list") },
    (input) =>
      callAction(
        toAction(toTarget("timer_list", input.target), input.timerId),
      ).pipe(withBridge),
  ).pipe(Command.withDescription(description));

// Adds or takes away time from one timer.
const timerListTimeCommand = (
  name: string,
  toAction: (
    target: Target,
    timerId: string,
    duration: DurationValue,
  ) => Action,
  description: string,
) =>
  Command.make(
    name,
    {
      timerId: timerIdArgument,
      duration: timerListDurationArgument("Seconds or HH:MM:SS"),
      target: targetConfig("timer_list"),
    },
    (input) =>
      Effect.gen(function* () {
        const duration = yield* parseDuration(input.duration);

        yield* callAction(
          toAction(
            toTarget("timer_list", input.target),
            input.timerId,
            duration,
          ),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const timerList = domainCommand(
  "timer_list",
  undefined,
  "Timer list actions: lists that each hold many timers",
  [
    Command.make(
      "create",
      {
        duration: timerListDurationArgument("Seconds or HH:MM:SS"),
        name: optionalFlag(Flag.String("name"), "Name, such as Pasta"),
        target: targetConfig("timer_list"),
      },
      (input) =>
        Effect.gen(function* () {
          const duration = yield* parseDuration(input.duration);

          yield* printResponse(
            TimerList.createTimer(
              toTarget("timer_list", input.target),
              duration,
              Option.getOrUndefined(input.name),
            ),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Start a new timer and print its timer_id as JSON, keyed by entity ID",
      ),
    ),
    Command.make(
      "get",
      {
        status: Flag.Literals("status", TimerListStatus.literals).pipe(
          Flag.withDescription(
            "Only timers with this status; repeat for more (default: all)",
          ),
          Flag.atLeast(0),
        ),
        target: targetConfig("timer_list"),
      },
      (input) =>
        printResponse(
          TimerList.getTimers(
            toTarget("timer_list", input.target),
            input.status.length > 0 ? input.status : undefined,
          ),
        ).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Print each list's timers as JSON, keyed by entity ID",
      ),
    ),
    timerListTimerCommand("pause", TimerList.pauseTimer, "Pause a timer"),
    timerListTimerCommand(
      "unpause",
      TimerList.unpauseTimer,
      "Start a paused timer again",
    ),
    timerListTimerCommand("cancel", TimerList.cancelTimer, "Cancel a timer"),
    timerListTimerCommand(
      "finish",
      TimerList.finishTimer,
      "Finish a timer now",
    ),
    timerListTimeCommand("add-time", TimerList.addTime, "Add time to a timer"),
    timerListTimeCommand(
      "subtract-time",
      TimerList.subtractTime,
      "Take time off a timer",
    ),
    timerListTimerCommand(
      "remove",
      TimerList.removeTimer,
      "Remove a timer from the list",
    ),
  ],
);

const schedule = domainCommand("schedule", undefined, "Schedule actions", [
  Command.make("get", { target: targetConfig("schedule") }, (input) =>
    Effect.gen(function* () {
      const response = yield* callAction(
        Schedule.getSchedule(toTarget("schedule", input.target)),
      );

      const schedules = yield* Schedule.schedulesFrom(response).pipe(
        Effect.mapError(
          (error) => new CommandError({ message: error.message }),
        ),
      );

      yield* printJson(schedules);
    }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Print each schedule's week as JSON, keyed by entity ID",
    ),
  ),
  reloadCommand("schedule", Schedule.reload),
]);

const entityIdsFlag = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.atLeast(0));

const nonEmpty = <A>(items: ReadonlyArray<A>) =>
  Option.some(items).pipe(Option.filter((list) => list.length > 0));

const decodeGroupSet = Schema.decodeUnknownEffect(GroupSetData);

const objectIdArgument = Argument.String("object_id").pipe(
  Argument.withDescription("Group ID, without group."),
);

const group = domainCommand("group", undefined, "Group actions", [
  Command.make(
    "set",
    {
      objectId: objectIdArgument,
      name: optionalFlag(Flag.String("name"), "Group name"),
      icon: optionalFlag(Flag.String("icon"), "Icon, such as mdi:lamp"),
      all: optionalFlag(Flag.Boolean("all"), "On only when every member is on"),
      entities: entityIdsFlag(
        "entity",
        "Member entity ID, replacing the members; repeat for more",
      ),
      addEntities: entityIdsFlag("add-entity", "Entity ID to add"),
      removeEntities: entityIdsFlag("remove-entity", "Entity ID to remove"),
    },
    (input) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "group",
          decodeGroupSet({
            object_id: input.objectId,
            ...setFields({
              name: input.name,
              icon: input.icon,
              all: input.all,
              entities: nonEmpty(input.entities),
              add_entities: nonEmpty(input.addEntities),
              remove_entities: nonEmpty(input.removeEntities),
            }),
          }),
        );

        yield* callAction(Group.set(data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Create or change a group")),
  Command.make("remove", { objectId: objectIdArgument }, (input) =>
    callAction(Group.remove(input.objectId)).pipe(withBridge),
  ).pipe(Command.withDescription("Remove a group made with set")),
  reloadCommand("group", Group.reload),
]);

const entityIdsArgument = Argument.String("entity_id").pipe(
  Argument.withDescription(
    "Full entity ID, such as light.desk; repeat for more",
  ),
  Argument.atLeast(1),
);

const anyEntityCommand = (
  name: string,
  alias: string,
  toAction: (target: Target) => Action,
  description: string,
) =>
  Command.make(name, { target: targetConfig(undefined) }, (input) =>
    callAction(toAction(toTarget(undefined, input.target))).pipe(withBridge),
  ).pipe(Command.withAlias(alias), Command.withDescription(description));

const systemCommand = (
  name: string,
  toAction: () => Action,
  description: string,
) =>
  Command.make(name, {}, () => callAction(toAction()).pipe(withBridge)).pipe(
    Command.withDescription(description),
  );

const homeAssistant = domainCommand(
  "homeassistant",
  undefined,
  "Home Assistant actions",
  [
    anyEntityCommand(
      "turn-on",
      "on",
      HomeAssistantCore.turnOn,
      "Turn on entities in any domain",
    ),
    anyEntityCommand(
      "turn-off",
      "off",
      HomeAssistantCore.turnOff,
      "Turn off entities in any domain",
    ),
    anyEntityCommand(
      "toggle",
      "t",
      HomeAssistantCore.toggle,
      "Toggle entities in any domain",
    ),
    Command.make("update-entity", { entityIds: entityIdsArgument }, (input) =>
      callAction(HomeAssistantCore.updateEntity(input.entityIds)).pipe(
        withBridge,
      ),
    ).pipe(Command.withDescription("Refresh entities now")),
    Command.make(
      "restart",
      {
        safeMode: optionalFlag(
          Flag.Boolean("safe-mode"),
          "Restart in safe mode, without custom integrations",
        ),
      },
      (input) =>
        callAction(
          HomeAssistantCore.restart({
            safeMode: Option.getOrUndefined(input.safeMode),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Restart Home Assistant")),
    systemCommand("stop", HomeAssistantCore.stop, "Stop Home Assistant"),
    systemCommand(
      "check-config",
      HomeAssistantCore.checkConfig,
      "Check the configuration files",
    ),
    systemCommand(
      "reload-core-config",
      HomeAssistantCore.reloadCoreConfig,
      "Reload the core configuration, such as location and customisations",
    ),
    systemCommand(
      "reload-custom-templates",
      HomeAssistantCore.reloadCustomTemplates,
      "Reload custom Jinja templates",
    ),
    systemCommand(
      "reload-all",
      HomeAssistantCore.reloadAll,
      "Reload all YAML configuration",
    ),
    Command.make(
      "reload-config-entry",
      {
        entryId: Argument.String("entry_id").pipe(
          Argument.withDescription("Config entry ID"),
        ),
      },
      (input) =>
        callAction(HomeAssistantCore.reloadConfigEntry(input.entryId)).pipe(
          withBridge,
        ),
    ).pipe(Command.withDescription("Reload an integration's config entry")),
    systemCommand(
      "save-persistent-states",
      HomeAssistantCore.savePersistentStates,
      "Save states that are restored after a restart",
    ),
    Command.make(
      "set-location",
      {
        latitude: Argument.Finite("latitude").pipe(
          Argument.withDescription("Latitude from -90 to 90"),
        ),
        longitude: Argument.Finite("longitude").pipe(
          Argument.withDescription("Longitude from -180 to 180"),
        ),
        elevation: optionalFlag(Flag.Int("elevation"), "Elevation in metres"),
      },
      (input) =>
        Effect.gen(function* () {
          if (
            Math.abs(input.latitude) > 90 ||
            Math.abs(input.longitude) > 180
          ) {
            return yield* failWith(
              "latitude must be from -90 to 90 and longitude from -180 to 180",
            );
          }

          yield* callAction(
            HomeAssistantCore.setLocation(input.latitude, input.longitude, {
              elevation: Option.getOrUndefined(input.elevation),
            }),
          );
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Set the home location")),
  ],
);

// A command taking an entity name and one value argument.
const valueCommand = <A>(
  domain: string,
  name: string,
  argument: { readonly name: string; readonly description: string },
  parse: (value: string) => Effect.Effect<A, CommandError>,
  toAction: (target: Target, value: A) => Action,
  description: string,
) =>
  Command.make(
    name,
    {
      value: Argument.String(argument.name).pipe(
        Argument.withDescription(argument.description),
      ),
      target: targetConfig(domain),
    },
    (input) =>
      Effect.gen(function* () {
        const value = yield* parse(input.value);

        yield* callAction(toAction(toTarget(domain, input.target), value));
      }).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const onOffArgument = (value: string) =>
  value === "on" || value === "off"
    ? Effect.succeed(value === "on")
    : failWith("value must be on or off");

const decodeFanTurnOn = Schema.decodeUnknownEffect(FanTurnOnData);

const fanStepFlag = optionalFlag(
  Flag.Int("step"),
  "Percent to change by (default: the fan's own step)",
);

const fan = domainCommand("fan", undefined, "Fan actions", [
  Command.make(
    "turn-on",
    {
      percentage: optionalFlag(Flag.Int("percentage"), "Speed from 0 to 100"),
      preset_mode: optionalFlag(
        Flag.String("preset-mode"),
        "Preset mode, one of the fan's preset_modes",
      ),
      target: targetConfig("fan"),
    },
    ({ target, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "fan options",
          decodeFanTurnOn(setFields(flags)),
        );

        yield* callAction(Fan.turnOn(toTarget("fan", target), data));
      }).pipe(withBridge),
  ).pipe(Command.withAlias("on"), Command.withDescription("Turn on")),
  entityActionCommand("fan", "turn-off", Fan.turnOff, "Turn off").pipe(
    Command.withAlias("off"),
  ),
  entityActionCommand("fan", "toggle", Fan.toggle, "Toggle").pipe(
    Command.withAlias("t"),
  ),
  valueCommand(
    "fan",
    "percentage",
    { name: "percentage", description: "Speed from 0 to 100" },
    parsePercent,
    Fan.setPercentage,
    "Set the speed",
  ),
  ...(
    [
      ["increase-speed", Fan.increaseSpeed, "Speed up by a step"],
      ["decrease-speed", Fan.decreaseSpeed, "Slow down by a step"],
    ] as const
  ).map(([command, toAction, description]) =>
    Command.make(
      command,
      { step: fanStepFlag, target: targetConfig("fan") },
      (input) =>
        callAction(
          toAction(
            toTarget("fan", input.target),
            Option.getOrUndefined(input.step),
          ),
        ).pipe(withBridge),
    ).pipe(Command.withDescription(description)),
  ),
  valueCommand(
    "fan",
    "preset-mode",
    { name: "mode", description: "One of the fan's preset_modes" },
    Effect.succeed,
    Fan.setPresetMode,
    "Set the preset mode",
  ),
  valueCommand(
    "fan",
    "oscillate",
    { name: "state", description: "on or off" },
    onOffArgument,
    Fan.oscillate,
    "Turn oscillation on or off",
  ),
  valueCommand(
    "fan",
    "direction",
    { name: "direction", description: "forward or reverse" },
    (value) =>
      value === "forward" || value === "reverse"
        ? Effect.succeed(value)
        : failWith("direction must be forward or reverse"),
    Fan.setDirection,
    "Set the direction",
  ),
]);

const humidifier = domainCommand(
  "humidifier",
  undefined,
  "Humidifier actions",
  [
    ...toggleCommands("humidifier", Humidifier),
    valueCommand(
      "humidifier",
      "mode",
      { name: "mode", description: "One of the humidifier's available_modes" },
      Effect.succeed,
      Humidifier.setMode,
      "Set the mode",
    ),
    valueCommand(
      "humidifier",
      "humidity",
      { name: "humidity", description: "Target humidity from 0 to 100" },
      parsePercent,
      Humidifier.setHumidity,
      "Set the target humidity",
    ),
    ...stepCommands(
      "humidifier",
      "humidifier.humidity",
      { increase: "increase-humidity", decrease: "decrease-humidity" },
      "target humidity",
      "Percent to change by (default: the entity's target_humidity_step, else 1)",
    ),
  ],
);

const waterHeater = domainCommand(
  "water_heater",
  undefined,
  "Water heater actions",
  [
    entityActionCommand(
      "water_heater",
      "turn-on",
      WaterHeater.turnOn,
      "Turn on",
    ).pipe(Command.withAlias("on")),
    entityActionCommand(
      "water_heater",
      "turn-off",
      WaterHeater.turnOff,
      "Turn off",
    ).pipe(Command.withAlias("off")),
    Command.make(
      "temperature",
      {
        temperature: Argument.String("temperature").pipe(
          Argument.withDescription("Target temperature in the entity's unit"),
        ),
        operationMode: optionalFlag(
          Flag.String("operation-mode"),
          "Also switch to this operation mode",
        ),
        target: targetConfig("water_heater"),
      },
      (input) =>
        Effect.gen(function* () {
          const temperature = yield* finiteNumber(input.temperature);

          yield* callAction(
            WaterHeater.setTemperature(
              toTarget("water_heater", input.target),
              temperature,
              { operationMode: Option.getOrUndefined(input.operationMode) },
            ),
          );
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Set the target temperature")),
    ...stepCommands(
      "water_heater",
      "water_heater.temperature",
      { increase: "increase-temperature", decrease: "decrease-temperature" },
      "target temperature",
      "Degrees to change by (default: the entity's target_temp_step, else 0.5 °C or 1 °F)",
    ),
    valueCommand(
      "water_heater",
      "operation-mode",
      { name: "mode", description: "One of the entity's operation_list" },
      Effect.succeed,
      WaterHeater.setOperationMode,
      "Set the operation mode",
    ),
    valueCommand(
      "water_heater",
      "away-mode",
      { name: "state", description: "on or off" },
      onOffArgument,
      WaterHeater.setAwayMode,
      "Turn away mode on or off",
    ),
  ],
);

const simpleCommands = (
  domain: string,
  commands: ReadonlyArray<
    readonly [string, (target: Target) => Action, string]
  >,
) =>
  commands.map(([name, toAction, description]) =>
    entityActionCommand(domain, name, toAction, description),
  );

// Checks the target matches something Home Assistant will answer for first:
// it skips unavailable entities and only says nothing matched, not why.
const callResponseAction = Effect.fn("callResponseAction")(function* (
  action: Action,
) {
  const [domain = ""] = action.action.split(".");

  if (action.target !== undefined) {
    const updates = yield* getEntities(action.target, domain);

    if (updates.length === 0) {
      return yield* failWith(`The target matches no ${domain} entity`);
    }

    if (updates.every(({ state }) => state.state === "unavailable")) {
      const ids = updates.map(({ state }) => state.entity_id).join(", ");

      return yield* failWith(
        `Home Assistant won't answer for unavailable entities: ${ids}`,
      );
    }
  }

  return yield* callAction(action);
});

const printResponse = (action: Action) =>
  callResponseAction(action).pipe(Effect.flatMap(printJson));

const decodePlayMedia = Schema.decodeUnknownEffect(MediaPlayerPlayMediaData);

const mediaLocationFlags = {
  mediaContentType: optionalFlag(
    Flag.String("content-type"),
    "Media content type, from a browse response",
  ),
  mediaContentId: optionalFlag(
    Flag.String("content-id"),
    "Media content ID, from a browse response",
  ),
};

const mediaPlayer = domainCommand(
  "media_player",
  "mp",
  "Media player actions",
  [
    ...toggleCommands("media_player", MediaPlayer),
    ...simpleCommands("media_player", [
      ["play", MediaPlayer.play, "Play"],
      ["pause", MediaPlayer.pause, "Pause"],
      ["play-pause", MediaPlayer.playPause, "Play or pause"],
      ["stop", MediaPlayer.stop, "Stop"],
      ["next", MediaPlayer.nextTrack, "Next track"],
      ["previous", MediaPlayer.previousTrack, "Previous track"],
    ]),
    nativeStepCommand(
      "media_player",
      "media_player.volume",
      "volume-up",
      "increase",
      MediaPlayer.volumeUp,
      "Turn the volume up",
      "Volume to add, from 0 to 1 (default: the player's own step)",
    ),
    nativeStepCommand(
      "media_player",
      "media_player.volume",
      "volume-down",
      "decrease",
      MediaPlayer.volumeDown,
      "Turn the volume down",
      "Volume to take away, from 0 to 1 (default: the player's own step)",
    ),
    ...simpleCommands("media_player", [
      ["clear-playlist", MediaPlayer.clearPlaylist, "Clear the playlist"],
      ["unjoin", MediaPlayer.unjoin, "Leave the player's group"],
    ]),
    valueCommand(
      "media_player",
      "volume",
      { name: "volume", description: "Volume from 0 to 1" },
      (value) => {
        const volume = parseInputNumberValue(value);

        return volume !== undefined && volume >= 0 && volume <= 1
          ? Effect.succeed(volume)
          : failWith("volume must be a number from 0 to 1");
      },
      MediaPlayer.setVolume,
      "Set the volume",
    ),
    valueCommand(
      "media_player",
      "mute",
      { name: "state", description: "on or off" },
      onOffArgument,
      MediaPlayer.mute,
      "Mute or unmute",
    ),
    valueCommand(
      "media_player",
      "seek",
      { name: "position", description: "Position in seconds" },
      (value) => {
        const position = parseInputNumberValue(value);

        return position !== undefined && position >= 0
          ? Effect.succeed(position)
          : failWith("position must be a number of seconds from 0");
      },
      MediaPlayer.seek,
      "Seek to a position",
    ),
    valueCommand(
      "media_player",
      "source",
      { name: "source", description: "One of the player's source_list" },
      Effect.succeed,
      MediaPlayer.selectSource,
      "Select the input source",
    ),
    valueCommand(
      "media_player",
      "sound-mode",
      { name: "mode", description: "One of the player's sound_mode_list" },
      Effect.succeed,
      MediaPlayer.selectSoundMode,
      "Select the sound mode",
    ),
    valueCommand(
      "media_player",
      "shuffle",
      { name: "state", description: "on or off" },
      onOffArgument,
      MediaPlayer.setShuffle,
      "Turn shuffle on or off",
    ),
    valueCommand(
      "media_player",
      "repeat",
      { name: "mode", description: "off, all or one" },
      (value) =>
        value === "off" || value === "all" || value === "one"
          ? Effect.succeed(value)
          : failWith("repeat must be off, all or one"),
      MediaPlayer.setRepeat,
      "Set the repeat mode",
    ),
    Command.make(
      "play-media",
      {
        media_content_id: Argument.String("content_id").pipe(
          Argument.withDescription("Media to play, such as a URL"),
        ),
        media_content_type: Flag.String("content-type").pipe(
          Flag.withDescription("Media type, such as music or url"),
          Flag.withDefault("music"),
        ),
        enqueue: optionalFlag(
          Flag.Literals("enqueue", ["play", "next", "add", "replace"]),
          "Queue behaviour (default: play)",
        ),
        announce: optionalFlag(
          Flag.Boolean("announce"),
          "Pause what's playing to announce the media",
        ),
        target: targetConfig("media_player"),
      },
      ({ target, media_content_id, media_content_type, ...flags }) =>
        Effect.gen(function* () {
          const data = yield* decodeData(
            "media",
            decodePlayMedia({
              media_content_id,
              media_content_type,
              ...setFields(flags),
            }),
          );

          yield* callAction(
            MediaPlayer.playMedia(toTarget("media_player", target), data),
          );
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Play media")),
    Command.make(
      "join",
      {
        members: Flag.String("member").pipe(
          Flag.withDescription(
            "Player to group with these, as an entity ID, object ID or name; repeat for more",
          ),
          Flag.atLeast(1),
        ),
        target: targetConfig("media_player"),
      },
      (input) =>
        Effect.gen(function* () {
          const members = yield* Effect.forEach(
            input.members,
            resolveMediaPlayer,
          );

          yield* callAction(
            MediaPlayer.join(toTarget("media_player", input.target), members),
          );
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Group other players with these")),
    Command.make(
      "browse",
      { ...mediaLocationFlags, target: targetConfig("media_player") },
      ({ target, ...location }) =>
        printResponse(
          MediaPlayer.browseMedia(toTarget("media_player", target), {
            mediaContentType: Option.getOrUndefined(location.mediaContentType),
            mediaContentId: Option.getOrUndefined(location.mediaContentId),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Print the player's media library as JSON")),
    Command.make(
      "search",
      {
        query: Argument.String("query").pipe(
          Argument.withDescription("Text to search for"),
        ),
        ...mediaLocationFlags,
        target: targetConfig("media_player"),
      },
      ({ target, query, ...location }) =>
        printResponse(
          MediaPlayer.search(toTarget("media_player", target), query, {
            mediaContentType: Option.getOrUndefined(location.mediaContentType),
            mediaContentId: Option.getOrUndefined(location.mediaContentId),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Search the player's media, printing JSON")),
  ],
);

const decodeJsonValue = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Json),
);

const vacuum = domainCommand("vacuum", undefined, "Vacuum actions", [
  ...simpleCommands("vacuum", [
    ["start", Vacuum.start, "Start cleaning"],
    ["pause", Vacuum.pause, "Pause cleaning"],
    ["stop", Vacuum.stop, "Stop cleaning"],
    ["return-to-base", Vacuum.returnToBase, "Go back to the dock"],
    ["locate", Vacuum.locate, "Make the vacuum sound so you can find it"],
    ["clean-spot", Vacuum.cleanSpot, "Clean the spot it's on"],
  ]),
  Command.make(
    "clean-area",
    {
      areas: Flag.String("clean-area").pipe(
        Flag.withDescription("Area ID to clean; repeat for more"),
        Flag.atLeast(1),
      ),
      target: targetConfig("vacuum"),
    },
    (input) =>
      callAction(
        Vacuum.cleanArea(toTarget("vacuum", input.target), input.areas),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Clean areas")),
  valueCommand(
    "vacuum",
    "fan-speed",
    { name: "speed", description: "One of the vacuum's fan_speed_list" },
    Effect.succeed,
    Vacuum.setFanSpeed,
    "Set the fan speed",
  ),
  Command.make(
    "send-command",
    {
      command: Argument.String("command").pipe(
        Argument.withDescription("Command the integration understands"),
      ),
      params: optionalFlag(
        Flag.String("params"),
        'Parameters as JSON, such as {"speed":2}',
      ),
      target: targetConfig("vacuum"),
    },
    (input) =>
      Effect.gen(function* () {
        const params = yield* parseOptional(input.params, (json) =>
          decodeData("params", decodeJsonValue(json)),
        );

        yield* callAction(
          Vacuum.sendCommand(
            toTarget("vacuum", input.target),
            input.command,
            params,
          ),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Send a raw command")),
]);

const lawnMower = domainCommand("lawn_mower", undefined, "Lawn mower actions", [
  ...simpleCommands("lawn_mower", [
    ["start", LawnMower.startMowing, "Start mowing"],
    ["pause", LawnMower.pause, "Pause mowing"],
    ["stop", LawnMower.stop, "Stop mowing"],
    ["dock", LawnMower.dock, "Go back to the dock"],
  ]),
]);

const codeCommands = (
  domain: string,
  commands: ReadonlyArray<
    readonly [string, (target: Target, options: LockOptions) => Action, string]
  >,
) =>
  commands.map(([name, toAction, description]) =>
    Command.make(
      name,
      { code: codeFlag, target: targetConfig(domain) },
      (input) =>
        callAction(
          toAction(toTarget(domain, input.target), {
            code: Option.getOrUndefined(input.code),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription(description)),
  );

const alarm = domainCommand(
  "alarm_control_panel",
  "alarm",
  "Alarm control panel actions",
  codeCommands("alarm_control_panel", [
    ["disarm", AlarmControlPanel.disarm, "Disarm"],
    ["arm-home", AlarmControlPanel.armHome, "Arm for when you're home"],
    ["arm-away", AlarmControlPanel.armAway, "Arm for when you're away"],
    ["arm-night", AlarmControlPanel.armNight, "Arm for the night"],
    ["arm-vacation", AlarmControlPanel.armVacation, "Arm for a holiday"],
    [
      "arm-custom-bypass",
      AlarmControlPanel.armCustomBypass,
      "Arm with the panel's bypassed zones",
    ],
    ["trigger", AlarmControlPanel.trigger, "Set off the alarm"],
  ]),
);

const updateJsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print as JSON"),
  Flag.withDefault(false),
);

const updateFailure = (action: string) => (error: HomeAssistantError) =>
  failWith(`could not ${action}: ${error.message}`);

// Every update entity without a target. Exclusions alone leave out nothing.
const optionalUpdateTarget = (input: TargetInput) => {
  const target = toTarget("update", input);

  if (!isEmptyTarget(target)) {
    return Effect.succeed(target);
  }

  return target.exclude === undefined ? Effect.undefined : noTarget(target);
};

// The installed version, then the latest when it differs.
const updateVersions = (update: UpdateStatus) =>
  update.latest_version === null ||
  update.latest_version === update.installed_version
    ? (update.installed_version ?? "")
    : `${update.installed_version ?? "?"} -> ${update.latest_version}`;

const releaseNotesMessageLine = (
  message: UpdateDetails["release_notes_messages"][number],
) => {
  const label = Match.value(message.severity).pipe(
    Match.when("warning", () => "Warning"),
    Match.when("error", () => "Error"),
    Match.when("info", () => "Info"),
    Match.exhaustive,
  );

  return `${label}: ${message.message}`;
};

const updateDetailLines = (update: UpdateDetails) => {
  const fields: ReadonlyArray<readonly [string, string | null]> = [
    ["Title", update.title],
    ["Integration", update.integration],
    ["State", update.in_progress ? "installing" : update.state],
    ["Installed", update.installed_version],
    ["Latest", update.latest_version],
    ["Skipped", update.skipped_version],
    ["Progress", update.update_percentage?.toString() ?? null],
    ["Auto update", update.auto_update ? "on" : null],
    ["Features", update.features.join(", ") || null],
    ["Release", update.release_url],
    ["Summary", update.release_summary],
  ];

  return [
    `${update.name} (${update.entity_id})`,
    ...fields.flatMap(([label, value]) =>
      value === null ? [] : [`${label}: ${value}`],
    ),
    ...(update.release_notes_messages.length === 0
      ? []
      : ["", ...update.release_notes_messages.map(releaseNotesMessageLine)]),
    ...(update.release_notes === null
      ? []
      : ["", "Release notes:", update.release_notes]),
  ];
};

const update = domainCommand("update", undefined, "Update actions", [
  Command.make(
    "list",
    {
      available: Flag.Boolean("available").pipe(
        Flag.withDescription(
          "Only those with a newer version waiting that isn't skipped",
        ),
        Flag.withDefault(false),
      ),
      json: updateJsonFlag,
      target: targetConfig("update"),
    },
    (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;
        const target = yield* optionalUpdateTarget(input.target);

        const updates = yield* client
          .GetUpdates({ target, available: input.available })
          .pipe(
            Effect.catchTag(
              "HomeAssistantError",
              updateFailure("list updates"),
            ),
          );

        yield* input.json
          ? Console.log(JSON.stringify(updates))
          : Effect.forEach(updates, (item) =>
              Console.log(
                [
                  item.entity_id,
                  item.name,
                  item.in_progress ? "installing" : item.state,
                  updateVersions(item),
                ].join("\t"),
              ),
            );
      }).pipe(withBridge),
  ).pipe(
    Command.withAlias("ls"),
    Command.withDescription(
      "List every update Home Assistant offers, or the target's: entity ID, name, state and versions",
    ),
  ),
  Command.make(
    "get",
    { json: updateJsonFlag, target: targetConfig("update") },
    (input) =>
      Effect.gen(function* () {
        const target = toTarget("update", input.target);

        if (isEmptyTarget(target)) {
          return yield* noTarget(target);
        }

        const client = yield* BridgeClient;

        const details = yield* client
          .GetUpdate({ target })
          .pipe(
            Effect.catchTag(
              "HomeAssistantError",
              updateFailure("read the update"),
            ),
          );

        yield* Console.log(
          input.json
            ? JSON.stringify(details)
            : updateDetailLines(details).join("\n"),
        );
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Show one update in full, with its integration, release notes and any message Home Assistant shows with them",
    ),
  ),
  Command.make(
    "check",
    { json: updateJsonFlag, target: targetConfig("update") },
    (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;
        const target = yield* optionalUpdateTarget(input.target);

        const result = yield* client
          .CheckUpdates({ target })
          .pipe(
            Effect.catchTag(
              "HomeAssistantError",
              updateFailure("check for updates"),
            ),
          );

        const supervisor = {
          checked:
            "The Supervisor checked for updates and reloaded the app store",
          "no-supervisor": "There's no Supervisor to check",
          "not-admin":
            "The Supervisor wasn't asked: the bridge's token isn't an admin's",
        }[result.supervisor];

        yield* Console.log(
          input.json
            ? JSON.stringify(result)
            : `${supervisor}.\nAsked ${result.entities.length} update ${result.entities.length === 1 ? "entity" : "entities"} to check again; list them in a few seconds to see what changed.`,
        );
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Check for updates, as Settings > Updates does: the Supervisor first, with an admin token, then each update entity, or the target's",
    ),
  ),
  Command.make(
    "install",
    {
      version: optionalFlag(
        Flag.String("version"),
        "Version to install (default: the latest)",
      ),
      backup: optionalFlag(
        Flag.Boolean("backup"),
        "Back up first, where the integration supports it",
      ),
      target: targetConfig("update"),
    },
    (input) =>
      callAction(
        Update.install(toTarget("update", input.target), {
          version: Option.getOrUndefined(input.version),
          backup: Option.getOrUndefined(input.backup),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Install the update")),
  ...simpleCommands("update", [
    ["skip", Update.skip, "Skip this version"],
    ["clear-skipped", Update.clearSkipped, "Stop skipping the version"],
  ]),
]);

const decodeJsonObject = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

const parseJsonObject = (label: string) => (json: string) =>
  decodeData(label, decodeJsonObject(json));

const titleFlag = optionalFlag(Flag.String("title"), "Title");

const messageArgument = Argument.String("message").pipe(
  Argument.withDescription("Message text"),
);

const notify = domainCommand("notify", undefined, "Notification actions", [
  Command.make(
    "send-message",
    {
      message: messageArgument,
      title: titleFlag,
      target: targetConfig("notify"),
    },
    (input) =>
      callAction(
        Notify.sendMessage(toTarget("notify", input.target), {
          message: input.message,
          title: Option.getOrUndefined(input.title),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Send a message to a notify entity")),
  Command.make(
    "legacy",
    {
      service: Argument.String("action").pipe(
        Argument.withDescription(
          "Notify action without notify., such as mobile_app_pixel",
        ),
      ),
      message: messageArgument,
      title: titleFlag,
      data: optionalFlag(
        Flag.String("data"),
        "Extra data for the integration, as a JSON object",
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const data = yield* parseOptional(input.data, parseJsonObject("data"));

        yield* callAction(
          Notify.legacy(input.service, {
            message: input.message,
            title: Option.getOrUndefined(input.title),
            data,
          }),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Send through a legacy notify action")),
]);

const persistentNotification = domainCommand(
  "persistent_notification",
  "pn",
  "Persistent notification actions",
  [
    Command.make(
      "create",
      {
        message: messageArgument,
        title: titleFlag,
        notificationId: optionalFlag(
          Flag.String("id"),
          "Notification ID; reusing one replaces that notification",
        ),
      },
      (input) =>
        callAction(
          PersistentNotification.create({
            message: input.message,
            title: Option.getOrUndefined(input.title),
            notificationId: Option.getOrUndefined(input.notificationId),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Show a notification in Home Assistant")),
    Command.make(
      "dismiss",
      {
        notificationId: Argument.String("id").pipe(
          Argument.withDescription("Notification ID"),
        ),
      },
      (input) =>
        callAction(PersistentNotification.dismiss(input.notificationId)).pipe(
          withBridge,
        ),
    ).pipe(Command.withDescription("Dismiss a notification")),
    systemCommand(
      "dismiss-all",
      PersistentNotification.dismissAll,
      "Dismiss every notification",
    ),
  ],
);

const tts = domainCommand("tts", undefined, "Text-to-speech actions", [
  Command.make(
    "speak",
    {
      message: messageArgument,
      mediaPlayer: mediaPlayerFlag("Media player to speak on"),
      language: optionalFlag(
        Flag.String("language"),
        "Language, such as en-GB",
      ),
      cache: optionalFlag(
        Flag.Boolean("cache"),
        "Cache the audio (the default); --no-cache skips it",
      ),
      options: optionalFlag(
        Flag.String("options"),
        "Engine options, such as a voice, as a JSON object",
      ),
      target: targetConfig("tts"),
    },
    (input) =>
      Effect.gen(function* () {
        const options = yield* parseOptional(
          input.options,
          parseJsonObject("options"),
        );

        const mediaPlayer = yield* resolveMediaPlayer(input.mediaPlayer);

        yield* callAction(
          Tts.speak(toTarget("tts", input.target), mediaPlayer, input.message, {
            language: Option.getOrUndefined(input.language),
            cache: Option.getOrUndefined(input.cache),
            options,
          }),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Speak a message on a media player")),
  Command.make(
    "clear-cache",
    {
      days: optionalFlag(
        Flag.Int("days"),
        "Only clear audio older than this many days, from 1 to 3650 (default: all of it)",
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const days = Option.getOrUndefined(input.days);

        if (days !== undefined && (days < 1 || days > 3650)) {
          return yield* failWith("days must be from 1 to 3650");
        }

        yield* callAction(Tts.clearCache(days));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Clear the speech cache")),
]);

const todoStatusFlag = Flag.Literals("status", ["needs_action", "completed"]);

const decodeTodoItemFields = Schema.decodeUnknownEffect(TodoItemFields);

const todoFieldFlags = {
  due_date: optionalFlag(Flag.String("due-date"), "Due date as YYYY-MM-DD"),
  due_datetime: optionalFlag(
    Flag.String("due-datetime"),
    'Due date and time, such as "2026-10-01 18:30"',
  ),
  description: optionalFlag(Flag.String("description"), "Description"),
};

const itemArgument = Argument.String("item").pipe(
  Argument.withDescription("Item name or UID"),
);

const todo = domainCommand("todo", undefined, "To-do list actions", [
  Command.make(
    "get",
    {
      status: todoStatusFlag.pipe(
        Flag.withDescription("Only items with this status; repeat for both"),
        Flag.atLeast(0),
      ),
      target: targetConfig("todo"),
    },
    (input) =>
      printResponse(
        Todo.getItems(
          toTarget("todo", input.target),
          input.status.length > 0 ? input.status : undefined,
        ),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Print the list's items as JSON")),
  Command.make(
    "add",
    {
      item: Argument.String("item").pipe(Argument.withDescription("Item name")),
      ...todoFieldFlags,
      target: targetConfig("todo"),
    },
    ({ target, item, ...flags }) =>
      Effect.gen(function* () {
        const fields = yield* decodeData(
          "item",
          decodeTodoItemFields(setFields(flags)),
        );

        yield* callAction(Todo.addItem(toTarget("todo", target), item, fields));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Add an item")),
  Command.make(
    "update",
    {
      item: itemArgument,
      rename: optionalFlag(Flag.String("rename"), "New name"),
      status: optionalFlag(todoStatusFlag, "New status"),
      ...todoFieldFlags,
      target: targetConfig("todo"),
    },
    ({ target, item, rename, status, ...flags }) =>
      Effect.gen(function* () {
        const fields = yield* decodeData(
          "item",
          decodeTodoItemFields(setFields(flags)),
        );

        yield* callAction(
          Todo.updateItem(toTarget("todo", target), item, {
            ...fields,
            rename: Option.getOrUndefined(rename),
            status: Option.getOrUndefined(status),
          }),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Change an item")),
  Command.make(
    "remove",
    {
      items: Flag.String("item").pipe(
        Flag.withDescription("Item name or UID; repeat for more"),
        Flag.atLeast(1),
      ),
      target: targetConfig("todo"),
    },
    (input) =>
      callAction(
        Todo.removeItem(toTarget("todo", input.target), input.items),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Remove items")),
  entityActionCommand(
    "todo",
    "remove-completed",
    Todo.removeCompletedItems,
    "Remove completed items",
  ),
]);

const isDateOnly = (value: string) => /^\d{4}-\d{1,2}-\d{1,2}$/.test(value);

const calendarWhen = (input: {
  readonly start: Option.Option<string>;
  readonly end: Option.Option<string>;
  readonly inDays: Option.Option<number>;
  readonly inWeeks: Option.Option<number>;
}): Effect.Effect<CalendarEventWhen, CommandError> => {
  const set = [
    Option.isSome(input.start) || Option.isSome(input.end),
    Option.isSome(input.inDays),
    Option.isSome(input.inWeeks),
  ].filter(Boolean).length;

  if (set !== 1) {
    return failWith("set --start and --end, --in-days or --in-weeks");
  }

  if (Option.isSome(input.inDays)) {
    return Effect.succeed({ in: { days: input.inDays.value } });
  }

  if (Option.isSome(input.inWeeks)) {
    return Effect.succeed({ in: { weeks: input.inWeeks.value } });
  }

  if (Option.isNone(input.start) || Option.isNone(input.end)) {
    return failWith("set both --start and --end");
  }

  const start = input.start.value;

  const end = input.end.value;

  if (isDateOnly(start) !== isDateOnly(end)) {
    return failWith("--start and --end must both be dates or both date-times");
  }

  return Effect.succeed(
    isDateOnly(start)
      ? { startDate: start, endDate: end }
      : { startDateTime: start, endDateTime: end },
  );
};

const calendar = domainCommand("calendar", undefined, "Calendar actions", [
  Command.make(
    "events",
    {
      days: Flag.Int("days").pipe(
        Flag.withDescription("Days ahead to read, from now"),
        Flag.withDefault(7),
      ),
      target: targetConfig("calendar"),
    },
    (input) =>
      Effect.gen(function* () {
        if (input.days < 1) {
          return yield* failWith("days must be at least 1");
        }

        const start = new Date();

        const response = yield* callResponseAction(
          Calendar.getEvents(toTarget("calendar", input.target), {
            start,
            end: new Date(start.getTime() + input.days * 86_400_000),
          }),
        );

        const events = yield* Calendar.eventsFrom(response).pipe(
          Effect.mapError(
            (error) => new CommandError({ message: error.message }),
          ),
        );

        yield* printJson(events);
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Print upcoming events as JSON, keyed by calendar entity ID",
    ),
  ),
  Command.make(
    "create-event",
    {
      summary: Argument.String("summary").pipe(
        Argument.withDescription("Event title"),
      ),
      start: optionalFlag(
        Flag.String("start"),
        "Start date (all day) or date and time",
      ),
      end: optionalFlag(
        Flag.String("end"),
        "End date (exclusive, all day) or date and time",
      ),
      inDays: optionalFlag(
        Flag.Int("in-days"),
        "All day, this many days from today",
      ),
      inWeeks: optionalFlag(
        Flag.Int("in-weeks"),
        "All day, this many weeks from today",
      ),
      description: optionalFlag(Flag.String("description"), "Description"),
      location: optionalFlag(Flag.String("location"), "Location"),
      target: targetConfig("calendar"),
    },
    (input) =>
      Effect.gen(function* () {
        const when = yield* calendarWhen(input);

        yield* callAction(
          CalendarActions.createEvent(
            toTarget("calendar", input.target),
            input.summary,
            when,
            {
              description: Option.getOrUndefined(input.description),
              location: Option.getOrUndefined(input.location),
            },
          ),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Add an event")),
]);

const weather = domainCommand("weather", undefined, "Weather actions", [
  Command.make(
    "forecast",
    {
      type: Flag.Literals("type", ["daily", "hourly", "twice_daily"]).pipe(
        Flag.withDescription("Forecast type"),
        Flag.withDefault("daily"),
      ),
      target: targetConfig("weather"),
    },
    (input) =>
      printResponse(
        Weather.getForecasts(toTarget("weather", input.target), input.type),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Print the forecast as JSON")),
]);

const languageFlag = optionalFlag(
  Flag.String("language"),
  "Language, such as en",
);

const agentFlag = optionalFlag(
  Flag.String("agent-id"),
  "Conversation agent (default: Home Assistant)",
);

const conversation = domainCommand(
  "conversation",
  undefined,
  "Conversation actions",
  [
    Command.make(
      "process",
      {
        text: Argument.String("text").pipe(
          Argument.withDescription(
            'What to say, such as "turn on the desk light"',
          ),
        ),
        language: languageFlag,
        agentId: agentFlag,
        conversationId: optionalFlag(
          Flag.String("conversation-id"),
          "Continue this conversation",
        ),
      },
      (input) =>
        printResponse(
          Conversation.process(input.text, {
            language: Option.getOrUndefined(input.language),
            agentId: Option.getOrUndefined(input.agentId),
            conversationId: Option.getOrUndefined(input.conversationId),
          }),
        ).pipe(withBridge),
    ).pipe(
      Command.withDescription("Send text to an agent and print the reply"),
    ),
    Command.make(
      "reload",
      { language: languageFlag, agentId: agentFlag },
      (input) =>
        callAction(
          Conversation.reload({
            language: Option.getOrUndefined(input.language),
            agentId: Option.getOrUndefined(input.agentId),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Reload the agent's intents")),
  ],
);

const taskArguments = {
  taskName: Argument.String("task_name").pipe(
    Argument.withDescription("Short name for the task"),
  ),
  instructions: Argument.String("instructions").pipe(
    Argument.withDescription("What to generate"),
  ),
};

const aiTask = domainCommand("ai_task", undefined, "AI task actions", [
  Command.make(
    "generate-data",
    {
      ...taskArguments,
      structure: optionalFlag(
        Flag.String("structure"),
        "Output structure as a JSON object of selectors",
      ),
      target: targetConfig("ai_task"),
    },
    (input) =>
      Effect.gen(function* () {
        const structure = yield* parseOptional(
          input.structure,
          parseJsonObject("structure"),
        );

        const target = toTarget("ai_task", input.target);

        if (isEmptyTarget(target) && target.exclude !== undefined) {
          return yield* noTarget(target);
        }

        // Without a target, Home Assistant uses the preferred AI task entity.
        const entityId = isEmptyTarget(target)
          ? undefined
          : yield* resolveOne("ai_task", target);

        yield* printResponse(
          AiTask.generateData(input.taskName, input.instructions, {
            entityId,
            structure,
          }),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Generate data and print it as JSON")),
  Command.make(
    "generate-image",
    { ...taskArguments, target: targetConfig("ai_task") },
    (input) =>
      Effect.gen(function* () {
        const entityId = yield* resolveOne(
          "ai_task",
          toTarget("ai_task", input.target),
        );

        yield* printResponse(
          AiTask.generateImage(entityId, input.taskName, input.instructions),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Generate an image and print its details")),
  Command.make(
    "clear-images",
    {
      days: optionalFlag(
        Flag.Int("days"),
        "Only delete images older than this many days",
      ),
    },
    (input) =>
      callAction(
        AiTask.clearImages({ days: Option.getOrUndefined(input.days) }),
      ).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Delete generated images. Needs an admin token and Home Assistant 2026.11 or newer",
    ),
  ),
]);

const image = domainCommand("image", undefined, "Image actions", [
  valueCommand(
    "image",
    "snapshot",
    {
      name: "filename",
      description: "Path on the Home Assistant host to save to",
    },
    Effect.succeed,
    Image.snapshot,
    "Save the image on the Home Assistant host",
  ),
]);

const collectionImageStepCommand = (
  name: string,
  toAction: (target: Target, options: CollectionImageStepOptions) => Action,
  description: string,
) =>
  Command.make(
    name,
    {
      wrap: optionalFlag(
        Flag.Boolean("wrap"),
        "Wrap round at the end (default: stops there)",
      ),
      target: targetConfig("image"),
    },
    (input) =>
      callAction(
        toAction(toTarget("image", input.target), {
          wrap: Option.getOrUndefined(input.wrap),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const collectionImage = domainCommand(
  "collection_image",
  undefined,
  "Image Collection actions. Needs Home Assistant 2027.1 or newer",
  [
    Command.make(
      "select-image",
      {
        media_content_id: Argument.String("content_id").pipe(
          Argument.withDescription(
            "Media source ID of the image, such as media-source://media_source/local/beach.jpg",
          ),
        ),
        media_content_type: Flag.String("content-type").pipe(
          Flag.withDescription(
            "Content type to send; Home Assistant works the real one out itself",
          ),
          Flag.withDefault("image/jpeg"),
        ),
        target: targetConfig("image"),
      },
      ({ target, ...media }) =>
        callAction(
          CollectionImage.selectImage(toTarget("image", target), media),
        ).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Show an image, which doesn't have to be in the collection",
      ),
    ),
    entityActionCommand(
      "image",
      "select-first",
      CollectionImage.selectFirst,
      "Show the first image",
    ),
    entityActionCommand(
      "image",
      "select-last",
      CollectionImage.selectLast,
      "Show the last image",
    ),
    collectionImageStepCommand(
      "select-next",
      CollectionImage.selectNext,
      "Show the next image",
    ),
    collectionImageStepCommand(
      "select-previous",
      CollectionImage.selectPrevious,
      "Show the previous image",
    ),
    entityActionCommand(
      "image",
      "shuffle",
      CollectionImage.shuffle,
      "Show a random image",
    ),
  ],
);

const imageProcessing = domainCommand(
  "image_processing",
  undefined,
  "Image processing actions",
  [
    entityActionCommand(
      "image_processing",
      "scan",
      ImageProcessing.scan,
      "Process the image now",
    ),
  ],
);

const decodeDeviceTrackerSee = Schema.decodeUnknownEffect(DeviceTrackerSeeData);

const deviceTracker = domainCommand(
  "device_tracker",
  undefined,
  "Device tracker actions",
  [
    Command.make(
      "see",
      {
        mac: optionalFlag(Flag.String("mac"), "Device MAC address"),
        dev_id: optionalFlag(Flag.String("dev-id"), "Device ID"),
        host_name: optionalFlag(Flag.String("host-name"), "Host name"),
        location_name: optionalFlag(
          Flag.String("location-name"),
          "Zone name, home or not_home",
        ),
        latitude: optionalFlag(Flag.Finite("latitude"), "GPS latitude"),
        longitude: optionalFlag(Flag.Finite("longitude"), "GPS longitude"),
        gps_accuracy: optionalFlag(
          Flag.Int("gps-accuracy"),
          "GPS accuracy in metres",
        ),
        battery: optionalFlag(Flag.Int("battery"), "Battery percentage"),
      },
      ({ latitude, longitude, ...flags }) =>
        Effect.gen(function* () {
          if (Option.isSome(latitude) !== Option.isSome(longitude)) {
            return yield* failWith("set both --latitude and --longitude");
          }

          const data = yield* decodeData(
            "device",
            decodeDeviceTrackerSee(
              setFields({
                ...flags,
                gps: Option.all([latitude, longitude]),
              }),
            ),
          );

          yield* callAction(DeviceTracker.see(data));
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Report a legacy tracker's location")),
  ],
);

const alert = domainCommand(
  "alert",
  undefined,
  "Alert actions",
  toggleCommands("alert", Alert),
);

const utilityMeter = domainCommand(
  "utility_meter",
  undefined,
  "Utility meter actions",
  [
    Command.make("reset", { target: targetConfig("select") }, (input) =>
      Effect.gen(function* () {
        const updates = yield* getEntities(
          toTarget("select", input.target),
          "select",
        );

        const entityIds = updates
          .map(({ state }) => state.entity_id)
          .filter(isEntityIdIn("select"));

        if (entityIds.length === 0) {
          return yield* failWith("the target matches no tariff selects");
        }

        yield* callAction(UtilityMeter.reset(entityIds));
      }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Reset the meters behind tariff selects, such as select.energy",
      ),
    ),
    valueCommand(
      "sensor",
      "calibrate",
      { name: "value", description: "New meter reading" },
      finiteNumber,
      UtilityMeter.calibrate,
      "Set a meter sensor's reading",
    ),
  ],
);

// An ISO time, or a duration before now, such as "2 hours".
const parseTime = (label: string) => (value: string) =>
  Option.match(Schema.decodeOption(Schema.DurationFromString)(value), {
    onSome: (duration) =>
      Effect.succeed(
        new Date(Date.now() - Duration.toMillis(duration)).toISOString(),
      ),
    onNone: () => {
      const time = Date.parse(value);

      return Number.isNaN(time)
        ? failWith(
            `${label} must be an ISO time or a duration, such as "2 hours"`,
          )
        : Effect.succeed(new Date(time).toISOString());
    },
  });

const domainFilterFlag = optionalFlag(
  Flag.String("domain"),
  "Only entities in this domain, such as light",
);

const timeRangeConfig = {
  start: Flag.String("start").pipe(
    Flag.withDescription(
      'Start, as an ISO time or a duration before now, such as "2 hours"',
    ),
    Flag.withDefault("1 day"),
  ),
  end: optionalFlag(
    Flag.String("end"),
    "End, as an ISO time or a duration before now; now when left out",
  ),
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print JSON"),
    Flag.withDefault(false),
  ),
};

const limitFlag = (description: string) =>
  Flag.Int("limit").pipe(
    Flag.withDescription(description),
    Flag.filter(
      (limit) => limit > 0,
      () => "a number above 0",
    ),
    Flag.withDefault(1000),
  );

const parseTimeRange = (input: {
  readonly start: string;
  readonly end: Option.Option<string>;
}) =>
  Effect.all({
    start_time: parseTime("--start")(input.start),
    end_time: parseOptional(input.end, parseTime("--end")),
  });

// The target's entities and devices, or everything for an empty target.
const optionalTarget = (target: Target) =>
  isEmptyTarget(target) ? undefined : target;

const logbookLine = (entry: LogbookEntry) =>
  [
    entry.when,
    [entry.name ?? entry.entity_id ?? "", entry.message ?? entry.state ?? ""]
      .filter((part) => part !== "")
      .join(" "),
  ].join("\t");

const historyCommand = domainCommand(
  "history",
  undefined,
  "Read recorded entity history",
  [
    Command.make(
      "get",
      {
        ...timeRangeConfig,
        domain: domainFilterFlag,
        limit: limitFlag("Most states to print for each entity, newest kept"),
        attributes: Flag.Boolean("attributes").pipe(
          Flag.withDescription("Include attributes in --json"),
          Flag.withDefault(false),
        ),
        allChanges: Flag.Boolean("all-changes").pipe(
          Flag.withDescription(
            "Include changes to attributes only, for entities that leave them out by default",
          ),
          Flag.withDefault(false),
        ),
        target: targetConfig(undefined),
      },
      (input) =>
        Effect.gen(function* () {
          const target = toTarget(undefined, input.target);

          if (isEmptyTarget(target)) {
            return yield* noTarget(target);
          }

          const range = yield* parseTimeRange(input);
          const client = yield* BridgeClient;

          const { states: history, truncated } = yield* client
            .GetHistory({
              target,
              domain: Option.getOrUndefined(input.domain),
              ...range,
              // Only JSON prints them.
              attributes: input.attributes && input.json,
              all_changes: input.allChanges,
              limit: input.limit,
            })
            .pipe(
              Effect.catchTags({
                HomeAssistantError: (error) =>
                  failWith(`could not read history: ${error.message}`),
                TargetError: (error) => failWith(error.message),
              }),
            );

          yield* Effect.forEach(
            Object.entries(truncated?.complete_from ?? {}),
            ([entityId, from]) =>
              Console.error(
                `${entityId}: older states left out, complete from ${from}; use --limit for more`,
              ),
          );

          if (input.json) {
            return yield* Console.log(JSON.stringify(history));
          }

          yield* Effect.forEach(Object.entries(history), ([entityId, states]) =>
            Effect.forEach(states, (state) =>
              Console.log(
                [state.last_changed, entityId, state.state].join("\t"),
              ),
            ),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Print the target's states, one line per change: time, entity ID and state",
      ),
    ),
  ],
);

const logbook = domainCommand("logbook", undefined, "Logbook actions", [
  Command.make(
    "get",
    {
      ...timeRangeConfig,
      domain: domainFilterFlag,
      limit: limitFlag("Most entries to print, newest kept"),
      target: targetConfig(undefined),
    },
    (input) =>
      Effect.gen(function* () {
        const range = yield* parseTimeRange(input);
        const client = yield* BridgeClient;

        const { entries, truncated } = yield* client
          .GetLogbook({
            target: optionalTarget(toTarget(undefined, input.target)),
            domain: Option.getOrUndefined(input.domain),
            ...range,
            limit: input.limit,
          })
          .pipe(
            Effect.catchTags({
              HomeAssistantError: (error) =>
                failWith(`could not read the logbook: ${error.message}`),
              TargetError: (error) => failWith(error.message),
            }),
          );

        if (truncated !== undefined) {
          yield* Console.error(
            `Older entries left out, complete from ${truncated.complete_from}; use --limit for more`,
          );
        }

        yield* input.json
          ? Console.log(JSON.stringify(entries))
          : Effect.forEach(entries, (entry) => Console.log(logbookLine(entry)));
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Print logbook entries for the target, or every entry without one",
    ),
  ),
  Command.make(
    "watch",
    {
      json: Flag.Boolean("json").pipe(
        Flag.withDescription("Print each entry as JSON"),
        Flag.withDefault(false),
      ),
      domain: domainFilterFlag,
      target: targetConfig(undefined),
    },
    (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;

        yield* client
          .WatchLogbook({
            target: optionalTarget(toTarget(undefined, input.target)),
            domain: Option.getOrUndefined(input.domain),
          })
          .pipe(
            Stream.catchTags({
              HomeAssistantError: (error) =>
                Stream.fromEffect(
                  failWith(`could not watch the logbook: ${error.message}`),
                ),
              TargetError: (error) =>
                Stream.fromEffect(failWith(error.message)),
            }),
            Stream.runForEach((entry) =>
              Console.log(
                input.json ? JSON.stringify(entry) : logbookLine(entry),
              ),
            ),
          );
      }).pipe(withBridge),
  ).pipe(
    Command.withAlias("w"),
    Command.withDescription(
      "Print new logbook entries for the target, or every entry without one",
    ),
  ),
  Command.make(
    "log",
    {
      name: Argument.String("name").pipe(
        Argument.withDescription(
          "Who or what the entry is about, such as Kitchen",
        ),
      ),
      message: Argument.String("message").pipe(
        Argument.withDescription("What happened, such as is being used"),
      ),
      entityId: optionalFlag(
        Flag.String("entity-id"),
        "Full entity ID to tie the entry to",
      ),
      domain: optionalFlag(
        Flag.String("domain"),
        "Domain whose icon the entry shows",
      ),
    },
    (input) =>
      callAction(
        Logbook.log(input.name, input.message, {
          entityId: Option.getOrUndefined(input.entityId),
          domain: Option.getOrUndefined(input.domain),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Add a logbook entry")),
]);

const systemLog = domainCommand("system_log", undefined, "System log actions", [
  Command.make(
    "write",
    {
      message: messageArgument,
      level: optionalFlag(
        Flag.Literals("level", SystemLogLevel.literals),
        "Log level (default: error)",
      ),
      logger: optionalFlag(
        Flag.String("logger"),
        "Logger name, such as mycomponent.myplatform",
      ),
    },
    (input) =>
      callAction(
        SystemLog.write(input.message, {
          level: Option.getOrUndefined(input.level),
          logger: Option.getOrUndefined(input.logger),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Write to the system log")),
  systemCommand("clear", SystemLog.clear, "Clear the system log"),
]);

const searchFlag = optionalFlag(
  Flag.String("search"),
  "Only show what fuzzily matches this text, as ha-bridge search does",
);

const logJsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print as JSON"),
  Flag.withDefault(false),
);

// A log that can't be read is reported plainly: a token without admin
// rights, no Supervisor or a Core too old for it.
const logFailures = (action: string) => ({
  HomeAssistantError: (error: HomeAssistantError) =>
    failWith(`could not ${action}: ${error.message}`),
  LogUnavailable: (error: LogUnavailable) => failWith(error.message),
});

const logStreamFailures = (action: string) => {
  const failures = logFailures(action);

  return {
    HomeAssistantError: (error: HomeAssistantError) =>
      Stream.fromEffect(failures.HomeAssistantError(error)),
    LogUnavailable: (error: LogUnavailable) =>
      Stream.fromEffect(failures.LogUnavailable(error)),
  };
};

const secondsIso = (seconds: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(seconds * 1000));

// Time, level, logger and latest message, with the number of times it
// happened when more than once.
const systemLogLine = (entry: SystemLogEntry) =>
  [
    secondsIso(entry.timestamp),
    entry.level,
    entry.name,
    [
      entry.message.at(-1) ?? "",
      entry.count > 1 ? `(${entry.count} times)` : "",
    ]
      .filter((part) => part !== "")
      .join(" "),
  ].join("\t");

const coreErrors = domainCommand(
  "errors",
  undefined,
  "Core's logged errors and warnings, as Settings > System > Logs lists them",
  [
    Command.make("get", { json: logJsonFlag, search: searchFlag }, (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;

        const entries = yield* client
          .GetSystemLog({ search: Option.getOrUndefined(input.search) })
          .pipe(Effect.catchTags(logFailures("read the system log")));

        yield* input.json
          ? Console.log(JSON.stringify(entries))
          : Effect.forEach(entries, (entry) =>
              Console.log(systemLogLine(entry)),
            );
      }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Print the errors and warnings Core keeps, newest first: time, level, logger and message",
      ),
    ),
    Command.make("watch", { json: logJsonFlag, search: searchFlag }, (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;

        yield* client
          .WatchSystemLog({ search: Option.getOrUndefined(input.search) })
          .pipe(
            Stream.catchTags(logStreamFailures("watch the system log")),
            Stream.runForEach((entry) =>
              Console.log(
                input.json ? JSON.stringify(entry) : systemLogLine(entry),
              ),
            ),
          );
      }).pipe(withBridge),
    ).pipe(
      Command.withAlias("w"),
      Command.withDescription(
        "Print each new error or warning, and each repeat of an earlier one",
      ),
    ),
  ],
);

// Flags follow the Home Assistant CLI's `ha <area> logs`. Its -v for
// verbose is left out, as -v is ha-bridge's version flag.
const linesFlag = optionalFlag(
  Flag.Int("lines").pipe(Flag.withAlias("n")),
  "How many of the latest records to show",
);

const bootFlag = optionalFlag(
  Flag.Int("boot").pipe(Flag.withAlias("b")),
  "A boot by offset: 0 for this one, -1 for the one before (see logs host boots)",
);

const latestFlag = Flag.Boolean("latest").pipe(
  Flag.withDescription("Only what was logged since Core last started"),
  Flag.withDefault(false),
);

const verboseFlag = Flag.Boolean("verbose").pipe(
  Flag.withDescription("Add the time, host and process to each line"),
  Flag.withDefault(false),
);

const integrationFlag = optionalFlag(
  Flag.String("integration"),
  "Only this integration's records, such as mqtt, including its libraries'",
);

const logLines = (lines: Option.Option<number>) =>
  Option.exists(lines, (value) => value <= 0)
    ? failWith("--lines must be a whole number above 0")
    : Effect.succeed(Option.getOrUndefined(lines));

const printRecords = (json: boolean) => (records: ReadonlyArray<string>) =>
  json
    ? Console.log(JSON.stringify(records))
    : Effect.forEach(records, (record) => Console.log(record));

const readLog = Effect.fn("readLog")(function* (
  request: LogRequest,
  json: boolean,
) {
  const client = yield* BridgeClient;

  const records = yield* client
    .GetLog(request)
    .pipe(
      Effect.catchTags(
        logFailures(`read the ${logSourceName(request.source)} log`),
      ),
    );

  yield* printRecords(json)(records);
});

const followLog = Effect.fn("followLog")(function* (
  request: WatchLogRequest,
  json: boolean,
) {
  const client = yield* BridgeClient;

  yield* client.WatchLog(request).pipe(
    Stream.catchTags(
      logStreamFailures(`watch the ${logSourceName(request.source)} log`),
    ),
    Stream.runForEach((record) =>
      Console.log(json ? JSON.stringify(record) : record),
    ),
  );
});

const getLogFlags = {
  json: logJsonFlag,
  search: searchFlag,
  lines: linesFlag,
  boot: bootFlag,
  verbose: verboseFlag,
};

const watchLogFlags = {
  json: logJsonFlag,
  search: searchFlag,
  lines: linesFlag,
  verbose: verboseFlag,
};

type GetLogInput = Command.Command.Config.Infer<typeof getLogFlags>;

type WatchLogInput = Command.Command.Config.Infer<typeof watchLogFlags>;

const getLogRequest = (source: LogSource, input: GetLogInput) =>
  Effect.map(logLines(input.lines), (lines) => ({
    source,
    lines,
    boot: Option.getOrUndefined(input.boot),
    verbose: input.verbose,
    search: Option.getOrUndefined(input.search),
  }));

const watchLogRequest = (source: LogSource, input: WatchLogInput) =>
  Effect.map(logLines(input.lines), (lines) => ({
    source,
    lines,
    verbose: input.verbose,
    search: Option.getOrUndefined(input.search),
  }));

const getLogDescription = (name: string) =>
  `Print ${name}'s latest log records, oldest first`;

const watchLogDescription = (name: string) =>
  `Print ${name}'s latest log records, then each new one`;

// `get` and `watch` for a log the Supervisor serves.
const supervisorLogCommands = (source: LogArea, name: string) =>
  [
    Command.make("get", getLogFlags, (input) =>
      Effect.flatMap(getLogRequest(source, input), (request) =>
        readLog(request, input.json),
      ).pipe(withBridge),
    ).pipe(Command.withDescription(getLogDescription(name))),
    Command.make("watch", watchLogFlags, (input) =>
      Effect.flatMap(watchLogRequest(source, input), (request) =>
        followLog(request, input.json),
      ).pipe(withBridge),
    ).pipe(
      Command.withAlias("w"),
      Command.withDescription(watchLogDescription(name)),
    ),
  ] as const;

const coreLogs = domainCommand("core", "ha", "Home Assistant Core's logs", [
  Command.make(
    "get",
    { ...getLogFlags, latest: latestFlag, integration: integrationFlag },
    (input) =>
      Effect.flatMap(getLogRequest("core", input), (request) =>
        readLog(
          {
            ...request,
            latest: input.latest,
            integration: Option.getOrUndefined(input.integration),
          },
          input.json,
        ),
      ).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Print Core's latest log records, oldest first, from the Supervisor's journal, or Core's log file without one",
    ),
  ),
  Command.make(
    "watch",
    {
      json: logJsonFlag,
      search: searchFlag,
      lines: linesFlag,
      integration: integrationFlag,
    },
    (input) =>
      Effect.gen(function* () {
        const lines = yield* logLines(input.lines);

        yield* followLog(
          {
            source: "core",
            lines,
            integration: Option.getOrUndefined(input.integration),
            search: Option.getOrUndefined(input.search),
          },
          input.json,
        );
      }).pipe(withBridge),
  ).pipe(
    Command.withAlias("w"),
    Command.withDescription(
      "Print the end of Core's log, then each record as it's logged. Needs Home Assistant 2026.11 or newer",
    ),
  ),
  coreErrors,
]);

const hostLogs = domainCommand("host", "ho", "The host's journal", [
  ...supervisorLogCommands("host", "the host"),
  Command.make("boots", { json: logJsonFlag }, (input) =>
    Effect.gen(function* () {
      const client = yield* BridgeClient;

      const boots = yield* client
        .GetLogBoots()
        .pipe(Effect.catchTags(logFailures("list the host's boots")));

      yield* input.json
        ? Console.log(JSON.stringify(boots))
        : Effect.forEach(
            Object.entries(boots).toSorted(([a], [b]) => Number(a) - Number(b)),
            ([offset, id]) => Console.log(`${offset}\t${id}`),
          );
    }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "List the host's boots: the offset --boot takes, then the boot ID",
    ),
  ),
]);

const appSlugArgument = Argument.String("slug").pipe(
  Argument.withDescription("The app's slug, such as core_mosquitto"),
);

const appLogs = domainCommand("apps", "addons", "Apps' logs", [
  Command.make("list", { json: logJsonFlag }, (input) =>
    Effect.gen(function* () {
      const client = yield* BridgeClient;

      const apps = yield* client
        .GetLogApps()
        .pipe(Effect.catchTags(logFailures("list apps")));

      yield* input.json
        ? Console.log(JSON.stringify(apps))
        : Effect.forEach(apps, (app) =>
            Console.log([app.slug, app.name, app.state].join("\t")),
          );
    }).pipe(withBridge),
  ).pipe(
    Command.withAlias("ls"),
    Command.withDescription("List the installed apps: slug, name and state"),
  ),
  Command.make("get", { slug: appSlugArgument, ...getLogFlags }, (input) =>
    Effect.flatMap(getLogRequest({ app: input.slug }, input), (request) =>
      readLog(request, input.json),
    ).pipe(withBridge),
  ).pipe(Command.withDescription(getLogDescription("an app"))),
  Command.make("watch", { slug: appSlugArgument, ...watchLogFlags }, (input) =>
    Effect.flatMap(watchLogRequest({ app: input.slug }, input), (request) =>
      followLog(request, input.json),
    ).pipe(withBridge),
  ).pipe(
    Command.withAlias("w"),
    Command.withDescription(watchLogDescription("an app")),
  ),
]);

const isLogArea = Schema.is(LogArea);

// errors, an area such as supervisor, or anything else as an app's slug.
const logSearchSource = (source: string): LogSearchSource =>
  source === "errors" || isLogArea(source) ? source : { app: source };

const logSearch = Command.make(
  "search",
  {
    query: Argument.String("query").pipe(
      Argument.withDescription("Words to search for, such as mqtt timeout"),
      Argument.atLeast(1),
    ),
    sources: Flag.String("source").pipe(
      Flag.withDescription(
        "Where to look: errors, core, supervisor, host, audio, cli, dns, multicast, observer or an app's slug; repeat for more (default: errors and core)",
      ),
      Flag.atLeast(0),
    ),
    lines: optionalFlag(
      Flag.Int("lines").pipe(Flag.withAlias("n")),
      "How many of each log's latest records to search (default: 1000)",
    ),
    limit: Flag.Int("limit").pipe(
      Flag.withDescription("Most results to show"),
      Flag.withDefault(20),
    ),
    page: optionalFlag(
      Flag.Int("page"),
      "Show this page of --limit results, starting at 1",
    ),
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Print the results as JSON"),
      Flag.withDefault(false),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      if (input.limit < 1) {
        return yield* failWith("--limit must be at least 1");
      }

      const page = Option.getOrUndefined(input.page);

      if (page !== undefined && page < 1) {
        return yield* failWith("--page must be at least 1");
      }

      const offset = page === undefined ? 0 : (page - 1) * input.limit;
      const client = yield* BridgeClient;

      const found = yield* client
        .SearchLogs({
          query: input.query.join(" "),
          sources:
            input.sources.length === 0
              ? undefined
              : input.sources.map(logSearchSource),
          lines: yield* logLines(input.lines),
          limit: input.limit,
          offset,
        })
        .pipe(Effect.catchTags(logFailures("search the logs")));

      if (input.json) {
        return yield* Console.log(JSON.stringify(found));
      }

      yield* Effect.forEach(found.results, (result) =>
        Console.log(`${result.source}\t${result.record}`),
      );

      if (found.results.length === 0) {
        yield* Console.error("No matches");
      } else if (page !== undefined || found.results.length < found.total) {
        yield* Console.error(
          `Showing ${offset + 1}-${offset + found.results.length} of ${found.total}; use --limit or --page for more`,
        );
      }
    }).pipe(withBridge),
).pipe(
  Command.withDescription(
    "Fuzzy search Core's errors and logs, best match first: source, then the record",
  ),
);

// Areas and aliases follow the Home Assistant CLI's `ha <area> logs`.
const logs = domainCommand(
  "logs",
  "log",
  "Read, watch and search Home Assistant's logs. Needs an admin token",
  [
    coreLogs,
    domainCommand(
      "supervisor",
      "su",
      "The Supervisor's log",
      supervisorLogCommands("supervisor", "the Supervisor"),
    ),
    hostLogs,
    appLogs,
    domainCommand(
      "audio",
      "snd",
      "The audio plugin's log",
      supervisorLogCommands("audio", "the audio plugin"),
    ),
    domainCommand(
      "cli",
      undefined,
      "The CLI plugin's log",
      supervisorLogCommands("cli", "the CLI plugin"),
    ),
    domainCommand(
      "dns",
      undefined,
      "The DNS plugin's log",
      supervisorLogCommands("dns", "the DNS plugin"),
    ),
    domainCommand(
      "multicast",
      "mc",
      "The multicast plugin's log",
      supervisorLogCommands("multicast", "the multicast plugin"),
    ),
    domainCommand(
      "observer",
      undefined,
      "The observer plugin's log",
      supervisorLogCommands("observer", "the observer plugin"),
    ),
    logSearch,
  ],
);

// Splits `key=value`, at the first `=`.
const parsePair = (label: string) => (pair: string) => {
  const index = pair.indexOf("=");

  return index > 0 && index < pair.length - 1
    ? Effect.succeed([pair.slice(0, index), pair.slice(index + 1)] as const)
    : failWith(`${label} must look like name=value, not ${pair}`);
};

const decodeLogLevel = Schema.decodeUnknownEffect(LogLevel);

const parseLogLevel = (level: string) =>
  decodeData("log level", decodeLogLevel(level.toLowerCase()));

const logger = domainCommand("logger", undefined, "Logger actions", [
  Command.make(
    "default-level",
    {
      level: Argument.String("level").pipe(
        Argument.withDescription(
          `Level for loggers without their own: ${LogLevel.literals.join(", ")}`,
        ),
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const level = yield* parseLogLevel(input.level);

        yield* callAction(LoggerActions.setDefaultLevel(level));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set the default log level")),
  Command.make(
    "level",
    {
      levels: Argument.String("logger=level").pipe(
        Argument.withDescription(
          "Logger and level, such as homeassistant.components.mqtt=debug; repeat for more",
        ),
        Argument.atLeast(1),
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const levels = yield* Effect.forEach(input.levels, (pair) =>
          Effect.flatMap(parsePair("a logger level")(pair), ([name, level]) =>
            Effect.map(
              parseLogLevel(level),
              (parsed) => [name, parsed] as const,
            ),
          ),
        );

        yield* callAction(LoggerActions.setLevel(Object.fromEntries(levels)));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set the level of particular loggers")),
]);

const keepDaysFlag = (description: string) =>
  optionalFlag(Flag.Int("keep-days"), description);

const decodeRecorderPurge = Schema.decodeUnknownEffect(RecorderPurgeData);

const decodeGetStatistics = Schema.decodeUnknownEffect(
  RecorderGetStatisticsData,
);

const decodeGetHistory = Schema.decodeUnknownEffect(RecorderGetHistoryData);

const recorder = domainCommand("recorder", undefined, "Recorder actions", [
  Command.make(
    "purge",
    {
      keep_days: keepDaysFlag(
        "Days of history to keep, up to 365 (default: the recorder's purge_keep_days)",
      ),
      repack: optionalFlag(
        Flag.Boolean("repack"),
        "Free the disk space afterwards, which can take a while",
      ),
      apply_filter: optionalFlag(
        Flag.Boolean("apply-filter"),
        "Also remove what the recorder's filters now exclude",
      ),
    },
    (flags) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "purge options",
          decodeRecorderPurge(setFields(flags)),
        );

        yield* callAction(Recorder.purge(data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Remove old history")),
  Command.make(
    "purge-entities",
    {
      domains: Flag.String("domain").pipe(
        Flag.withDescription(
          "Purge every entity in this domain; repeat for more",
        ),
        Flag.atLeast(0),
      ),
      globs: Flag.String("glob").pipe(
        Flag.withDescription(
          "Purge entity IDs matching this glob, such as sensor.weather_*; repeat for more",
        ),
        Flag.atLeast(0),
      ),
      keepDays: keepDaysFlag("Days of history to keep (default: none)"),
      target: targetConfig(undefined),
    },
    (input) =>
      Effect.gen(function* () {
        const target = toTarget(undefined, input.target);

        if (isEmptyTarget(target) && target.exclude !== undefined) {
          return yield* noTarget(target);
        }

        if (
          isEmptyTarget(target) &&
          input.domains.length === 0 &&
          input.globs.length === 0
        ) {
          return yield* failWith(
            "give entities to purge, or --domain or --glob",
          );
        }

        yield* callAction(
          Recorder.purgeEntities({
            target: isEmptyTarget(target) ? undefined : target,
            domains: input.domains,
            entityGlobs: input.globs,
            keepDays: Option.getOrUndefined(input.keepDays),
          }),
        );
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Remove history for particular entities")),
  systemCommand("enable", Recorder.enable, "Start recording again"),
  systemCommand(
    "disable",
    Recorder.disable,
    "Stop recording until enabled or Home Assistant restarts",
  ),
  Command.make(
    "statistics",
    {
      startTime: Argument.String("start").pipe(
        Argument.withDescription(
          "Start, such as 2026-10-01 00:00, in Home Assistant's time zone",
        ),
      ),
      statisticIds: Argument.String("statistic_id").pipe(
        Argument.withDescription(
          "Entity ID or external statistic ID; repeat for more",
        ),
        Argument.atLeast(1),
      ),
      endTime: optionalFlag(Flag.String("end"), "End (default: now)"),
      period: Flag.Literals("period", StatisticsPeriod.literals).pipe(
        Flag.withDescription("Length of each row"),
      ),
      types: Flag.Literals("type", StatisticType.literals).pipe(
        Flag.withDescription("Value to include; repeat for more"),
        Flag.atLeast(1),
      ),
      units: Flag.String("unit").pipe(
        Flag.withDescription(
          "Unit to convert a unit class to, such as energy=kWh; repeat for more",
        ),
        Flag.atLeast(0),
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const units = yield* Effect.forEach(input.units, parsePair("--unit"));

        const data = yield* decodeData(
          "statistics request",
          decodeGetStatistics({
            start_time: input.startTime,
            statistic_ids: input.statisticIds,
            period: input.period,
            types: input.types,
            ...setFields({
              end_time: input.endTime,
              units: nonEmpty(units).pipe(Option.map(Object.fromEntries)),
            }),
          }),
        );

        const response = yield* callAction(Recorder.getStatistics(data));

        const statistics = yield* Recorder.statisticsFrom(response).pipe(
          Effect.mapError(
            (error) => new CommandError({ message: error.message }),
          ),
        );

        yield* printJson(statistics);
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Print long-term statistics as JSON, keyed by statistic ID",
    ),
  ),
  Command.make(
    "history",
    {
      startTime: Argument.String("start").pipe(
        Argument.withDescription(
          "Start, such as 2026-10-01 00:00, in Home Assistant's time zone",
        ),
      ),
      entityIds: Argument.String("entity_id").pipe(
        Argument.withDescription("Entity ID; repeat for up to 100"),
        Argument.atLeast(1),
      ),
      endTime: optionalFlag(Flag.String("end"), "End (default: now)"),
      allowTruncation: Flag.Boolean("allow-truncation").pipe(
        Flag.withDescription(
          "Keep the first 1000 changes of an entity with more, rather than failing",
        ),
        Flag.withDefault(false),
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "history request",
          decodeGetHistory({
            start_time: input.startTime,
            entity_id: input.entityIds,
            allow_truncation: input.allowTruncation,
            ...setFields({ end_time: input.endTime }),
          }),
        );

        const response = yield* callAction(Recorder.getHistory(data));

        const history = yield* Recorder.historyFrom(response).pipe(
          Effect.mapError(
            (error) => new CommandError({ message: error.message }),
          ),
        );

        yield* printJson(history);
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      "Print each entity's states and when it held them as JSON, from the recorder, without attributes",
    ),
  ),
]);

const decodeSetTheme = Schema.decodeUnknownEffect(FrontendSetThemeData);

const frontend = domainCommand("frontend", undefined, "Frontend actions", [
  Command.make(
    "set-theme",
    {
      name: optionalFlag(
        Flag.String("name"),
        "Default theme, or with --mode that mode's default; none goes back to Home Assistant's theme",
      ),
      name_dark: optionalFlag(
        Flag.String("name-dark"),
        "Default theme in dark mode",
      ),
      mode: optionalFlag(
        Flag.Literals("mode", ["light", "dark"]),
        "Mode that --name sets the default for",
      ),
    },
    (flags) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "theme",
          decodeSetTheme(setFields(flags)),
        );

        yield* callAction(Frontend.setTheme(data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Set the default theme")),
  systemCommand(
    "reload-themes",
    Frontend.reloadThemes,
    "Reload themes from YAML",
  ),
]);

const backup = domainCommand("backup", undefined, "Backup actions", [
  systemCommand(
    "create",
    Backup.create,
    "Back up to the default location, without the Supervisor",
  ),
  systemCommand(
    "create-automatic",
    Backup.createAutomatic,
    "Back up with the automatic backup settings",
  ),
]);

const decodeWakeOnLan = Schema.decodeUnknownEffect(WakeOnLanData);

const wakeOnLan = domainCommand("wake_on_lan", "wol", "Wake on LAN actions", [
  Command.make(
    "send-magic-packet",
    {
      mac: Argument.String("mac").pipe(
        Argument.withDescription("MAC address, such as aa:bb:cc:dd:ee:ff"),
      ),
      secureon_password: optionalFlag(
        Flag.String("secureon-password"),
        "SecureOn password",
      ),
      broadcast_address: optionalFlag(
        Flag.String("broadcast-address"),
        "Address to send to (default: the whole network)",
      ),
      broadcast_port: optionalFlag(
        Flag.Int("broadcast-port"),
        "Port to send to (default: 9)",
      ),
    },
    ({ mac, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "magic packet",
          decodeWakeOnLan({ mac, ...setFields(flags) }),
        );

        yield* callAction(WakeOnLan.sendMagicPacket(data));
      }).pipe(withBridge),
  ).pipe(Command.withAlias("wake"), Command.withDescription("Wake a device")),
]);

// The ID of the one device a device ID or name refers to.
const resolveDevice = Effect.fn("resolveDevice")(function* (device: string) {
  const client = yield* BridgeClient;

  const found = yield* client
    .Search({ target: { device_id: [device] }, kinds: ["device"] })
    .pipe(
      Effect.catchTags({
        SearchEmpty: () => failWith("give a device"),
        HomeAssistantError: (error) =>
          failWith(`could not find the device: ${error.message}`),
        TargetError: (error) => failWith(error.message),
      }),
    );

  const [only, ...others] = found.results;

  if (only === undefined || others.length > 0) {
    return yield* failWith(`${device} matches ${found.results.length} devices`);
  }

  return only.id;
});

const appArgument = Argument.String("app").pipe(
  Argument.withDescription("App slug, such as core_ssh"),
);

const slugArgument = Argument.String("slug").pipe(
  Argument.withDescription("Backup slug"),
);

const backupOptionFlags = {
  name: optionalFlag(
    Flag.String("name"),
    "Backup name (default: the date and time)",
  ),
  password: optionalFlag(
    Flag.String("password"),
    "Password to protect it with",
  ),
  compressed: optionalFlag(
    Flag.Boolean("compressed"),
    "Compress the backup (the default); --no-compressed doesn't",
  ),
  location: optionalFlag(
    Flag.String("location"),
    "Backup mount to save to (default: local storage)",
  ),
  homeassistant_exclude_database: optionalFlag(
    Flag.Boolean("exclude-database"),
    "Leave out the Home Assistant database",
  ),
};

const partialFlags = {
  homeassistant: optionalFlag(
    Flag.Boolean("homeassistant"),
    "Include Home Assistant's configuration",
  ),
  folders: Flag.Literals("folder", BackupFolder.literals).pipe(
    Flag.withDescription("Folder to include; repeat for more"),
    Flag.atLeast(0),
  ),
  apps: Flag.String("app").pipe(
    Flag.withDescription("App slug to include; repeat for more"),
    Flag.atLeast(0),
  ),
};

const decodeBackupFull = Schema.decodeUnknownEffect(HassioBackupFullData);

const decodeBackupPartial = Schema.decodeUnknownEffect(HassioBackupPartialData);

const decodeRestorePartial = Schema.decodeUnknownEffect(
  HassioRestorePartialData,
);

const printBackupSlug = (action: Action) =>
  Effect.gen(function* () {
    const response = yield* callAction(action);

    const slug = yield* Hassio.backupFrom(response).pipe(
      Effect.mapError((error) => new CommandError({ message: error.message })),
    );

    yield* Console.log(slug);
  });

const appCommand = (
  name: string,
  toAction: (app: string) => Action,
  description: string,
) =>
  Command.make(name, { app: appArgument }, (input) =>
    callAction(toAction(input.app)).pipe(withBridge),
  ).pipe(Command.withDescription(description));

const hassio = domainCommand("hassio", undefined, "Supervisor actions", [
  appCommand("app-start", Hassio.appStart, "Start an app"),
  appCommand("app-stop", Hassio.appStop, "Stop an app"),
  appCommand("app-restart", Hassio.appRestart, "Restart an app"),
  Command.make(
    "app-stdin",
    {
      app: appArgument,
      input: Argument.String("input").pipe(
        Argument.withDescription("Text to write"),
      ),
      json: Flag.Boolean("json").pipe(
        Flag.withDescription("Send the input as a JSON object"),
        Flag.withDefault(false),
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const data = input.json
          ? yield* parseJsonObject("input")(input.input)
          : input.input;

        yield* callAction(Hassio.appStdin(input.app, data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Write to an app's stdin")),
  systemCommand("host-reboot", Hassio.hostReboot, "Reboot the host"),
  systemCommand("host-shutdown", Hassio.hostShutdown, "Shut down the host"),
  Command.make("backup-full", backupOptionFlags, (flags) =>
    Effect.gen(function* () {
      const data = yield* decodeData(
        "backup options",
        decodeBackupFull(setFields(flags)),
      );

      yield* printBackupSlug(Hassio.backupFull(data));
    }).pipe(withBridge),
  ).pipe(Command.withDescription("Back up everything and print the slug")),
  Command.make(
    "backup-partial",
    { ...backupOptionFlags, ...partialFlags },
    ({ folders, apps, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "backup options",
          decodeBackupPartial(
            setFields({
              ...flags,
              folders: nonEmpty(folders),
              apps: nonEmpty(apps),
            }),
          ),
        );

        yield* printBackupSlug(Hassio.backupPartial(data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Back up some parts and print the slug")),
  Command.make(
    "restore-full",
    {
      slug: slugArgument,
      password: optionalFlag(Flag.String("password"), "Backup password"),
    },
    (input) =>
      callAction(
        Hassio.restoreFull(input.slug, {
          password: Option.getOrUndefined(input.password),
        }),
      ).pipe(withBridge),
  ).pipe(Command.withDescription("Restore everything from a backup")),
  Command.make(
    "restore-partial",
    {
      slug: slugArgument,
      password: optionalFlag(Flag.String("password"), "Backup password"),
      ...partialFlags,
    },
    ({ slug, folders, apps, ...flags }) =>
      Effect.gen(function* () {
        const data = yield* decodeData(
          "restore options",
          decodeRestorePartial(
            setFields({
              ...flags,
              folders: nonEmpty(folders),
              apps: nonEmpty(apps),
            }),
          ),
        );

        yield* callAction(Hassio.restorePartial(slug, data));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Restore some parts from a backup")),
  Command.make(
    "mount-reload",
    {
      device: Argument.String("device").pipe(
        Argument.withDescription("Mount device ID or name"),
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const deviceId = yield* resolveDevice(input.device);

        yield* callAction(Hassio.mountReload(deviceId));
      }).pipe(withBridge),
  ).pipe(Command.withDescription("Reload a network storage mount")),
]);

const configuredCommandGroup = (
  domain: string,
  description: string,
  commands: {
    readonly run: (
      name: string,
      variables?: Readonly<Record<string, Schema.Json>>,
      options?: { readonly returnResponse?: boolean },
    ) => Action;
    readonly reload: () => Action;
  },
  readResponse: (
    response: Schema.Json | null,
  ) => Effect.Effect<Schema.Json, HomeAssistantError>,
) =>
  domainCommand(domain, undefined, description, [
    Command.make(
      "run",
      {
        name: Argument.String("name").pipe(
          Argument.withDescription(`Name, without ${domain}.`),
        ),
        data: optionalFlag(
          Flag.String("data"),
          'Data to pass, as a JSON object, such as \'{"room":"office"}\'',
        ),
        response: Flag.Boolean("response").pipe(
          Flag.withDescription("Wait for the result and print it as JSON"),
          Flag.withDefault(false),
        ),
      },
      (input) =>
        Effect.gen(function* () {
          const data = yield* parseOptional(
            input.data,
            parseJsonObject("data"),
          );

          const result = yield* callAction(
            commands.run(input.name, data, { returnResponse: input.response }),
          );

          if (input.response) {
            yield* printJson(
              yield* readResponse(result).pipe(
                Effect.mapError(
                  (error) => new CommandError({ message: error.message }),
                ),
              ),
            );
          }
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Run one")),
    reloadCommand(domain, commands.reload),
  ]);

const shellCommand = configuredCommandGroup(
  "shell_command",
  "Shell command actions",
  ShellCommand,
  ShellCommand.responseFrom,
);

const restCommand = configuredCommandGroup(
  "rest_command",
  "REST command actions",
  RestCommand,
  RestCommand.responseFrom,
);

const pythonScript = configuredCommandGroup(
  "python_script",
  "Python script actions",
  PythonScript,
  Effect.succeed,
);

const cloud = domainCommand(
  "cloud",
  undefined,
  "Home Assistant Cloud actions",
  [
    systemCommand(
      "remote-connect",
      Cloud.remoteConnect,
      "Turn on remote access through the cloud",
    ),
    systemCommand(
      "remote-disconnect",
      Cloud.remoteDisconnect,
      "Turn off remote access through the cloud",
    ),
  ],
);

const ffmpegCommand = (
  name: string,
  toAction: (entityIds?: ReadonlyArray<`binary_sensor.${string}`>) => Action,
  description: string,
) =>
  Command.make(name, { target: targetConfig("binary_sensor") }, (input) =>
    Effect.gen(function* () {
      const target = toTarget("binary_sensor", input.target);

      if (isEmptyTarget(target)) {
        if (target.exclude !== undefined) {
          return yield* noTarget(target);
        }

        return yield* callAction(toAction());
      }

      const updates = yield* getEntities(target, "binary_sensor");

      const entityIds = updates
        .map(({ state }) => state.entity_id)
        .filter(isEntityIdIn("binary_sensor"));

      if (entityIds.length === 0) {
        return yield* failWith("the target matches no binary sensors");
      }

      return yield* callAction(toAction(entityIds));
    }).pipe(withBridge),
  ).pipe(
    Command.withDescription(`${description}; without a target, every one`),
  );

const ffmpeg = domainCommand("ffmpeg", undefined, "FFmpeg sensor actions", [
  ffmpegCommand("start", Ffmpeg.start, "Start FFmpeg sensors"),
  ffmpegCommand("stop", Ffmpeg.stop, "Stop FFmpeg sensors"),
  ffmpegCommand("restart", Ffmpeg.restart, "Restart FFmpeg sensors"),
]);

const googleAssistant = domainCommand(
  "google_assistant",
  undefined,
  "Google Assistant actions",
  [
    Command.make(
      "request-sync",
      {
        agentUserId: optionalFlag(
          Flag.String("agent-user-id"),
          "Google agent user ID (default: the token's user)",
        ),
      },
      (input) =>
        callAction(
          GoogleAssistant.requestSync({
            agentUserId: Option.getOrUndefined(input.agentUserId),
          }),
        ).pipe(withBridge),
    ).pipe(Command.withDescription("Ask Google to sync its devices")),
    systemCommand(
      "reload",
      GoogleAssistant.reload,
      "Reload the Google Assistant YAML configuration and sync devices. Needs an admin token",
    ),
  ],
);

const lovelace = domainCommand("lovelace", undefined, "Dashboard actions", [
  systemCommand(
    "reload-resources",
    Lovelace.reloadResources,
    "Reload dashboard resources from YAML",
  ),
]);

const yamlReloadDescriptions: Record<YamlReloadDomain, string> = {
  bayesian: "Bayesian sensor actions",
  command_line: "Command line actions",
  derivative: "Derivative sensor actions",
  filter: "Filter sensor actions",
  generic_thermostat: "Generic thermostat actions",
  history_stats: "History stats actions",
  intent_script: "Intent script actions",
  min_max: "Min/max sensor actions",
  person: "Person actions",
  rest: "RESTful actions",
  statistics: "Statistics sensor actions",
  template: "Template actions",
  trend: "Trend sensor actions",
  universal: "Universal media player actions",
  zone: "Zone actions",
};

const yamlReloadCommands = YamlReloadDomain.literals
  .filter((domain) => domain !== "template")
  .map((domain) =>
    domainCommand(domain, undefined, yamlReloadDescriptions[domain], [
      reloadCommand(domain, () => reloadYaml(domain)),
    ]),
  );

const templateConfig = {
  template: Argument.String("template").pipe(
    Argument.withDescription("Template, such as \"{{ states('sun.sun') }}\""),
  ),
  variables: optionalFlag(
    Flag.String("variables"),
    'Variables as a JSON object, such as \'{"room":"office"}\'',
  ),
  strict: Flag.Boolean("strict").pipe(
    Flag.withDescription("Fail on undefined variables"),
    Flag.withDefault(false),
  ),
  timeout: optionalFlag(
    Flag.Finite("timeout"),
    "Seconds Home Assistant may spend on the first render, 5 by default and 30 at most",
  ),
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print each result as JSON"),
    Flag.withDefault(false),
  ),
  barJson: Flag.Boolean("bar-json").pipe(
    Flag.withDescription(
      "Print one bar JSON object per result, taking text, tooltip and class from an object result",
    ),
    Flag.withDefault(false),
  ),
};

type TemplateInput = Command.Command.Config.Infer<typeof templateConfig>;

const templateRequest = (input: TemplateInput) =>
  Effect.gen(function* () {
    if (input.json && input.barJson) {
      return yield* failWith("use --json or --bar-json, not both");
    }

    const variables = yield* parseOptional(
      input.variables,
      parseJsonObject("variables"),
    );

    return {
      template: input.template,
      variables,
      strict: input.strict,
      timeout: Option.getOrUndefined(input.timeout),
    } satisfies TemplateRequest;
  });

const templateLine = (input: TemplateInput) => (result: Schema.Json) =>
  input.barJson
    ? templateBar(result)
    : input.json
      ? JSON.stringify(result)
      : templateText(result);

const template = domainCommand(
  "template",
  undefined,
  "Render templates and reload template entities",
  [
    Command.make("render", templateConfig, (input) =>
      Effect.gen(function* () {
        const request = yield* templateRequest(input);
        const client = yield* BridgeClient;

        const rendered = yield* client
          .RenderTemplate(request)
          .pipe(
            Effect.catchTag("HomeAssistantError", (error) =>
              failWith(`could not render the template: ${error.message}`),
            ),
          );

        yield* Effect.forEach(rendered.warnings, (warning) =>
          Effect.logWarning(warning),
        );

        yield* Console.log(templateLine(input)(rendered.result));
      }).pipe(withBridge),
    ).pipe(
      Command.withAlias("r"),
      Command.withDescription("Render a template once and print the result"),
    ),
    Command.make("watch", templateConfig, (input) =>
      Effect.gen(function* () {
        const request = yield* templateRequest(input);
        const client = yield* BridgeClient;
        const line = templateLine(input);

        yield* client.WatchTemplate(request).pipe(
          Stream.catchTag("HomeAssistantError", (error) =>
            Stream.fromEffect(
              failWith(`could not render the template: ${error.message}`),
            ),
          ),
          Stream.runForEach((update) =>
            "result" in update
              ? Console.log(line(update.result))
              : Effect.logWarning(`${update.level}: ${update.error}`),
          ),
        );
      }).pipe(withBridge),
    ).pipe(
      Command.withAlias("w"),
      Command.withDescription(
        "Print a template's result now and whenever it changes",
      ),
    ),
    reloadCommand("template", () => reloadYaml("template")),
  ],
);

const eventCommand = Command.make("event").pipe(
  Command.withDescription(
    "Watch and fire events on Home Assistant's event bus",
  ),
  Command.withSubcommands([
    Command.make(
      "watch",
      {
        eventType: Argument.String("event-type").pipe(
          Argument.withDescription(
            "Event type, such as call_service; every type when left out. Most need an admin token",
          ),
          Argument.optional,
        ),
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          yield* client
            .WatchEvents({
              event_type: Option.getOrUndefined(input.eventType),
            })
            .pipe(
              Stream.catchTag("HomeAssistantError", (error) =>
                Stream.fromEffect(
                  failWith(`could not watch events: ${error.message}`),
                ),
              ),
              Stream.runForEach((event) => Console.log(JSON.stringify(event))),
            );
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("w"),
      Command.withDescription("Print each event as a line of JSON"),
    ),
    Command.make(
      "fire",
      {
        eventType: Argument.String("event-type").pipe(
          Argument.withDescription("Event type, such as my_event"),
        ),
        data: optionalFlag(
          Flag.String("data"),
          'Event data as a JSON object, such as \'{"room":"office"}\'',
        ),
      },
      (input) =>
        Effect.gen(function* () {
          const eventData = yield* parseOptional(
            input.data,
            parseJsonObject("data"),
          );

          const client = yield* BridgeClient;

          yield* client
            .FireEvent({ event_type: input.eventType, event_data: eventData })
            .pipe(
              Effect.catchTag("HomeAssistantError", (error) =>
                failWith(`could not fire the event: ${error.message}`),
              ),
            );
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Fire an event. Needs an admin token")),
  ]),
);

// Trigger or condition config, as YAML or JSON.
const automationConfigError = (label: string, expected: string) =>
  new CommandError({
    message: `${label} must be ${expected}, as YAML or JSON`,
  });

const parseYaml = (text: string, error: CommandError) =>
  Effect.try({ try: () => Bun.YAML.parse(text), catch: () => error });

const decodeTrigger = Schema.decodeUnknownEffect(TriggerRequest.fields.trigger);

const decodeCondition = Schema.decodeUnknownEffect(
  ConditionRequest.fields.condition,
);

const parseTrigger = (text: string) => {
  const error = automationConfigError("trigger", "an object or a list of them");

  return parseYaml(text, error).pipe(
    Effect.flatMap(decodeTrigger),
    Effect.mapError(() => error),
  );
};

const parseCondition = (text: string) => {
  const error = automationConfigError(
    "condition",
    "an object; combine several with an and condition",
  );

  return parseYaml(text, error).pipe(
    Effect.flatMap(decodeCondition),
    Effect.mapError(() => error),
  );
};

const automationConfigArgument = (label: string, example: string) =>
  Argument.String(label).pipe(
    Argument.withDescription(
      `${label[0]?.toUpperCase()}${label.slice(1)} config as YAML or JSON, such as '${example}'`,
    ),
  );

const automationVariablesFlag = optionalFlag(
  Flag.String("variables"),
  'Variables as a JSON object, such as \'{"room":"office"}\'',
);

const parseAutomationVariables = (value: Option.Option<string>) =>
  parseOptional(value, parseJsonObject("variables"));

const conditionExample =
  "{condition: state, entity_id: sun.sun, state: above_horizon}";

const warnTemplateErrors = (errors: ReadonlyArray<string> | undefined) =>
  Effect.forEach(errors ?? [], (error) => Effect.logWarning(error));

const triggerCommand = Command.make("trigger").pipe(
  Command.withDescription("Listen for automation triggers"),
  Command.withSubcommands([
    Command.make(
      "watch",
      {
        trigger: automationConfigArgument(
          "trigger",
          "{trigger: state, entity_id: sun.sun}",
        ),
        variables: automationVariablesFlag,
      },
      (input) =>
        Effect.gen(function* () {
          const trigger = yield* parseTrigger(input.trigger);

          const variables = yield* parseAutomationVariables(input.variables);
          const client = yield* BridgeClient;

          yield* client.WatchTrigger({ trigger, variables }).pipe(
            Stream.catchTag("HomeAssistantError", (error) =>
              Stream.fromEffect(
                failWith(`could not listen for the trigger: ${error.message}`),
              ),
            ),
            Stream.runForEach((event) => Console.log(JSON.stringify(event))),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("w"),
      Command.withDescription(
        "Print each firing as a line of JSON, with its variables and context. Needs an admin token",
      ),
    ),
  ]),
);

const conditionCommand = Command.make("condition").pipe(
  Command.withDescription("Check automation conditions"),
  Command.withSubcommands([
    Command.make(
      "test",
      {
        condition: automationConfigArgument("condition", conditionExample),
        variables: automationVariablesFlag,
      },
      (input) =>
        Effect.gen(function* () {
          const condition = yield* parseCondition(input.condition);

          const variables = yield* parseAutomationVariables(input.variables);
          const client = yield* BridgeClient;

          const checked = yield* client
            .TestCondition({ condition, variables })
            .pipe(
              Effect.catchTag("HomeAssistantError", (error) =>
                failWith(`could not test the condition: ${error.message}`),
              ),
            );

          yield* warnTemplateErrors(checked.template_errors);
          yield* Console.log(String(checked.result));
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("t"),
      Command.withDescription(
        "Print whether the conditions pass, as true or false. Needs an admin token",
      ),
    ),
    Command.make(
      "watch",
      { condition: automationConfigArgument("condition", conditionExample) },
      (input) =>
        Effect.gen(function* () {
          const condition = yield* parseCondition(input.condition);

          const client = yield* BridgeClient;

          yield* client.WatchCondition({ condition }).pipe(
            Stream.catchTag("HomeAssistantError", (error) =>
              Stream.fromEffect(
                failWith(`could not watch the condition: ${error.message}`),
              ),
            ),
            Stream.runForEach((update) =>
              Effect.andThen(
                warnTemplateErrors(update.template_errors),
                "error" in update
                  ? Effect.logWarning(update.error)
                  : Console.log(String(update.result)),
              ),
            ),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("w"),
      Command.withDescription(
        "Print whether the conditions pass, then each change, as true or false",
      ),
    ),
  ]),
);

const serve = Command.make("serve", {}, () =>
  Effect.flatMap(socketPath, serveBridge).pipe(
    Effect.provide(
      Layer.mergeAll(BridgeConfig.layer, BunSocket.layerWebSocketConstructor),
    ),
  ),
).pipe(
  Command.withDescription(
    "Hold the shared Home Assistant connection and serve it on the bridge socket",
  ),
);

const setup = Command.make("setup", {}, () =>
  Effect.gen(function* () {
    const config = yield* BridgeConfig;
    yield* config.setup;
    yield* Console.log(`Saved ${config.path}`);
  }).pipe(Effect.provide(BridgeConfig.layer)),
).pipe(Command.withDescription("Set the Home Assistant URL and access token"));

const textFlag = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withDescription(description),
    Flag.withDefault(""),
  );

const entityOutputFlags = {
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print the full entity update as JSON"),
    Flag.withDefault(false),
  ),
  fields: Flag.String("field").pipe(
    Flag.withDescription(
      "Print only this field, such as state or attributes.brightness; repeat for more",
    ),
    Flag.atLeast(0),
  ),
  barJson: Flag.Boolean("bar-json").pipe(
    Flag.withDescription("Print one bar JSON object per state"),
    Flag.withDefault(false),
  ),
  icon: textFlag("icon", "Same as --text"),
  text: textFlag(
    "text",
    "Text template shown instead of the state, such as {attributes.brightness}",
  ),
  textOn: textFlag("text-on", "Text appended when the entity is on"),
  textOff: textFlag("text-off", "Text appended when the entity is off"),
  tooltip: textFlag(
    "tooltip",
    "Tooltip template when no on or off tooltip applies",
  ),
  tooltipOn: textFlag("tooltip-on", "Tooltip when the entity is on"),
  tooltipOff: textFlag("tooltip-off", "Tooltip when the entity is off"),
  className: textFlag(
    "class",
    "Class template when no on or off class applies",
  ),
  classOn: textFlag("class-on", "Class when the entity is on"),
  classOff: textFlag("class-off", "Class when the entity is off"),
  onStates: Flag.String("on-state").pipe(
    Flag.withDescription(
      "State that counts as on; repeat for more (default: on)",
    ),
    Flag.atLeast(0),
  ),
};

type EntityOutputOptions = Command.Command.Config.Infer<
  typeof entityOutputFlags
>;

// Plain text, bar JSON and one --field without --json describe one entity;
// --json and several fields print objects keyed by entity ID.
const entityFormatter = ({
  json,
  fields,
  barJson,
  ...options
}: EntityOutputOptions) =>
  Effect.gen(function* () {
    if (barJson && (json || fields.length > 0)) {
      return yield* failWith("--bar-json can't be used with --json or --field");
    }

    if (options.icon !== "" && options.text !== "") {
      return yield* failWith("use --text or --icon, not both");
    }

    const [onlyField] = fields;
    const keyed = json || fields.length > 1;

    // Once per path, as a watched attribute can come and go.
    const warned = new Set<string>();

    return {
      keyed,
      warnMissing: (update: EntityUpdate) =>
        Effect.forEach(
          missingEntityFields(update.state, update.name, fields).filter(
            (path) => !warned.has(path),
          ),
          (path) => {
            warned.add(path);

            return Effect.logWarning(
              missingFieldMessage(update.state.entity_id, path),
            );
          },
          { discard: true },
        ),
      line: (update: EntityUpdate) => {
        if (barJson) {
          return entityBar(update.state, update.name, options);
        }

        return onlyField === undefined
          ? update.state.state
          : entityField(update.state, update.name, onlyField);
      },
      value: (update: EntityUpdate): Schema.Json =>
        fields.length > 0
          ? entityFieldValues(update.state, update.name, fields)
          : update,
    };
  });

const keyedByEntity = (
  updates: ReadonlyArray<EntityUpdate>,
  value: (update: EntityUpdate) => Schema.Json,
) =>
  JSON.stringify(
    Object.fromEntries(
      updates.map((update) => [update.state.entity_id, value(update)]),
    ),
  );

// Plain lines name their entity unless the target is one entity ID.
const plainLine =
  (target: Target, line: (update: EntityUpdate) => string) =>
  (update: EntityUpdate) =>
    isSingleEntityTarget(target)
      ? line(update)
      : `${update.state.entity_id}\t${line(update)}`;

// Drops lines that repeat the entity's previous line.
const changedPerEntity = <E, R>(
  lines: Stream.Stream<readonly [entityId: string, line: string], E, R>,
) =>
  Stream.unwrap(
    Effect.sync(() => {
      const previous = new Map<string, string>();

      return lines.pipe(
        Stream.filter(([entityId, line]) => {
          if (previous.get(entityId) === line) {
            return false;
          }

          previous.set(entityId, line);

          return true;
        }),
        Stream.map(([, line]) => line),
      );
    }),
  );

const entityReadConfig = {
  domain: optionalFlag(
    Flag.String("domain"),
    "Only entities in this domain, such as light",
  ),
  deviceClass: optionalFlag(
    Flag.String("device-class"),
    "Only entities with this device class, such as temperature",
  ),
  ...entityOutputFlags,
  target: targetConfig(undefined),
};

const withDeviceClass =
  (deviceClass: Option.Option<string>) => (update: EntityUpdate) =>
    Option.match(deviceClass, {
      onNone: () => true,
      onSome: (wanted) => update.state.attributes?.device_class === wanted,
    });

// The entities a read matches now, failing when there are none, or when
// --bar-json needs exactly one and there are more.
const matchedEntities = Effect.fn("matchedEntities")(function* (
  target: Target,
  domain: Option.Option<string>,
  deviceClass: Option.Option<string>,
  barJson: boolean,
) {
  const updates = (yield* getEntities(
    target,
    Option.getOrUndefined(domain),
  )).filter(withDeviceClass(deviceClass));

  if (updates.length === 0) {
    return yield* failWith("The target matches no entity");
  }

  if (!barJson) {
    return updates;
  }

  const update = yield* exactlyOne(
    updates,
    ({ state }) => state.entity_id,
  ).pipe(
    Effect.mapError(
      (error) =>
        new CommandError({
          message: `${error.message}; --bar-json shows one entity`,
        }),
    ),
  );

  return [update];
});

const watch = Command.make(
  "watch",
  entityReadConfig,
  ({ domain, deviceClass, target, ...output }) =>
    Effect.gen(function* () {
      const format = yield* entityFormatter(output);

      if (!output.barJson && !output.json && output.fields.length === 0) {
        yield* Effect.logWarning(
          "Watch output is plain text. Use --json, --field or --bar-json for output in scripts and bars.",
        );
      }

      const entityTarget = toTarget(undefined, target);

      const matched = yield* matchedEntities(
        entityTarget,
        domain,
        deviceClass,
        output.barJson,
      );

      const updates = (
        output.barJson
          ? watchUpdates({ entity_id: matched[0].state.entity_id })
          : watchUpdates(entityTarget, Option.getOrUndefined(domain))
      ).pipe(
        Stream.filter(withDeviceClass(deviceClass)),
        Stream.tap(format.warnMissing),
      );

      yield* (
        format.keyed
          ? updates.pipe(
              Stream.map(
                (update) =>
                  [
                    update.state.entity_id,
                    keyedByEntity([update], format.value),
                  ] as const,
              ),
            )
          : updates.pipe(
              Stream.map(
                (update) =>
                  [
                    update.state.entity_id,
                    output.barJson
                      ? format.line(update)
                      : plainLine(entityTarget, format.line)(update),
                  ] as const,
              ),
            )
      ).pipe(
        changedPerEntity,
        Stream.runForEach((line) => Console.log(line)),
      );
    }).pipe(withBridge),
).pipe(
  Command.withAlias("w"),
  Command.withDescription(
    "Print the state of every entity a target matches now and on every change",
  ),
);

const get = Command.make(
  "get",
  entityReadConfig,
  ({ domain, deviceClass, target, ...output }) =>
    Effect.gen(function* () {
      const format = yield* entityFormatter(output);

      const entityTarget = toTarget(undefined, target);

      const updates = yield* matchedEntities(
        entityTarget,
        domain,
        deviceClass,
        output.barJson,
      );

      yield* Effect.forEach(updates, format.warnMissing, { discard: true });

      if (format.keyed) {
        yield* Console.log(keyedByEntity(updates, format.value));

        return;
      }

      const lines =
        output.barJson || isSingleEntityTarget(entityTarget)
          ? updates.map(format.line)
          : entityLines(
              updates.map(
                (update) =>
                  [update.state.entity_id, format.line(update)] as const,
              ),
              Boolean(process.stdout.isTTY),
            );

      yield* Effect.forEach(lines, (line) => Console.log(line), {
        discard: true,
      });
    }).pipe(withBridge),
).pipe(
  Command.withAlias("g"),
  Command.withDescription(
    "Print the state of every entity a target matches once",
  ),
);

// A name with its ID, or the ID alone when it has no name.
const named = (name: string | null, id: string) =>
  name === null || name === id ? id : `${name} (${id})`;

const registryEntryText = (entry: RegistryEntry) => {
  const lines = [`${entry.kind} ${named(entry.name, entry.id)}`];

  if (entry.unique_id !== undefined && entry.unique_id !== null) {
    lines.push(`  unique ID: ${entry.unique_id}`);
  }

  if (entry.area !== undefined) {
    lines.push(
      `  area: ${entry.area === null ? "none" : named(entry.area.name, entry.area.area_id)}`,
    );
  }

  if (entry.device_id !== undefined && entry.device_id !== null) {
    lines.push(`  device: ${entry.device_id}`);
  }

  lines.push(
    `  labels: ${
      entry.labels.length === 0
        ? "none"
        : entry.labels
            .map((label) => named(label.name, label.label_id))
            .join(", ")
    }`,
  );

  if (entry.categories !== undefined) {
    lines.push(
      ...(entry.categories.length === 0
        ? ["  categories: none"]
        : entry.categories.map(
            (category) =>
              `  category in ${category.scope}: ${named(category.name, category.category_id)}`,
          )),
    );
  }

  return lines.join("\n");
};

const registryJsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print as JSON"),
  Flag.withDefault(false),
);

// What a label or device area change applies to. Nothing is expanded, so an
// area is the area itself, not what's in it.
const registryItemFlags = {
  entity: Flag.String("entity").pipe(
    Flag.withDescription(
      "Entity ID, such as automation.morning; repeat for more",
    ),
    Flag.atLeast(0),
  ),
  device: Flag.String("device").pipe(
    Flag.withDescription("Device ID or name; repeat for more"),
    Flag.atLeast(0),
  ),
  area: Flag.String("area").pipe(
    Flag.withDescription("Area ID or name; repeat for more"),
    Flag.atLeast(0),
  ),
};

const registryItems = (input: {
  readonly entity: ReadonlyArray<string>;
  readonly device: ReadonlyArray<string>;
  readonly area: ReadonlyArray<string>;
}) => ({
  entity_id: input.entity,
  device_id: input.device,
  area_id: input.area,
});

const couldNot = (action: string) => (error: HomeAssistantError) =>
  failWith(`could not ${action}: ${error.message}`);

const registryFailures = (action: string) => ({
  HomeAssistantError: couldNot(action),
  TargetError: (error: TargetError) => failWith(error.message),
});

// Prints changed items as JSON with --json; otherwise says nothing, as other
// writes do.
const printEntries = (entries: ReadonlyArray<RegistryEntry>, json: boolean) =>
  json ? Console.log(JSON.stringify(entries)) : Effect.void;

// An empty value clears the field.
const clearableFlag = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withDescription(`${description}; an empty value clears it`),
    Flag.optional,
    Flag.map(Option.map((value) => (value === "" ? null : value))),
  );

const labelFieldFlags = {
  icon: clearableFlag("icon", "Icon, such as mdi:lightbulb"),
  color: clearableFlag(
    "color",
    "Colour: a theme colour, such as indigo or light-blue, or a hex colour, such as #ff0000",
  ),
  description: clearableFlag("description", "Description"),
};

const labelArgument = Argument.String("label").pipe(
  Argument.withDescription("Label ID or name"),
);

const changeLabelsCommand = (name: "add" | "remove") =>
  Command.make(
    name,
    {
      labels: Argument.String("label").pipe(
        Argument.withDescription("Label ID or name; repeat for more"),
        Argument.atLeast(1),
      ),
      ...registryItemFlags,
      json: registryJsonFlag,
    },
    (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;

        const entries = yield* client
          .ChangeLabels({
            ...registryItems(input),
            [name]: input.labels,
          })
          .pipe(Effect.catchTags(registryFailures(`${name} labels`)));

        yield* printEntries(entries, input.json);
      }).pipe(withBridge),
  ).pipe(
    Command.withDescription(
      name === "add"
        ? "Add labels to entities, devices and areas, keeping the labels they have. --json prints each item afterwards"
        : "Remove labels from entities, devices and areas, keeping their other labels. --json prints each item afterwards",
    ),
  );

const label = domainCommand(
  "label",
  undefined,
  "Labels: list, create, change and delete them, and add them to or remove them from entities, devices and areas. Changes need an admin token",
  [
    Command.make("list", { json: registryJsonFlag }, (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;

        const labels = yield* client
          .GetLabels()
          .pipe(Effect.catchTag("HomeAssistantError", couldNot("read labels")));

        if (input.json) {
          yield* Console.log(JSON.stringify(labels));

          return;
        }

        yield* Effect.forEach(
          labels,
          (entry) =>
            Console.log(
              entry.description === null || entry.description === ""
                ? named(entry.name, entry.label_id)
                : `${named(entry.name, entry.label_id)}: ${entry.description}`,
            ),
          { discard: true },
        );
      }).pipe(withBridge),
    ).pipe(
      Command.withAlias("ls"),
      Command.withDescription("List every label by name, with its ID"),
    ),
    Command.make(
      "create",
      {
        name: Argument.String("name").pipe(
          Argument.withDescription("The new label's name"),
        ),
        ...labelFieldFlags,
        json: registryJsonFlag,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const created = yield* client
            .CreateLabel({
              name: input.name,
              ...setFields({
                icon: input.icon,
                color: input.color,
                description: input.description,
              }),
            })
            .pipe(
              Effect.catchTag(
                "HomeAssistantError",
                couldNot("create the label"),
              ),
            );

          yield* Console.log(
            input.json ? JSON.stringify(created) : created.label_id,
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Create a label and print its ID, which Home Assistant makes from its name",
      ),
    ),
    Command.make(
      "update",
      {
        label: labelArgument,
        name: optionalFlag(Flag.String("name"), "New name"),
        ...labelFieldFlags,
        json: registryJsonFlag,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const updated = yield* client
            .UpdateLabel({
              label: input.label,
              ...setFields({
                name: input.name,
                icon: input.icon,
                color: input.color,
                description: input.description,
              }),
            })
            .pipe(Effect.catchTags(registryFailures("update the label")));

          if (input.json) {
            yield* Console.log(JSON.stringify(updated));
          }
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Change a label's name, icon, colour or description, leaving the rest. Its ID stays the same",
      ),
    ),
    Command.make("delete", { label: labelArgument }, (input) =>
      Effect.gen(function* () {
        const client = yield* BridgeClient;

        yield* client
          .DeleteLabel({ label: input.label })
          .pipe(Effect.catchTags(registryFailures("delete the label")));
      }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Delete a label, taking it off everything that has it",
      ),
    ),
    changeLabelsCommand("add"),
    changeLabelsCommand("remove"),
  ],
);

const scopeArgument = Argument.String("scope").pipe(
  Argument.withDescription(
    "The category scope: automation, script, scene or helpers in Home Assistant's own pages",
  ),
);

const categoryArgument = Argument.String("category").pipe(
  Argument.withDescription("Category ID or name"),
);

const categoryEntitiesArgument = Argument.String("entity_id").pipe(
  Argument.withDescription(
    "Entity ID, such as automation.morning; repeat for more",
  ),
  Argument.atLeast(1),
);

const categoryScopeFlag = optionalFlag(
  Flag.String("scope"),
  "The category scope, such as helpers (default: the entity's domain for automations, scripts and scenes)",
);

const category = domainCommand(
  "category",
  undefined,
  "Categories of automations, scripts, scenes and helpers: list, create, change and delete them, and put entities in them. Changes need an admin token",
  [
    Command.make(
      "list",
      { scope: scopeArgument, json: registryJsonFlag },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const categories = yield* client
            .GetCategories({ scope: input.scope })
            .pipe(
              Effect.catchTag(
                "HomeAssistantError",
                couldNot(`read ${input.scope} categories`),
              ),
            );

          if (input.json) {
            yield* Console.log(JSON.stringify(categories));

            return;
          }

          yield* Effect.forEach(
            categories,
            (entry) => Console.log(named(entry.name, entry.category_id)),
            { discard: true },
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("ls"),
      Command.withDescription(
        "List a scope's categories by name, with their IDs",
      ),
    ),
    Command.make(
      "create",
      {
        scope: scopeArgument,
        name: Argument.String("name").pipe(
          Argument.withDescription("The new category's name"),
        ),
        icon: optionalFlag(Flag.String("icon"), "Icon, such as mdi:lightbulb"),
        json: registryJsonFlag,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const created = yield* client
            .CreateCategory({
              scope: input.scope,
              name: input.name,
              ...setFields({ icon: input.icon }),
            })
            .pipe(
              Effect.catchTag(
                "HomeAssistantError",
                couldNot("create the category"),
              ),
            );

          yield* Console.log(
            input.json ? JSON.stringify(created) : created.category_id,
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription("Create a category in a scope and print its ID"),
    ),
    Command.make(
      "update",
      {
        scope: scopeArgument,
        category: categoryArgument,
        name: optionalFlag(Flag.String("name"), "New name"),
        icon: clearableFlag("icon", "Icon, such as mdi:lightbulb"),
        json: registryJsonFlag,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const updated = yield* client
            .UpdateCategory({
              scope: input.scope,
              category: input.category,
              ...setFields({ name: input.name, icon: input.icon }),
            })
            .pipe(Effect.catchTags(registryFailures("update the category")));

          if (input.json) {
            yield* Console.log(JSON.stringify(updated));
          }
        }).pipe(withBridge),
    ).pipe(Command.withDescription("Rename a category or change its icon")),
    Command.make(
      "delete",
      { scope: scopeArgument, category: categoryArgument },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          yield* client
            .DeleteCategory({ scope: input.scope, category: input.category })
            .pipe(Effect.catchTags(registryFailures("delete the category")));
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Delete a category, taking every entity out of it",
      ),
    ),
    Command.make(
      "set",
      {
        scope: categoryScopeFlag,
        json: registryJsonFlag,
        category: categoryArgument,
        entities: categoryEntitiesArgument,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const entries = yield* client
            .SetCategory({
              entity_id: input.entities,
              scope: Option.getOrUndefined(input.scope),
              category: input.category,
            })
            .pipe(Effect.catchTags(registryFailures("set the category")));

          yield* printEntries(entries, input.json);
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Put entities in a category, moving them from any other in the same scope. --json prints each entity afterwards",
      ),
    ),
    Command.make(
      "clear",
      {
        scope: categoryScopeFlag,
        json: registryJsonFlag,
        entities: categoryEntitiesArgument,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const entries = yield* client
            .SetCategory({
              entity_id: input.entities,
              scope: Option.getOrUndefined(input.scope),
              category: null,
            })
            .pipe(Effect.catchTags(registryFailures("clear the category")));

          yield* printEntries(entries, input.json);
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Take entities out of their category in the scope. --json prints each entity afterwards",
      ),
    ),
  ],
);

const deviceArgument = Argument.String("device").pipe(
  Argument.withDescription("Device ID or name; repeat for more"),
  Argument.atLeast(1),
);

const device = domainCommand(
  "device",
  undefined,
  "Device registry changes. They need an admin token",
  [
    Command.make(
      "set-area",
      {
        json: registryJsonFlag,
        area: Argument.String("area").pipe(
          Argument.withDescription("Area ID or name"),
        ),
        devices: deviceArgument,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const entries = yield* client
            .SetDeviceArea({ device_id: input.devices, area: input.area })
            .pipe(Effect.catchTags(registryFailures("set the area")));

          yield* printEntries(entries, input.json);
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Move devices to an area. Their entities without an area of their own follow. --json prints each device afterwards",
      ),
    ),
    Command.make(
      "clear-area",
      { json: registryJsonFlag, devices: deviceArgument },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const entries = yield* client
            .SetDeviceArea({ device_id: input.devices, area: null })
            .pipe(Effect.catchTags(registryFailures("clear the area")));

          yield* printEntries(entries, input.json);
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Take devices out of their area. --json prints each device afterwards",
      ),
    ),
  ],
);

const entity = domainCommand(
  "entity",
  undefined,
  "Entity registry changes, for device entities, automations, scripts and helpers alike. They need an admin token",
  [
    Command.make(
      "set-area",
      {
        json: registryJsonFlag,
        area: Argument.String("area").pipe(
          Argument.withDescription("Area ID or name"),
        ),
        entities: categoryEntitiesArgument,
      },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const entries = yield* client
            .SetEntityArea({ entity_id: input.entities, area: input.area })
            .pipe(Effect.catchTags(registryFailures("set the area")));

          yield* printEntries(entries, input.json);
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Give entities an area of their own, overriding their device's. --json prints each entity afterwards",
      ),
    ),
    Command.make(
      "clear-area",
      { json: registryJsonFlag, entities: categoryEntitiesArgument },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const entries = yield* client
            .SetEntityArea({ entity_id: input.entities, area: null })
            .pipe(Effect.catchTags(registryFailures("clear the area")));

          yield* printEntries(entries, input.json);
        }).pipe(withBridge),
    ).pipe(
      Command.withDescription(
        "Clear entities' own area, so each follows its device's again. --json prints each entity afterwards",
      ),
    ),
  ],
);

const registry = domainCommand(
  "registry",
  undefined,
  "Read what Home Assistant's registries hold about entities, devices and areas",
  [
    Command.make(
      "get",
      { ...registryItemFlags, json: registryJsonFlag },
      (input) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          const entries = yield* client
            .GetRegistryEntries(registryItems(input))
            .pipe(Effect.catchTags(registryFailures("read the registries")));

          yield* Console.log(
            input.json
              ? JSON.stringify(entries)
              : entries.map(registryEntryText).join("\n"),
          );
        }).pipe(withBridge),
    ).pipe(
      Command.withAlias("g"),
      Command.withDescription(
        "Print the labels and area of entities, devices and areas, and each entity's device and categories",
      ),
    ),
  ],
);

const reportCliCause = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) {
    return Effect.failCause(cause);
  }

  const error = Cause.squash(cause);

  const setExitCode = Effect.sync(() => {
    process.exitCode = 1;
  });

  // effect/cli has already printed help and the usage error.
  if (CliError.isCliError(error)) {
    return setExitCode;
  }

  const message = Predicate.hasProperty(error, "message")
    ? String(error.message)
    : String(error);

  return Console.error(`ha-bridge: ${message}`).pipe(
    Effect.andThen(setExitCode),
  );
};

const commands = [
  serve,
  setup,
  get,
  watch,
  assistSatellite,
  domainCommand("input_boolean", "ib", "Input boolean actions", [
    ...toggleCommands("input_boolean", InputBoolean),
    reloadCommand("input_boolean", InputBoolean.reload),
  ]),
  inputNumber,
  light,
  domainCommand(
    "switch",
    "s",
    "Switch actions",
    toggleCommands("switch", Switch),
  ),
  cover,
  climate,
  camera,
  button,
  inputButton,
  lock,
  valve,
  siren,
  remote,
  select,
  inputSelect,
  number,
  text,
  inputText,
  date,
  time,
  dateTime,
  inputDateTime,
  counter,
  script,
  automation,
  scene,
  timer,
  timerList,
  schedule,
  group,
  homeAssistant,
  fan,
  humidifier,
  waterHeater,
  mediaPlayer,
  vacuum,
  lawnMower,
  alarm,
  update,
  notify,
  persistentNotification,
  tts,
  todo,
  calendar,
  weather,
  conversation,
  aiTask,
  image,
  collectionImage,
  imageProcessing,
  deviceTracker,
  alert,
  utilityMeter,
  logbook,
  systemLog,
  logs,
  logger,
  recorder,
  frontend,
  backup,
  wakeOnLan,
  hassio,
  shellCommand,
  restCommand,
  pythonScript,
  cloud,
  ffmpeg,
  googleAssistant,
  lovelace,
  template,
  eventCommand,
  triggerCommand,
  conditionCommand,
  historyCommand,
  label,
  category,
  device,
  entity,
  registry,
  ...yamlReloadCommands,
] as const;

const searchKinds = ["entity", "device", "area", "command"] as const;

const emptySearch =
  "enter something to search for, or a target, --domain or --device-class to list";

const search = Command.make(
  "search",
  {
    query: Argument.String("query").pipe(
      Argument.withDescription(
        "Words to search for, such as kitchen lamp; leave out to list everything the target and filters match",
      ),
      Argument.atLeast(0),
    ),
    kinds: Flag.Literals("kind", searchKinds).pipe(
      Flag.withDescription(
        "Only return this kind; repeat for more (default: all)",
      ),
      Flag.atLeast(0),
    ),
    domain: optionalFlag(
      Flag.String("domain"),
      "Only entities in this domain, such as light, and the devices, areas and commands for it",
    ),
    deviceClass: optionalFlag(
      Flag.String("device-class"),
      "Only entities with this device class, such as temperature, and their devices and areas",
    ),
    limit: Flag.Int("limit").pipe(
      Flag.withDescription("Most results to show"),
      Flag.withDefault(20),
    ),
    page: optionalFlag(
      Flag.Int("page"),
      "Show this page of --limit results, starting at 1",
    ),
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Print the results as JSON"),
      Flag.withDefault(false),
    ),
    target: targetFlags,
  },
  (input) =>
    Effect.gen(function* () {
      const query = input.query.join(" ").trim();
      const target = toTarget(undefined, input.target);

      if (isEmptyTarget(target) && target.exclude !== undefined) {
        return yield* noTarget(target);
      }

      const hasTarget = !isEmptyTarget(target);
      const domain = Option.getOrUndefined(input.domain);
      const deviceClass = Option.getOrUndefined(input.deviceClass);

      if (
        query === "" &&
        !hasTarget &&
        domain === undefined &&
        deviceClass === undefined
      ) {
        return yield* failWith(emptySearch);
      }

      if (input.limit < 1) {
        return yield* failWith("--limit must be at least 1");
      }

      const page = Option.getOrUndefined(input.page);

      if (page !== undefined && page < 1) {
        return yield* failWith("--page must be at least 1");
      }

      const offset = page === undefined ? 0 : (page - 1) * input.limit;
      const kinds = input.kinds.length === 0 ? searchKinds : input.kinds;
      const haKinds = kinds.filter((kind) => kind !== "command");

      // Commands are only searched by text, and have no target or device
      // class.
      const includeCommands =
        kinds.includes("command") &&
        query !== "" &&
        !hasTarget &&
        deviceClass === undefined;

      const searchBridge = (limit: number, offset: number) =>
        Effect.gen(function* () {
          const client = yield* BridgeClient;

          return yield* client
            .Search({
              query: query === "" ? undefined : query,
              target: hasTarget ? target : undefined,
              kinds: haKinds,
              domain,
              deviceClass,
              limit,
              offset,
            })
            .pipe(Effect.catchTag("SearchEmpty", () => failWith(emptySearch)));
        }).pipe(withBridge);

      const noResults: SearchResults = {
        results: [],
        total: 0,
        unavailable: [],
      };

      const found = yield* Effect.gen(function* () {
        if (!includeCommands) {
          return yield* searchBridge(input.limit, offset);
        }

        const fromBridge =
          haKinds.length === 0
            ? noResults
            : yield* searchBridge(Number.MAX_SAFE_INTEGER, 0);

        const fromCommands = yield* (yield* Search).fuzzy({
          items: commandItems(commands).filter(
            (item) =>
              domain === undefined || item.path.split(" ")[0] === domain,
          ),
          query,
          keys: commandKeys,
          primary: (item) => item.path,
          overrides: { limit: Number.POSITIVE_INFINITY },
        });

        const merged = selectResults<SearchMatch | CommandMatch, string>(
          [
            ...fromBridge.results.map((result) => ({
              item: result,
              score: result.score,
              matched: result.matched,
            })),
            ...fromCommands.results.map(({ item, score, matched }) => ({
              item: toCommandMatch(item, score, matched),
              score,
              matched,
            })),
          ],
          (result) => result.name,
          { limit: input.limit, offset },
        );

        return {
          results: merged.results.map(({ item }) => item),
          total: merged.total,
          unavailable: fromBridge.unavailable,
        };
      });

      if (found.unavailable.length > 0) {
        yield* Effect.logWarning(
          `Results may be incomplete; the bridge could not load the ${found.unavailable.join(", ")}`,
        );
      }

      const pages = Math.ceil(found.total / input.limit);

      if (input.json) {
        // JSON.stringify leaves out page and pages without --page.
        yield* Console.log(
          JSON.stringify({
            ...found,
            page,
            pages: page === undefined ? undefined : pages,
          }),
        );

        return;
      }

      yield* Effect.forEach(
        found.results,
        (result) => Console.log(searchLine(result)),
        { discard: true },
      );

      if (found.results.length === 0) {
        yield* Console.error(
          found.total === 0 ? "No matches" : `No matches on page ${page}`,
        );
      } else if (page !== undefined || found.results.length < found.total) {
        yield* Console.error(
          `Showing ${offset + 1}-${offset + found.results.length} of ${found.total}${
            page === undefined
              ? "; use --limit or --page for more"
              : `, page ${page} of ${pages}`
          }`,
        );
      }
    }).pipe(Effect.provide(Search.layer)),
).pipe(
  Command.withDescription(
    "Search Home Assistant entities, devices and areas, and ha-bridge commands",
  ),
);

const agentTools = Command.make(
  "tools",
  {
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Print as JSON (the only format)"),
      Flag.withDefault(true),
    ),
  },
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      const available = yield* socketPath.pipe(
        Effect.flatMap((path) => fs.exists(path)),
        Effect.orElseSucceed(() => false),
      );

      yield* Console.log(JSON.stringify(manifest(available), null, 2));
    }),
).pipe(
  Command.withDescription(
    "Print the Code Mode tools as JSON, and whether the bridge's socket exists",
  ),
);

const agentCall = Command.make(
  "call",
  {
    tool: Argument.Literals("tool", agentToolNames).pipe(
      Argument.withDescription("The tool to run, from ha-bridge agent tools"),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const text = yield* Effect.tryPromise({
        try: () => Bun.stdin.text(),
        catch: () => new CommandError({ message: "could not read stdin" }),
      });

      yield* Console.log(yield* callAgentTool(input.tool, text));
    }).pipe(withBridge),
).pipe(
  Command.withDescription(
    "Run a Code Mode tool with its input as JSON on stdin and print its result as JSON",
  ),
);

const agent = Command.make("agent").pipe(
  Command.withDescription("The Code Mode tools the OpenCode plugin registers"),
  Command.withSubcommands([agentTools, agentCall]),
);

// Exported so scripts/generate-cli-reference.ts can read every command's help.
export const cli = haBridge.pipe(
  Command.withSubcommands([...commands, search, agent]),
);

if (import.meta.main) {
  cli.pipe(
    Command.run({ version: packageJson.version }),
    Effect.catchCause(reportCliCause),
    Effect.provide(
      Layer.mergeAll(
        BunServices.layer,
        Layer.succeed(Logger.LogToStderr, true),
      ),
    ),
    BunRuntime.runMain,
  );
}
