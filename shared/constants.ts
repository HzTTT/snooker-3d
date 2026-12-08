// Physical constants and table dimensions (SI units: metres, kilograms, seconds).
// Coordinate system: x runs along the table (baulk end at -x, black/top end at +x), z across it,
// y is up. The bed (cloth surface) is the plane y = 0, so a ball resting on the bed has y = BALL_R.
//
// Everything in shared/ that feeds the simulation is restricted to + - * / and Math.sqrt so that the
// physics is bit-for-bit reproducible on every IEEE-754 engine (server and both clients).

export const BALL_R = 0.02625; // 52.5 mm snooker ball
export const BALL_D = 2 * BALL_R;
export const BALL_M = 0.142;
/** Solid-sphere moment-of-inertia coefficient (2/5). */
export const SPHERE_INERTIA_COEFF = 0.4;
export const BALL_I = SPHERE_INERTIA_COEFF * BALL_M * BALL_R * BALL_R;
export const GRAVITY = 9.81;

// Playing area, measured between cushion noses (full-size 12 ft table).
export const TABLE_L = 3.569;
export const TABLE_W = 1.778;
export const HL = TABLE_L / 2;
export const HW = TABLE_W / 2;

/** Height of the cushion nose above the bed (0.7 ball diameters). */
export const NOSE_H = 0.7 * BALL_D;
/** sin/cos of the angle between the ball-cushion common normal and the horizontal, for a ball on the bed. */
export const NOSE_SIN = (NOSE_H - BALL_R) / BALL_R;
export const NOSE_COS = Math.sqrt(1 - NOSE_SIN * NOSE_SIN);

/** Horizontal width of the cloth-covered cushion, nose to wooden rail. */
export const CUSHION_W = 0.048;
/** Width of the wooden rail outside the cushion. */
export const RAIL_W = 0.12;
/** Nose line to outer edge of the table. */
export const TABLE_OUT = CUSHION_W + RAIL_W;
/** Height of the top of the wooden rail above the bed (rendering only). */
export const RAIL_TOP_H = 0.0425;
/** Height above the bed of the lower edge of the padded leather at the back of a pocket. */
export const LEATHER_H = 0.04;
/** How far that leather overhangs the wall of the pocket underneath it. */
export const LEATHER_LIP = 0.012;
/** Bed height above the floor. */
export const BED_HEIGHT = 0.86;
/** Canonical room floor Y coordinate relative to the bed plane (`y = 0`). */
export const FLOOR_Y = -BED_HEIGHT;
/** Canonical billiard chalk cube edge length in metres (23 mm). */
export const CHALK_CUBE_SIZE = 0.023;

// Room (physics only needs the floor and the walls for balls that leave the table).
export const ROOM_HX = 5.2;
export const ROOM_HZ = 3.9;
export const ROOM_H = 3.1;

/** Wall sconce light world positions `[x, y, z]` shared between room lighting and analytic wall shaders. */
export const WALL_SCONCE_Y = 1.02;
export const WALL_SCONCE_Z_INSET = 0.22;
export const WALL_SCONCE_SPOTS: readonly (readonly [number, number, number])[] = [
  [-1.35, WALL_SCONCE_Y, -(ROOM_HZ - WALL_SCONCE_Z_INSET)],
  [1.35, WALL_SCONCE_Y, -(ROOM_HZ - WALL_SCONCE_Z_INSET)],
  [-2.7, WALL_SCONCE_Y, ROOM_HZ - WALL_SCONCE_Z_INSET],
  [2.7, WALL_SCONCE_Y, ROOM_HZ - WALL_SCONCE_Z_INSET],
];

// Markings.
export const BAULK_X = -HL + 0.737;
export const D_RADIUS = 0.292;

// Ball indices.
export const CUE = 0;
export const RED_FIRST = 1;
export const RED_LAST = 15;
export const YELLOW = 16;
export const GREEN = 17;
export const BROWN = 18;
export const BLUE = 19;
export const PINK = 20;
export const BLACK = 21;
export const NUM_BALLS = 22;
/** Maximum display-name length in Unicode code points shared across protocol and progression. */
export const NAME_MAX = 16;

export const BALL_VALUE: readonly number[] = [
  0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3, 4, 5, 6, 7,
];

export const BALL_NAME: readonly string[] = [
  'cue', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red', 'red',
  'yellow', 'green', 'brown', 'blue', 'pink', 'black',
];

export const isRed = (i: number): boolean => i >= RED_FIRST && i <= RED_LAST;
export const isColour = (i: number): boolean => i >= YELLOW && i <= BLACK;

/** Spots for the six colours, [x, z], indexed by ball index - YELLOW. */
export const SPOTS: readonly (readonly [number, number])[] = [
  [BAULK_X, D_RADIUS], // yellow: right-hand corner of the D seen from baulk
  [BAULK_X, -D_RADIUS], // green
  [BAULK_X, 0], // brown
  [0, 0], // blue
  [HL / 2, 0], // pink
  [HL - 0.324, 0], // black
];

/** sRGB colours used by the renderer and the HUD. */
export const BALL_COLOR: readonly number[] = [
  0xf4efe1,
  ...new Array<number>(15).fill(0xb30f17),
  0xf0c419, 0x0b6e3c, 0x62351b, 0x1443a8, 0xee8fa9, 0x0b0b0d,
];

// --- Physics parameters -------------------------------------------------------------------------

export const PHYS = {
  /** Fixed simulation step. */
  dt: 0.001,
  /** Ball-cloth sliding friction (Liber Win 8848 tournament worsted cloth). */
  muSlide: 0.2,
  /** Ball-cloth rolling resistance (fast, true-rolling heated 45mm slate cloth). */
  muRoll: 0.0098,
  /** Angular deceleration of spin about the vertical axis (rad/s^2). */
  spinDecel: 10.2,
  /** Ball-ball restitution. */
  eBall: 0.95,
  /** Ball-ball friction: mu = a + b * exp(-c * slipSpeed). */
  muBallA: 0.009951,
  muBallB: 0.108,
  muBallC: 1.088,
  /** Cushion: JOY L-shaped steel-block rail + Northern rubber (Mathavan et al. 2010). */
  eCushion: 0.98,
  muCushion: 0.14,
  /** Pocket jaw arcs and throat walls absorb impact cleanly so firm shots drop without spit-out. */
  eJaw: 0.38,
  muJaw: 0.06,
  /** Ball landing on the bed. */
  eBed: 0.5,
  muBed: 0.2,
  /** Vertical speed below which a ball stays on / settles onto a surface. */
  vSettle: 0.06,
  /** Slate edge of a pocket, padded cowhide back-liner, cup below the bed ("响袋不吐球"). */
  eRim: 0.2,
  muRim: 0.15,
  eLeather: 0.2,
  muLeather: 0.2,
  /** Airborne ball against the rubber or the top of the rails. */
  eNoseAir: 0.6,
  muNoseAir: 0.2,
  eRailTop: 0.4,
  muRailTop: 0.25,
  /** Floor and room walls. */
  eFloor: 0.45,
  muFloor: 0.35,
  rollFloor: 0.04,
  /** Cue: mass, effective sideways mass of its end, restitution and friction of the chalked tip. */
  cueMass: 0.5,
  cueEndMass: 0.005,
  eTip: 0.75,
  muTip: 0.7,
  maxCueSpeed: 6.0,
  /** Largest tip offset in ball radii; the last few percent are beyond the grip of the chalk (miscue). */
  maxOffset: 0.65,
  /** Depth of the ball centre below the bed at which it counts as potted. */
  potDepth: 0.075,
} as const;

/** Tolerance below which two balls are considered touching. */
export const TOUCH_EPS = 0.0001;
