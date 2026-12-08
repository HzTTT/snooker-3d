import { CHALK_INITIAL, chalkToMuTip } from './chalk.ts';
import { PHYS } from './constants.ts';
import type { CueStyleId } from './progression/ids.ts';
import { VARIANTS } from './variants.ts';
import type { ClothTheme, GameVariant, TableSpec } from './variants.ts';

export const TABLE_TIERS = ['club', 'tour', 'pro'] as const;
export type TableTierId = (typeof TABLE_TIERS)[number];

export const SETUP_MODES = ['fixed', 'open'] as const;
export type SetupMode = (typeof SETUP_MODES)[number];

export const BREAK_CUE_IDS = ['house_break', 'ash_power', 'phenolic_pro', 'carbon_breaker'] as const;
export type BreakCueId = (typeof BREAK_CUE_IDS)[number];

export const CUE_TIP_IDS = ['medium_standard', 'soft_spin', 'hard_control', 'kamui_pro'] as const;
export type CueTipId = (typeof CUE_TIP_IDS)[number];

export const CHALK_BRAND_IDS = ['club_blue', 'master_green', 'taom_pro', 'diamond_blue'] as const;
export type ChalkBrandId = (typeof CHALK_BRAND_IDS)[number];

export const REST_STYLE_IDS = ['brass_cross', 'ebony_brass', 'gold_spider'] as const;
export type RestStyleId = (typeof REST_STYLE_IDS)[number];

export const CLOTH_STYLE_IDS = ['variant_default', 'snookerGreen', 'chineseGreen', 'tourBlue'] as const;
export type ClothStyleId = (typeof CLOTH_STYLE_IDS)[number];

export interface TableTierDef {
  readonly id: TableTierId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly throatScale: number;
  readonly jawRScale: number;
  readonly muRoll?: number;
  readonly accentHex: string;
}

export interface SetupModeDef {
  readonly id: SetupMode;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
}

export interface PlayingCuePhysics {
  readonly cueMass: number;
  readonly cueEndMass: number;
}

export interface BreakCueDef {
  readonly id: BreakCueId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly cueMass: number;
  readonly cueEndMass: number;
  readonly eTip: number;
  readonly muTip: number;
  readonly maxCueSpeedScale: number;
  readonly accentHex: string;
}

export interface CueTipDef {
  readonly id: CueTipId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly eTipDelta: number;
  readonly muTipDelta: number;
  readonly endMassFactor: number;
  readonly colorHex: string;
}

export interface ChalkBrandDef {
  readonly id: ChalkBrandId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly muTipDelta: number;
  readonly color: number;
  readonly colorHex: string;
}

export interface RestStyleDef {
  readonly id: RestStyleId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly headColor: number;
  readonly shaftColor: number;
  readonly accentHex: string;
}

export interface ClothStyleDef {
  readonly id: ClothStyleId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly clothTheme: ClothTheme | null;
  readonly previewHex: string;
}

export interface CuePhysicsProfile {
  readonly cueMass: number;
  readonly cueEndMass: number;
  readonly eTip: number;
  readonly muTip: number;
  readonly maxCueSpeedScale: number;
}

export interface CueBagSpec {
  readonly cueStyle: string;
  readonly breakCue: BreakCueId;
  readonly tipId: CueTipId;
  readonly chalkId: ChalkBrandId;
}

export interface CueMaintenanceState {
  /** Career chalk supply condition (0..100, 100 = freshly refilled). */
  readonly chalkCondition: number;
  /** Cue tip leather & dome health (0..100, 100 = freshly reshaped). */
  readonly tipHealth: number;
}

export interface MaintenancePhysicsFactors {
  /** Multiplicative factor on effective tip friction muTip (<= 1; 1 at 100/100). */
  readonly muTipScale: number;
  /** Multiplicative factor on tip restitution eTip (<= 1; 1 at tipHealth 100). */
  readonly eTipScale: number;
  /** Multiplicative factor on cueEndMass (>= 1 as worn tip adds squirt; 1 at tipHealth 100). */
  readonly cueEndMassScale: number;
}

export const TABLE_TIER_DEFS: Readonly<Record<TableTierId, TableTierDef>> = {
  club: {
    id: 'club',
    label: '球房标准',
    shortLabel: '球房',
    subtitle: '标准袋口与球房台呢，容错友善、节奏均衡',
    throatScale: 1,
    jawRScale: 1,
    accentHex: '#4ea874',
  },
  tour: {
    id: 'tour',
    label: '巡回赛台',
    shortLabel: '巡回',
    subtitle: '收紧袋口与疾速细呢，接近排名赛赛台规格',
    throatScale: 0.94,
    jawRScale: 0.94,
    muRoll: 0.0091,
    accentHex: '#d4a948',
  },
  pro: {
    id: 'pro',
    label: '克鲁斯堡职业',
    shortLabel: '职业',
    subtitle: '严苛窄袋与电热疾速台呢，毫厘必较',
    throatScale: 0.88,
    jawRScale: 0.9,
    muRoll: 0.0082,
    accentHex: '#d9584a',
  },
};

export const SETUP_MODE_DEFS: Readonly<Record<SetupMode, SetupModeDef>> = {
  fixed: {
    id: 'fixed',
    label: '统一器材',
    shortLabel: '统一',
    subtitle: '双方使用一致物理参数，纯凭技战术一决高下',
  },
  open: {
    id: 'open',
    label: '开放球包',
    shortLabel: '开放',
    subtitle: '启用球杆前肢、冲球杆、皮头与巧克真实物理差异',
  },
};

export const PLAYING_CUE_PHYSICS: Readonly<Record<CueStyleId, PlayingCuePhysics>> = {
  classic: { cueMass: 0.5, cueEndMass: 0.005 },
  maple: { cueMass: 0.5, cueEndMass: 0.0047 },
  rosewood: { cueMass: 0.52, cueEndMass: 0.0052 },
  carbon: { cueMass: 0.49, cueEndMass: 0.0034 },
  ivory: { cueMass: 0.51, cueEndMass: 0.0045 },
  imperial: { cueMass: 0.51, cueEndMass: 0.004 },
};

export const BREAK_CUE_DEFS: Readonly<Record<BreakCueId, BreakCueDef>> = {
  house_break: {
    id: 'house_break',
    label: '球房开球杆',
    shortLabel: '公杆冲',
    subtitle: '均衡公用冲杆，发力稳定且保留母球控制',
    cueMass: 0.53,
    cueEndMass: 0.0056,
    eTip: 0.77,
    muTip: 0.68,
    maxCueSpeedScale: 1.0,
    accentHex: '#b89460',
  },
  ash_power: {
    id: 'ash_power',
    label: '重型白蜡冲杆',
    shortLabel: '重白蜡',
    subtitle: '配重白蜡重杆，冲散球堆更扎实沉稳',
    cueMass: 0.58,
    cueEndMass: 0.006,
    eTip: 0.79,
    muTip: 0.66,
    maxCueSpeedScale: 1.03,
    accentHex: '#c9a25e',
  },
  phenolic_pro: {
    id: 'phenolic_pro',
    label: '电木硬头冲杆',
    shortLabel: '电木冲',
    subtitle: '高弹电木冲头爆发力出众，摩擦力略低需控偏心',
    cueMass: 0.56,
    cueEndMass: 0.0054,
    eTip: 0.85,
    muTip: 0.56,
    maxCueSpeedScale: 1.07,
    accentHex: '#7d2f28',
  },
  carbon_breaker: {
    id: 'carbon_breaker',
    label: '碳纤破阵冲杆',
    shortLabel: '碳纤冲',
    subtitle: '低偏碳纤冲杆兼具极速穿透与精准母球蹲位',
    cueMass: 0.55,
    cueEndMass: 0.0038,
    eTip: 0.83,
    muTip: 0.62,
    maxCueSpeedScale: 1.08,
    accentHex: '#2f3847',
  },
};

export const CUE_TIP_DEFS: Readonly<Record<CueTipId, CueTipDef>> = {
  medium_standard: {
    id: 'medium_standard',
    label: '标准中硬皮头',
    shortLabel: '中硬',
    subtitle: '弹性与咬球摩擦均衡，适应全场景出杆',
    eTipDelta: 0,
    muTipDelta: 0,
    endMassFactor: 1,
    colorHex: '#4a3728',
  },
  soft_spin: {
    id: 'soft_spin',
    label: '软皮高旋皮头',
    shortLabel: '软旋',
    subtitle: '咬球更稳、拉杆与塞球容错更高，出球弹性略降',
    eTipDelta: -0.03,
    muTipDelta: 0.05,
    endMassFactor: 1,
    colorHex: '#2e4666',
  },
  hard_control: {
    id: 'hard_control',
    label: '硬皮控力皮头',
    shortLabel: '硬控',
    subtitle: '传力干脆利落、推力更足，极限加塞更考验架杆',
    eTipDelta: 0.04,
    muTipDelta: -0.03,
    endMassFactor: 1,
    colorHex: '#7a3e2e',
  },
  kamui_pro: {
    id: 'kamui_pro',
    label: 'Kamui 层压皮头',
    shortLabel: 'Kamui',
    subtitle: '多层猪皮精压，兼顾高摩擦、弹性与低前端偏移',
    eTipDelta: 0.01,
    muTipDelta: 0.04,
    endMassFactor: 0.96,
    colorHex: '#252429',
  },
};

export const CHALK_BRAND_DEFS: Readonly<Record<ChalkBrandId, ChalkBrandDef>> = {
  club_blue: {
    id: 'club_blue',
    label: '公用蓝巧克',
    shortLabel: '公用蓝',
    subtitle: '球房常备经典蓝巧，提供标准抓球摩擦',
    muTipDelta: 0,
    color: 0x2f6fb8,
    colorHex: '#2f6fb8',
  },
  master_green: {
    id: 'master_green',
    label: '大师绿巧克',
    shortLabel: '大师绿',
    subtitle: '细粉绿巧与斯诺克台呢色泽相融，抓粉细腻',
    muTipDelta: 0.015,
    color: 0x2e7d52,
    colorHex: '#2e7d52',
  },
  diamond_blue: {
    id: 'diamond_blue',
    label: '钻石蓝巧克',
    shortLabel: '钻石蓝',
    subtitle: '高附着竞技蓝巧，有效拓宽强塞防滑杆区间',
    muTipDelta: 0.03,
    color: 0x1e88c8,
    colorHex: '#1e88c8',
  },
  taom_pro: {
    id: 'taom_pro',
    label: 'Taom 职业巧克',
    shortLabel: 'Taom',
    subtitle: '巡回赛级低粉尘防踢巧克，提供最高皮头抓力加成',
    muTipDelta: 0.05,
    color: 0x46a87a,
    colorHex: '#46a87a',
  },
};

export const REST_STYLE_DEFS: Readonly<Record<RestStyleId, RestStyleDef>> = {
  brass_cross: {
    id: 'brass_cross',
    label: '经典黄铜十字架',
    shortLabel: '黄铜架',
    subtitle: '经典实心黄铜十字叉头配白蜡长柄',
    headColor: 0xc8a44e,
    shaftColor: 0xcba66b,
    accentHex: '#c8a44e',
  },
  ebony_brass: {
    id: 'ebony_brass',
    label: '黑檀精工架杆',
    shortLabel: '黑檀架',
    subtitle: '黑檀乌木柄身配拉丝黄铜叉头，沉稳贴台',
    headColor: 0xd6b45a,
    shaftColor: 0x221b18,
    accentHex: '#3b2f2a',
  },
  gold_spider: {
    id: 'gold_spider',
    label: '鎏金高脚蜘蛛架',
    shortLabel: '金蜘蛛',
    subtitle: '赛事高拱鎏金蜘蛛架头，越球出杆更从容',
    headColor: 0xefc352,
    shaftColor: 0x46204e,
    accentHex: '#efc352',
  },
};

export const CLOTH_STYLE_DEFS: Readonly<Record<ClothStyleId, ClothStyleDef>> = {
  variant_default: {
    id: 'variant_default',
    label: '跟随玩法默认',
    shortLabel: '默认',
    subtitle: '按当前玩法自动匹配原厂经典台呢色系',
    clothTheme: null,
    previewHex: '#1d6a42',
  },
  snookerGreen: {
    id: 'snookerGreen',
    label: '克鲁斯堡翠绿',
    shortLabel: '斯诺克绿',
    subtitle: '传统世锦赛经典深翠绿细羊毛台呢',
    clothTheme: 'snookerGreen',
    previewHex: '#18663a',
  },
  chineseGreen: {
    id: 'chineseGreen',
    label: '中式经典碧绿',
    shortLabel: '中式绿',
    subtitle: '中式八球高对比青绿竞技台呢',
    clothTheme: 'chineseGreen',
    previewHex: '#1c7c4e',
  },
  tourBlue: {
    id: 'tourBlue',
    label: '巡回赛电光蓝',
    shortLabel: '赛事蓝',
    subtitle: '国际电视转播赛事经典电光蓝台呢',
    clothTheme: 'tourBlue',
    previewHex: '#1c5c94',
  },
};

export const FIXED_CUE_PHYSICS: Readonly<CuePhysicsProfile> = {
  cueMass: PHYS.cueMass,
  cueEndMass: PHYS.cueEndMass,
  eTip: PHYS.eTip,
  muTip: PHYS.muTip,
  maxCueSpeedScale: 1,
};

export const DEFAULT_CUE_BAG: Readonly<CueBagSpec> = {
  cueStyle: 'classic',
  breakCue: 'house_break',
  tipId: 'medium_standard',
  chalkId: 'club_blue',
};

export const FULL_CUE_MAINTENANCE: Readonly<CueMaintenanceState> = {
  chalkCondition: 100,
  tipHealth: 100,
};

export const IDENTITY_MAINTENANCE_FACTORS: Readonly<MaintenancePhysicsFactors> = {
  muTipScale: 1,
  eTipScale: 1,
  cueEndMassScale: 1,
};

const MAINTENANCE_MIN_MU_TIP = 0.24;
const MAINTENANCE_MAX_MU_TIP = 0.85;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function isTableTierId(v: unknown): v is TableTierId {
  return typeof v === 'string' && (TABLE_TIERS as readonly string[]).includes(v);
}

export function isSetupMode(v: unknown): v is SetupMode {
  return typeof v === 'string' && (SETUP_MODES as readonly string[]).includes(v);
}

export function isBreakCueId(v: unknown): v is BreakCueId {
  return typeof v === 'string' && (BREAK_CUE_IDS as readonly string[]).includes(v);
}

export function isCueTipId(v: unknown): v is CueTipId {
  return typeof v === 'string' && (CUE_TIP_IDS as readonly string[]).includes(v);
}

export function isChalkBrandId(v: unknown): v is ChalkBrandId {
  return typeof v === 'string' && (CHALK_BRAND_IDS as readonly string[]).includes(v);
}

export function isRestStyleId(v: unknown): v is RestStyleId {
  return typeof v === 'string' && (REST_STYLE_IDS as readonly string[]).includes(v);
}

export function isClothStyleId(v: unknown): v is ClothStyleId {
  return typeof v === 'string' && (CLOTH_STYLE_IDS as readonly string[]).includes(v);
}

export function getTableTier(id?: TableTierId): TableTierDef {
  return id && id in TABLE_TIER_DEFS ? TABLE_TIER_DEFS[id] : TABLE_TIER_DEFS.club;
}

export function getSetupMode(id?: SetupMode): SetupModeDef {
  return id && id in SETUP_MODE_DEFS ? SETUP_MODE_DEFS[id] : SETUP_MODE_DEFS.fixed;
}

export function getBreakCue(id?: BreakCueId): BreakCueDef {
  return id && id in BREAK_CUE_DEFS ? BREAK_CUE_DEFS[id] : BREAK_CUE_DEFS.house_break;
}

export function getCueTip(id?: CueTipId): CueTipDef {
  return id && id in CUE_TIP_DEFS ? CUE_TIP_DEFS[id] : CUE_TIP_DEFS.medium_standard;
}

export function getChalkBrand(id?: ChalkBrandId): ChalkBrandDef {
  return id && id in CHALK_BRAND_DEFS ? CHALK_BRAND_DEFS[id] : CHALK_BRAND_DEFS.club_blue;
}

export function getRestStyle(id?: RestStyleId): RestStyleDef {
  return id && id in REST_STYLE_DEFS ? REST_STYLE_DEFS[id] : REST_STYLE_DEFS.brass_cross;
}

export function getClothStyle(id?: ClothStyleId): ClothStyleDef {
  return id && id in CLOTH_STYLE_DEFS ? CLOTH_STYLE_DEFS[id] : CLOTH_STYLE_DEFS.variant_default;
}

export function getPlayingCuePhysics(cueStyle: string): PlayingCuePhysics {
  return Object.prototype.hasOwnProperty.call(PLAYING_CUE_PHYSICS, cueStyle)
    ? PLAYING_CUE_PHYSICS[cueStyle as CueStyleId]
    : PLAYING_CUE_PHYSICS.classic;
}

export function normalizeMaintenanceState(
  maintenance?: Partial<CueMaintenanceState> | null,
): CueMaintenanceState {
  if (!maintenance) return FULL_CUE_MAINTENANCE;
  const rawChalk = maintenance.chalkCondition;
  const rawTip = maintenance.tipHealth;
  const chalkCondition =
    typeof rawChalk === 'number' && Number.isFinite(rawChalk) ? clamp(rawChalk, 0, 100) : 100;
  const tipHealth =
    typeof rawTip === 'number' && Number.isFinite(rawTip) ? clamp(rawTip, 0, 100) : 100;
  if (chalkCondition === 100 && tipHealth === 100) return FULL_CUE_MAINTENANCE;
  return { chalkCondition, tipHealth };
}

/**
 * Pure, IEEE-754-deterministic maintenance factors from career chalkCondition & tipHealth (0..100).
 * Uses only + - * / and Math.sqrt so simulation remains bit-reproducible and composes cleanly
 * with per-frame dynamic chalk wear (e.g. shared/chalk.ts).
 */
export function computeMaintenanceFactors(
  maintenance?: Partial<CueMaintenanceState> | null,
): MaintenancePhysicsFactors {
  const { chalkCondition, tipHealth } = normalizeMaintenanceState(maintenance);
  if (chalkCondition === 100 && tipHealth === 100) return IDENTITY_MAINTENANCE_FACTORS;

  const chalkNorm = chalkCondition / 100;
  const tipNorm = tipHealth / 100;

  // Low chalk supply sharply reduces tip-ball grip; glazed/mushroomed leather holds chalk worse too.
  const chalkMuFactor = 0.72 + 0.28 * Math.sqrt(chalkNorm);
  const tipMuFactor = 0.8 + 0.2 * Math.sqrt(tipNorm);
  const muTipScale = chalkMuFactor * tipMuFactor;

  // Worn tip loses elastic transfer and widens effective squirt end-mass on off-center English.
  const eTipScale = 0.9 + 0.1 * tipNorm;
  const cueEndMassScale = 1 + 0.22 * (1 - tipNorm);

  return { muTipScale, eTipScale, cueEndMassScale };
}

/**
 * Composes equipment base tip friction with career maintenance state and an optional
 * per-frame chalk ratio (e.g. chalkToMuTip(chalk) / PHYS.muTip from dynamic chalk wear).
 */
export function composeEffectiveMuTip(
  baseMuTip: number,
  maintenance?: Partial<CueMaintenanceState> | null,
  inFrameChalkRatio = 1,
): number {
  const factors = computeMaintenanceFactors(maintenance);
  const ratio =
    typeof inFrameChalkRatio === 'number' && Number.isFinite(inFrameChalkRatio)
      ? clamp(inFrameChalkRatio, 0.25, 1.25)
      : 1;
  if (factors.muTipScale === 1 && ratio === 1) return baseMuTip;
  return clamp(baseMuTip * factors.muTipScale * ratio, MAINTENANCE_MIN_MU_TIP, MAINTENANCE_MAX_MU_TIP);
}

/**
 * Applies career cue maintenance (chalkCondition / tipHealth) and an optional per-frame
 * chalk ratio onto a resolved CuePhysicsProfile. Returns `base` unchanged at 100/100 & ratio=1.
 */
export function applyMaintenanceToPhysics(
  base: CuePhysicsProfile,
  maintenance?: Partial<CueMaintenanceState> | null,
  inFrameChalkRatio = 1,
): CuePhysicsProfile {
  const factors = computeMaintenanceFactors(maintenance);
  const ratio =
    typeof inFrameChalkRatio === 'number' && Number.isFinite(inFrameChalkRatio)
      ? clamp(inFrameChalkRatio, 0.25, 1.25)
      : 1;
  if (
    factors.muTipScale === 1 &&
    factors.eTipScale === 1 &&
    factors.cueEndMassScale === 1 &&
    ratio === 1
  ) {
    return base;
  }

  return {
    cueMass: base.cueMass,
    cueEndMass: clamp(base.cueEndMass * factors.cueEndMassScale, 0.0025, 0.011),
    eTip: clamp(base.eTip * factors.eTipScale, 0.55, 0.88),
    muTip: clamp(base.muTip * factors.muTipScale * ratio, MAINTENANCE_MIN_MU_TIP, MAINTENANCE_MAX_MU_TIP),
    maxCueSpeedScale: base.maxCueSpeedScale,
  };
}

/**
 * Composes per-frame dynamic chalk coverage (0..1 from shared/chalk.ts) onto a resolved
 * CuePhysicsProfile (which may already include equipment sidegrades and career maintenance).
 * Exact 0-ULP match with chalkToMuTip(chalk) when base.muTip === PHYS.muTip.
 */
export function applyInFrameChalkToPhysics(
  base: Partial<CuePhysicsProfile> | undefined,
  inFrameChalk?: number,
): CuePhysicsProfile {
  const profile: CuePhysicsProfile = {
    cueMass: base?.cueMass ?? PHYS.cueMass,
    cueEndMass: base?.cueEndMass ?? PHYS.cueEndMass,
    eTip: base?.eTip ?? PHYS.eTip,
    muTip: base?.muTip ?? PHYS.muTip,
    maxCueSpeedScale: base?.maxCueSpeedScale ?? 1,
  };
  const chalk = inFrameChalk === undefined ? CHALK_INITIAL : inFrameChalk;
  const chalkMu = chalkToMuTip(chalk);
  if (chalkMu === PHYS.muTip) return profile;
  const effectiveMu =
    profile.muTip === PHYS.muTip
      ? chalkMu
      : clamp(profile.muTip * (chalkMu / PHYS.muTip), MAINTENANCE_MIN_MU_TIP, MAINTENANCE_MAX_MU_TIP);
  return {
    ...profile,
    muTip: effectiveMu,
  };
}

export function resolveShotPhysics(
  setupMode: SetupMode,
  bag: CueBagSpec,
  isBreakShot: boolean,
  maintenance?: Partial<CueMaintenanceState> | null,
): CuePhysicsProfile {
  if (setupMode === 'fixed') {
    return applyMaintenanceToPhysics(FIXED_CUE_PHYSICS, maintenance);
  }

  let cueMass: number;
  let cueEndMass: number;
  let eTip: number;
  let muTip: number;
  let maxCueSpeedScale: number;

  if (isBreakShot) {
    const brk = getBreakCue(bag.breakCue);
    cueMass = brk.cueMass;
    cueEndMass = brk.cueEndMass;
    eTip = brk.eTip;
    muTip = brk.muTip;
    maxCueSpeedScale = brk.maxCueSpeedScale;
  } else {
    const play = getPlayingCuePhysics(bag.cueStyle);
    cueMass = play.cueMass;
    cueEndMass = play.cueEndMass;
    eTip = PHYS.eTip;
    muTip = PHYS.muTip;
    maxCueSpeedScale = 1;
  }

  const tip = getCueTip(bag.tipId);
  const chalk = getChalkBrand(bag.chalkId);

  cueEndMass = cueEndMass * tip.endMassFactor;
  eTip = eTip + tip.eTipDelta;
  muTip = muTip + tip.muTipDelta + chalk.muTipDelta;

  const baseProfile: CuePhysicsProfile = {
    cueMass: clamp(cueMass, 0.42, 0.65),
    cueEndMass: clamp(cueEndMass, 0.0025, 0.008),
    eTip: clamp(eTip, 0.65, 0.88),
    muTip: clamp(muTip, 0.45, 0.82),
    maxCueSpeedScale: clamp(maxCueSpeedScale, 0.95, 1.12),
  };

  return applyMaintenanceToPhysics(baseProfile, maintenance);
}

const tableSpecCache = new Map<string, TableSpec>();

export function resolveTableSpec(variant: GameVariant, tier: TableTierId = 'club'): TableSpec {
  const base = VARIANTS[variant].table;
  if (tier === 'club') return base;

  const key = `${variant}:${tier}`;
  const cached = tableSpecCache.get(key);
  if (cached) return cached;

  const def = getTableTier(tier);
  const resolved: TableSpec = {
    ...base,
    corner: {
      ...base.corner,
      throat: base.corner.throat * def.throatScale,
      jawR: base.corner.jawR * def.jawRScale,
    },
    middle: {
      ...base.middle,
      throat: base.middle.throat * def.throatScale,
      jawR: base.middle.jawR * def.jawRScale,
    },
    muRoll: def.muRoll,
  };
  tableSpecCache.set(key, resolved);
  return resolved;
}

export function computeTableTdf(spec: TableSpec): number {
  const ballD = 2 * spec.ballR;
  const cornerThroatRatio = spec.corner.throat / ballD;
  const middleThroatRatio = spec.middle.throat / ballD;
  const avgThroatRatio = (4 * cornerThroatRatio + 2 * middleThroatRatio) / 6;

  const cornerJawRatio = spec.corner.jawR / ballD;
  const middleJawRatio = spec.middle.jawR / ballD;
  const avgJawRatio = (4 * cornerJawRatio + 2 * middleJawRatio) / 6;

  const avgFallRatio = (4 * (spec.corner.fall / ballD) + 2 * (spec.middle.fall / ballD)) / 6;
  const muRoll = spec.muRoll ?? PHYS.muRoll;

  const throatTerm = 0.68 * (1.92 / avgThroatRatio - 1);
  const lengthTerm = 0.22 * ((spec.length - 2.54) / 2.54);
  const jawTerm = 0.08 * (1 - avgJawRatio / 1.3);
  const fallTerm = 0.25 * (avgFallRatio - 0.15);
  const clothTerm = 0.24 * ((PHYS.muRoll - muRoll) / PHYS.muRoll);

  return clamp(0.95 + throatTerm + lengthTerm + jawTerm + fallTerm + clothTerm, 0.75, 1.5);
}
