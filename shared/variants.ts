import { BALL_COLOR, SPOTS } from './constants.ts';

export const GAME_VARIANTS = ['snooker', 'chinese8', 'chase9', 'chase6', 'chase4', 'cards'] as const;
export type GameVariant = (typeof GAME_VARIANTS)[number];

export function isGameVariant(v: unknown): v is GameVariant {
  return typeof v === 'string' && (GAME_VARIANTS as readonly string[]).includes(v);
}

export type RuleFamily = 'snooker' | 'eightBall' | 'chase';
export type InHandZone = 'd' | 'kitchen' | 'anywhere';
export type BallPattern = 'cue' | 'solid' | 'stripe';
export type ClothTheme = 'snookerGreen' | 'chineseGreen' | 'tourBlue';

export interface PocketSpec {
  readonly throat: number;
  readonly jawR: number;
  readonly holeR: number;
  readonly fall: number;
}

export interface TableSpec {
  readonly id: 'snooker12' | 'chinese8_9' | 'pool9';
  readonly length: number;
  readonly width: number;
  readonly hl: number;
  readonly hw: number;
  readonly ballR: number;
  readonly ballM: number;
  readonly ballI: number;
  readonly noseH: number;
  readonly noseSin: number;
  readonly noseCos: number;
  readonly cushionW: number;
  readonly railW: number;
  readonly tableOut: number;
  readonly railTopH: number;
  readonly leatherH: number;
  readonly leatherLip: number;
  readonly bedHeight: number;
  readonly corner: PocketSpec;
  readonly middle: PocketSpec;
  readonly marking: 'baulkD' | 'headstring';
  readonly lineX: number;
  readonly dRadius: number;
  readonly spots: readonly (readonly [number, number])[];
  readonly legCount: 4 | 6 | 8;
  readonly sights: boolean;
  readonly clothTheme: ClothTheme;
  readonly maxCueSpeed: number;
  readonly potDepth: number;
  readonly muRoll?: number;
}

export interface BallVisual {
  readonly number: number;
  readonly color: number;
  readonly pattern: BallPattern;
}

export interface ChaseConfig {
  readonly objectCount: 4 | 6 | 9;
  readonly moneyBall: number;
  readonly breakMinRails: number;
  readonly winPts: number;
  readonly smallGoldPts: number;
  readonly bigGoldPts: number;
  readonly foulPts: number;
}

export interface VariantSpec {
  readonly id: GameVariant;
  readonly family: RuleFamily;
  readonly nameZh: string;
  readonly shortNameEn: string;
  readonly table: TableSpec;
  readonly balls: readonly BallVisual[];
  readonly numBalls: number;
  readonly supportedPlayers: readonly number[];
  readonly defaultPlayers: number;
  readonly carryScores: boolean;
  readonly chase?: ChaseConfig;
}

interface TableInit {
  readonly id: TableSpec['id'];
  readonly length: number;
  readonly width: number;
  readonly ballR: number;
  readonly ballM: number;
  readonly noseH: number;
  readonly cushionW: number;
  readonly railW: number;
  readonly railTopH: number;
  readonly leatherH: number;
  readonly leatherLip: number;
  readonly bedHeight: number;
  readonly corner: PocketSpec;
  readonly middle: PocketSpec;
  readonly marking: TableSpec['marking'];
  readonly lineX: number;
  readonly dRadius: number;
  readonly spots: readonly (readonly [number, number])[];
  readonly legCount: TableSpec['legCount'];
  readonly sights: boolean;
  readonly clothTheme: ClothTheme;
  readonly maxCueSpeed: number;
  readonly potDepth: number;
  readonly muRoll?: number;
}

function makeTableSpec(init: TableInit): TableSpec {
  const hl = init.length / 2;
  const hw = init.width / 2;
  const ballI = 0.4 * init.ballM * init.ballR * init.ballR;
  const noseSin = (init.noseH - init.ballR) / init.ballR;
  const noseCos = Math.sqrt(1 - noseSin * noseSin);
  const tableOut = init.cushionW + init.railW;
  return { ...init, hl, hw, ballI, noseSin, noseCos, tableOut };
}

const POOL_SPOTS: readonly (readonly [number, number])[] = [
  [-1.27 / 2, 0],
  [0, 0],
  [1.27 / 2, 0],
];

export const TABLE_SPECS: Record<TableSpec['id'], TableSpec> = {
  snooker12: makeTableSpec({
    id: 'snooker12',
    length: 3.569,
    width: 1.778,
    ballR: 0.02625,
    ballM: 0.142,
    noseH: 0.7 * (2 * 0.02625),
    cushionW: 0.048,
    railW: 0.12,
    railTopH: 0.0425,
    leatherH: 0.04,
    leatherLip: 0.012,
    bedHeight: 0.86,
    corner: { throat: 0.094, jawR: 0.082, holeR: 0.064, fall: 0.011 },
    middle: { throat: 0.11, jawR: 0.042, holeR: 0.066, fall: 0.008 },
    marking: 'baulkD',
    lineX: -3.569 / 2 + 0.737,
    dRadius: 0.292,
    spots: SPOTS,
    legCount: 8,
    sights: false,
    clothTheme: 'snookerGreen',
    maxCueSpeed: 6.0,
    potDepth: 0.075,
  }),
  chinese8_9: makeTableSpec({
    id: 'chinese8_9',
    length: 2.54,
    width: 1.27,
    ballR: 0.028575,
    ballM: 0.17,
    noseH: 0.635 * (2 * 0.028575),
    cushionW: 0.05,
    railW: 0.125,
    railTopH: 0.044,
    leatherH: 0.042,
    leatherLip: 0.012,
    bedHeight: 0.86,
    corner: { throat: 0.104, jawR: 0.064, holeR: 0.068, fall: 0.010 },
    middle: { throat: 0.120, jawR: 0.040, holeR: 0.072, fall: 0.007 },
    marking: 'headstring',
    lineX: -1.27 / 2,
    dRadius: 0,
    spots: POOL_SPOTS,
    legCount: 6,
    sights: true,
    clothTheme: 'chineseGreen',
    maxCueSpeed: 7.2,
    potDepth: 0.075,
  }),
  pool9: makeTableSpec({
    id: 'pool9',
    length: 2.54,
    width: 1.27,
    ballR: 0.028575,
    ballM: 0.17,
    noseH: 0.635 * (2 * 0.028575),
    cushionW: 0.05,
    railW: 0.125,
    railTopH: 0.044,
    leatherH: 0.042,
    leatherLip: 0.012,
    bedHeight: 0.86,
    corner: { throat: 0.104, jawR: 0.064, holeR: 0.068, fall: 0.010 },
    middle: { throat: 0.120, jawR: 0.040, holeR: 0.072, fall: 0.007 },
    marking: 'headstring',
    lineX: -1.27 / 2,
    dRadius: 0,
    spots: POOL_SPOTS,
    legCount: 6,
    sights: true,
    clothTheme: 'chineseGreen',
    maxCueSpeed: 7.2,
    potDepth: 0.075,
  }),
};

const SNOOKER_BALLS: readonly BallVisual[] = BALL_COLOR.map((color, index) => ({
  number: 0,
  color,
  pattern: index === 0 ? 'cue' : 'solid',
}));

const POOL_COLORS: readonly number[] = [
  0xf2c21a,
  0x1652b8,
  0xcc1c24,
  0x6b2c91,
  0xe85d1a,
  0x12783c,
  0x7c1d26,
];

function makePoolBalls(objectCount: number): readonly BallVisual[] {
  const balls: BallVisual[] = [
    { number: 0, color: 0xf4efe1, pattern: 'cue' },
  ];
  for (let n = 1; n <= objectCount; n++) {
    if (n === 8) {
      balls.push({ number: n, color: 0x101114, pattern: 'solid' });
    } else if (n < 8) {
      balls.push({ number: n, color: POOL_COLORS[n - 1], pattern: 'solid' });
    } else {
      balls.push({ number: n, color: POOL_COLORS[n - 9], pattern: 'stripe' });
    }
  }
  return balls;
}

const CHINESE8_BALLS = makePoolBalls(15);
const CHASE9_BALLS = makePoolBalls(9);
const CHASE6_BALLS = makePoolBalls(6);
const CHASE4_BALLS = makePoolBalls(4);

export const MAX_BALLS = 22;

export const VARIANTS: Record<GameVariant, VariantSpec> = {
  snooker: {
    id: 'snooker',
    family: 'snooker',
    nameZh: '斯诺克',
    shortNameEn: 'SNOOKER',
    table: TABLE_SPECS.snooker12,
    balls: SNOOKER_BALLS,
    numBalls: 22,
    supportedPlayers: [2],
    defaultPlayers: 2,
    carryScores: false,
  },
  chinese8: {
    id: 'chinese8',
    family: 'eightBall',
    nameZh: '中式八球',
    shortNameEn: 'CHINESE 8-BALL',
    table: TABLE_SPECS.chinese8_9,
    balls: CHINESE8_BALLS,
    numBalls: 16,
    supportedPlayers: [2],
    defaultPlayers: 2,
    carryScores: false,
  },
  cards: {
    id: 'cards',
    family: 'eightBall',
    nameZh: '卡牌八球',
    shortNameEn: 'Cards',
    table: TABLE_SPECS.chinese8_9,
    balls: CHINESE8_BALLS,
    numBalls: 16,
    supportedPlayers: [2],
    defaultPlayers: 2,
    carryScores: false,
  },
  chase9: {
    id: 'chase9',
    family: 'chase',
    nameZh: '九球追分',
    shortNameEn: '9-BALL CHASE',
    table: TABLE_SPECS.pool9,
    balls: CHASE9_BALLS,
    numBalls: 10,
    supportedPlayers: [2, 3, 4],
    defaultPlayers: 2,
    carryScores: true,
    chase: {
      objectCount: 9,
      moneyBall: 9,
      breakMinRails: 4,
      winPts: 4,
      smallGoldPts: 7,
      bigGoldPts: 10,
      foulPts: 1,
    },
  },
  chase6: {
    id: 'chase6',
    family: 'chase',
    nameZh: '六球追分',
    shortNameEn: '6-BALL CHASE',
    table: TABLE_SPECS.pool9,
    balls: CHASE6_BALLS,
    numBalls: 7,
    supportedPlayers: [2, 3, 4],
    defaultPlayers: 2,
    carryScores: true,
    chase: {
      objectCount: 6,
      moneyBall: 6,
      breakMinRails: 3,
      winPts: 4,
      smallGoldPts: 7,
      bigGoldPts: 10,
      foulPts: 1,
    },
  },
  chase4: {
    id: 'chase4',
    family: 'chase',
    nameZh: '四球追分',
    shortNameEn: '4-BALL CHASE',
    table: TABLE_SPECS.pool9,
    balls: CHASE4_BALLS,
    numBalls: 5,
    supportedPlayers: [2, 3, 4],
    defaultPlayers: 2,
    carryScores: true,
    chase: {
      objectCount: 4,
      moneyBall: 4,
      breakMinRails: 2,
      winPts: 4,
      smallGoldPts: 7,
      bigGoldPts: 10,
      foulPts: 1,
    },
  },
};

export const MAX_PLAYERS: number = Math.max(
  ...GAME_VARIANTS.flatMap((id) => VARIANTS[id].supportedPlayers),
);

export function getVariant(id?: GameVariant): VariantSpec {
  return id ? VARIANTS[id] : VARIANTS.snooker;
}
