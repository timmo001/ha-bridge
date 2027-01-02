// The made-up house in the demo clip: its drawings, and the files of the
// throwaway Home Assistant that shows them on stock cards.
import { Predicate, Schema } from "effect";

// Red, green and blue
const Colour = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]);

type Colour = typeof Colour.Type;

const warmWhite: Colour = [255, 222, 168];

const night: Colour = [34, 42, 72];

// Every 30 degrees of hue a light can be set to, each with its own drawing
const hues = Array.from({ length: 12 }, (_, index) => index * 30);

// What a light of this hue looks like in a room, paler than the pure colour
const hueColour = (hue: number): Colour => {
  const channel = (offset: number) => {
    const position = (offset + hue / 30) % 12;

    return Math.round(
      255 *
        (0.62 - 0.34 * Math.max(-1, Math.min(position - 3, 9 - position, 1))),
    );
  };

  return [channel(0), channel(8), channel(4)];
};

const css = (colour: Colour) => `rgb(${colour.join(" ")})`;

// A thing's own colour under a light
const under =
  (light: Colour) =>
  (red: number, green: number, blue: number): string =>
    css([
      Math.round((red * light[0]) / 255),
      Math.round((green * light[1]) / 255),
      Math.round((blue * light[2]) / 255),
    ]);

type Paint = ReturnType<typeof under>;

const Room = Schema.Struct({
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  wall: Colour,
  // A schema can only check that it's a function.
  furniture: Schema.declare((value): value is (paint: Paint) => string =>
    Predicate.isFunction(value),
  ),
});

type Room = typeof Room.Type;

const rooms: ReadonlyArray<Room> = [
  {
    name: "Bedroom",
    x: 150,
    y: 205,
    width: 590,
    height: 255,
    wall: [196, 214, 226],
    furniture: (paint) => `
      <rect x="215" y="345" width="26" height="100" rx="8" fill="${paint(140, 96, 64)}"/>
      <rect x="230" y="392" width="270" height="42" rx="10" fill="${paint(240, 236, 228)}"/>
      <rect x="310" y="380" width="196" height="54" rx="14" fill="${paint(92, 138, 178)}"/>
      <rect x="246" y="370" width="62" height="28" rx="12" fill="${paint(255, 255, 255)}"/>
      <rect x="590" y="290" width="104" height="155" rx="6" fill="${paint(168, 120, 82)}"/>
      <path d="M642 296V440" stroke="${paint(112, 76, 50)}" stroke-width="5"/>`,
  },
  {
    name: "Study",
    x: 760,
    y: 205,
    width: 590,
    height: 255,
    wall: [214, 222, 190],
    furniture: (paint) => `
      <rect x="850" y="375" width="270" height="14" rx="4" fill="${paint(168, 120, 82)}"/>
      <path d="M868 389V445M1102 389V445" stroke="${paint(140, 96, 64)}" stroke-width="12"/>
      <rect x="930" y="300" width="112" height="64" rx="6" fill="${paint(60, 66, 80)}"/>
      <path d="M986 364V376" stroke="${paint(60, 66, 80)}" stroke-width="12"/>
      <rect x="1180" y="270" width="120" height="175" rx="6" fill="${paint(140, 96, 64)}"/>
      <path d="M1194 316H1286M1194 372H1286M1194 428H1286" stroke="${paint(206, 92, 76)}" stroke-width="30" stroke-dasharray="14 5 20 4 10 6"/>`,
  },
  {
    name: "Lounge",
    x: 150,
    y: 480,
    width: 1200,
    height: 420,
    wall: [238, 212, 184],
    furniture: (paint) => `
      <rect x="215" y="570" width="210" height="170" rx="8" fill="${paint(250, 250, 245)}"/>
      <path d="M227 582H413V728H227Z" fill="rgb(24 34 74)"/>
      <path d="M320 582V728M227 655H413" stroke="${paint(250, 250, 245)}" stroke-width="9"/>
      <rect x="860" y="570" width="170" height="112" rx="6" fill="${paint(120, 84, 58)}"/>
      <path d="M872 582H1018V670H872Z" fill="${paint(132, 190, 200)}"/>
      <path d="M872 670L920 612 958 650 984 626 1018 670Z" fill="${paint(70, 130, 110)}"/>
      <ellipse cx="750" cy="876" rx="400" ry="17" fill="${paint(206, 92, 76)}"/>
      <rect x="500" y="690" width="420" height="120" rx="28" fill="${paint(64, 138, 140)}"/>
      <rect x="470" y="745" width="480" height="98" rx="26" fill="${paint(82, 164, 164)}"/>
      <path d="M710 752V836" stroke="${paint(58, 126, 128)}" stroke-width="5"/>
      <rect x="540" y="716" width="88" height="66" rx="14" fill="${paint(244, 190, 84)}"/>
      <path d="M510 843V866M910 843V866" stroke="${paint(120, 84, 58)}" stroke-width="15"/>
      <rect x="1120" y="590" width="170" height="285" rx="8" fill="${paint(140, 96, 64)}"/>
      <path d="M1136 645H1274M1136 733H1274M1136 821H1274" stroke="${paint(92, 138, 178)}" stroke-width="52" stroke-dasharray="20 6 30 5 14 7"/>
      <path d="M262 800H338L326 872H274Z" fill="${paint(206, 120, 80)}"/>
      <path d="M300 804C240 790 236 752 252 742 284 752 298 776 300 804 296 758 306 730 326 724 340 752 326 786 300 804 320 776 346 768 360 776 356 800 330 808 300 804" fill="${paint(84, 160, 96)}"/>`,
  },
];

const picture = (content: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1500 1000" width="1500" height="1000">${content}</svg>`;

const roomPicture = (room: Room, light: Colour | undefined) => {
  const paint = under(light ?? night);
  const middle = room.x + room.width / 2;
  const lamp = room.y + room.height * 0.22;
  const glow = light ?? warmWhite;

  return picture(`
    <defs>
      <radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="${middle}" cy="${lamp}" r="${room.width * 0.55}">
        <stop offset="0" stop-color="${css(glow)}" stop-opacity="0.75"/>
        <stop offset="1" stop-color="${css(glow)}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect x="${room.x}" y="${room.y}" width="${room.width}" height="${room.height}" fill="${paint(...room.wall)}"/>
    <rect x="${room.x}" y="${room.y + room.height - 32}" width="${room.width}" height="32" fill="${paint(176, 128, 88)}"/>
    ${room.furniture(paint)}
    ${light === undefined ? "" : `<rect x="${room.x}" y="${room.y}" width="${room.width}" height="${room.height}" fill="url(#glow)"/>`}
    <path d="M${middle} ${room.y}V${lamp - 20}" stroke="${paint(70, 74, 90)}" stroke-width="6"/>
    <path d="M${middle - 52} ${lamp + 16}Q${middle - 44} ${lamp - 26} ${middle} ${lamp - 26}T${middle + 52} ${lamp + 16}Z" fill="${paint(70, 74, 90)}"/>
    <ellipse cx="${middle}" cy="${lamp + 18}" rx="40" ry="14" fill="${light === undefined ? paint(150, 150, 160) : "rgb(255 252 240)"}"/>`);
};

const stars = Array.from(
  { length: 46 },
  (_, index) =>
    `<circle cx="${(index * 347) % 1500}" cy="${(index * 131) % 620}" r="${1.5 + (index % 3)}"/>`,
).join("");

const outside = picture(`
  <defs>
    <linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="rgb(10 16 42)"/><stop offset="1" stop-color="rgb(38 52 98)"/>
    </linearGradient>
  </defs>
  <rect width="1500" height="1000" fill="url(#sky)"/>
  <g fill="rgb(220 228 255)" opacity="0.7">${stars}</g>
  <circle cx="1390" cy="92" r="44" fill="rgb(240 236 214)"/>
  <rect y="915" width="1500" height="85" fill="rgb(24 46 44)"/>
  <rect x="1090" y="50" width="72" height="120" fill="rgb(92 62 62)"/>
  <path d="M85 205L270 60H1230L1415 205Z" fill="rgb(122 72 68)"/>
  <rect x="130" y="190" width="1240" height="730" fill="rgb(88 94 120)"/>`);

const slug = (room: Room) => room.name.toLowerCase();

// Home Assistant's own way to tell the drawing which colour the light is
const look = (room: Room) =>
  `{% set light = 'light.${slug(room)}_light' %}` +
  "{% set hs = state_attr(light, 'hs_color') %}" +
  "{% if not is_state(light, 'on') %}off" +
  "{% elif not hs or hs[1] < 60 %}white" +
  "{% else %}hue-{{ ((hs[0] / 30) | round(0) | int % 12) * 30 }}{% endif %}";

const lights = {
  off: undefined,
  white: warmWhite,
  ...Object.fromEntries(hues.map((hue) => [`hue-${hue}`, hueColour(hue)])),
} satisfies Record<string, Colour | undefined>;

export const houseName = "Pebble House";

// The room the commands are about, in fractions of the drawing
export const filmedRoom = { name: "Lounge", light: "light.lounge_light" };

export const areas = rooms.map((room) => ({
  name: room.name,
  entities: [
    `light.${slug(room)}_light`,
    ...(room.name === filmedRoom.name ? ["sensor.lounge_temperature"] : []),
  ],
}));

const configuration = (port: number) => ({
  homeassistant: {
    name: houseName,
    latitude: 0,
    longitude: 0,
    elevation: 0,
    unit_system: "metric",
    currency: "GBP",
    country: "GB",
    time_zone: "Europe/London",
    auth_providers: [
      {
        type: "trusted_networks",
        trusted_networks: ["127.0.0.1"],
        allow_bypass_login: true,
      },
      { type: "homeassistant" },
    ],
  },
  http: {
    server_host: "127.0.0.1",
    server_port: port,
    use_x_frame_options: false,
  },
  api: {},
  websocket_api: {},
  config: {},
  frontend: {},
  onboarding: {},
  // No actions, so Home Assistant itself remembers what each light was set to
  template: [
    {
      light: rooms.map((room) => ({
        name: `${room.name} light`,
        unique_id: `${slug(room)}_light`,
        turn_on: [],
        turn_off: [],
        set_level: [],
        set_hs: [],
      })),
    },
    {
      sensor: [
        {
          name: "Lounge temperature",
          unique_id: "lounge_temperature",
          state: "19.5",
          device_class: "temperature",
          unit_of_measurement: "°C",
        },
        ...rooms.map((room) => ({
          name: `${room.name} look`,
          unique_id: `${slug(room)}_look`,
          state: look(room),
        })),
      ],
    },
  ],
  lovelace: {
    dashboards: {
      "pebble-house": {
        mode: "yaml",
        title: houseName,
        icon: "mdi:home",
        filename: "house.yaml",
      },
    },
  },
});

const housePicture = {
  type: "picture-elements",
  image: "/local/outside.svg",
  elements: rooms.map((room) => ({
    type: "image",
    entity: `sensor.${slug(room)}_look`,
    image: `/local/${slug(room)}-off.svg`,
    state_image: Object.fromEntries(
      Object.keys(lights).map((name) => [
        name,
        `/local/${slug(room)}-${name}.svg`,
      ]),
    ),
    tap_action: { action: "none" },
    style: { left: "50%", top: "50%", width: "100%" },
  })),
};

const dashboard = {
  views: [
    {
      title: houseName,
      path: "house",
      type: "panel",
      cards: [
        {
          type: "vertical-stack",
          cards: [
            housePicture,
            {
              type: "grid",
              columns: 3,
              square: false,
              cards: rooms.map((room) => ({
                type: "tile",
                entity: `light.${slug(room)}_light`,
                name: room.name,
              })),
            },
          ],
        },
      ],
    },
  ],
};

// Every file of the Home Assistant's folder. JSON is YAML too.
export const houseFiles = (port: number): ReadonlyMap<string, string> =>
  new Map([
    ["configuration.yaml", JSON.stringify(configuration(port))],
    ["house.yaml", JSON.stringify(dashboard)],
    ["www/outside.svg", outside],
    ...rooms.flatMap((room) =>
      Object.entries(lights).map(
        ([name, light]) =>
          [`www/${slug(room)}-${name}.svg`, roomPicture(room, light)] as const,
      ),
    ),
  ]);
