import { Schema } from "effect";

/** A failed request to Home Assistant or the Supervisor. */
export class HomeAssistantError extends Schema.TaggedError<HomeAssistantError>()(
  "HomeAssistantError",
  {
    message: Schema.String,
    // The HTTP status, when a REST or Supervisor request answered one.
    status: Schema.optionalKey(Schema.Finite),
  },
) {}
