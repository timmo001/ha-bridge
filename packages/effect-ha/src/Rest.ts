import { Effect, Redacted, Schema } from "effect";
import {
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
import { HomeAssistantError } from "./HomeAssistantError.js";

/** Schema for where Home Assistant's REST API is and the token to use. */
export const RestOptions = Schema.Struct({
  url: Schema.String,
  token: Schema.Redacted(Schema.String),
});

/** Where Home Assistant's REST API is and the token to use. */
export type RestOptions = typeof RestOptions.Type;

/**
 * Schema for where Supervisor requests go: through Core's proxy at
 * `/api/hassio/` with a Home Assistant token, or with `direct`, straight to
 * the Supervisor API at `url` (`http://supervisor`) with a Home Assistant
 * app's token. Core's proxy refuses apps, so they need the direct route.
 */
export const SupervisorOptions = Schema.Struct({
  ...RestOptions.fields,
  direct: Schema.optional(Schema.Boolean),
});

/** Where Supervisor requests go and the token to use. */
export type SupervisorOptions = typeof SupervisorOptions.Type;

const decodeMessage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ message: Schema.String })),
);

const baseUrl = (options: RestOptions) => options.url.replace(/\/$/, "");

const restUrl = (options: RestOptions, path: string) =>
  `${baseUrl(options)}/api/${path}`;

const supervisorUrl = (options: SupervisorOptions, path: string) =>
  options.direct === true
    ? `${baseUrl(options)}/${path}`
    : restUrl(options, `hassio/${path}`);

const send = Effect.fnUntraced(function* (
  token: Redacted.Redacted,
  method: "GET" | "POST" | "DELETE",
  url: string,
  path: string,
  request: HttpClientRequest.Options.NoUrl,
) {
  const http = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest(HttpClientRequest.bearerToken(token)),
  );

  return yield* http
    .execute(HttpClientRequest.make(method)(url, request))
    .pipe(
      Effect.mapError(
        (error) =>
          new HomeAssistantError({ message: `${path}: ${error.message}` }),
      ),
    );
});

/**
 * Sends a request to Home Assistant's REST API at `/api/<path>` and returns
 * the response whatever its status.
 */
export const restResponse = (
  options: RestOptions,
  method: "GET" | "POST" | "DELETE",
  path: string,
  request: HttpClientRequest.Options.NoUrl = {},
) => send(options.token, method, restUrl(options, path), path, request);

/**
 * Fails with what Home Assistant or the Supervisor said when the response has
 * an error status.
 */
export const requireOk = Effect.fnUntraced(function* (
  path: string,
  response: HttpClientResponse.HttpClientResponse,
) {
  if (response.status >= 400) {
    const body = (yield* response.text.pipe(
      Effect.orElseSucceed(() => ""),
    )).trim();

    // Home Assistant's views answer {"message": ...}.
    const said = yield* decodeMessage(body).pipe(
      Effect.map(({ message }) => message),
      Effect.orElseSucceed(() => body),
    );

    return yield* new HomeAssistantError({
      message: `${path} answered ${response.status}${said === "" ? "" : `: ${said}`}`,
      status: response.status,
    });
  }

  return response;
});

/**
 * Sends a REST API request that fails if Home Assistant answers with an error
 * status.
 */
export const restRequest = (
  options: RestOptions,
  method: "GET" | "POST" | "DELETE",
  path: string,
  request: HttpClientRequest.Options.NoUrl = {},
) =>
  Effect.flatMap(restResponse(options, method, path, request), (response) =>
    requireOk(path, response),
  );

/**
 * Sends a request to the Supervisor API, such as a GET from `host/logs`, that
 * fails if the Supervisor answers with an error status.
 */
export const supervisorRequest = (
  options: SupervisorOptions,
  path: string,
  request: HttpClientRequest.Options.NoUrl = {},
  method: "GET" | "POST" = "GET",
) =>
  Effect.flatMap(
    send(options.token, method, supervisorUrl(options, path), path, request),
    (response) => requireOk(path, response),
  );
