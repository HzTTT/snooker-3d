import type { SetupMode } from './equipment.ts';

export const MAX_SMOKE_OPTICAL_DEPTH = 1.4;

export const STANDARD_CIGARETTE_PUFFS = 7;
export const STANDARD_CIGARETTE_OPTICAL_DEPTH = 1.12;
export const STANDARD_CIGARETTE_DURATION_SEC = 10.0;
export const STANDARD_CIGARETTE_PARTICLE_SCALE = 1.16;
export const STANDARD_CIGARETTE_RISE = 0.022;
export const STANDARD_CIGARETTE_DRIFT = 0.045;
export const STANDARD_CIGARETTE_SWIRL = 0.55;

export const CIGARETTE_BRAND_IDS = [
  'hongtashan',
  'liqun',
  'yuxi',
  'marlboro',
  'furongwang',
  'zhonghua',
  'huanghelou',
  'cohiba',
] as const;

export type CigaretteBrandId = (typeof CIGARETTE_BRAND_IDS)[number];

export type CigaretteRarity = 'classic' | 'rare' | 'epic' | 'legendary';

export interface CigaretteSmokeProfile {
  readonly primaryColor: number;
  readonly secondaryColor: number;
  readonly primaryHex: string;
  readonly durationSec: number;
  readonly opticalDepth: number;
  readonly swirl: number;
  readonly drift: number;
  readonly rise: number;
  readonly particleScale: number;
  readonly styleLabelZh: string;
}

export interface CigaretteBrandDef {
  readonly id: CigaretteBrandId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly rarity: CigaretteRarity;
  readonly puffsPerFrame: number;
  readonly paperColor: number;
  readonly filterColor: number;
  readonly bandColor: number;
  readonly radiusScale: number;
  readonly accentHex: string;
  readonly smoke: CigaretteSmokeProfile;
}

export const DEFAULT_CIGARETTE_ID: CigaretteBrandId = 'hongtashan';

export const CIGARETTE_BRANDS: readonly CigaretteBrandDef[] = [
  {
    id: 'hongtashan',
    label: '红塔山·经典1956',
    shortLabel: '红塔山',
    subtitle: '球房老牌经典，白雾厚实久滞不散，每局稳抽 7 口',
    rarity: 'classic',
    puffsPerFrame: 7,
    paperColor: 0xf5f2ea,
    filterColor: 0xd48c46,
    bandColor: 0xc9a24b,
    radiusScale: 1.0,
    accentHex: '#d48c46',
    smoke: {
      primaryColor: 0xd8dde4,
      secondaryColor: 0xc3cad4,
      primaryHex: '#d8dde4',
      durationSec: 9.5,
      opticalDepth: 1.08,
      swirl: 0.42,
      drift: 0.045,
      rise: 0.02,
      particleScale: 1.12,
      styleLabelZh: '醇厚白雾',
    },
  },
  {
    id: 'liqun',
    label: '利群·新版',
    shortLabel: '利群',
    subtitle: '劲道利落，银白浓烟快速成型盘旋球前，每局可抽 7 口',
    rarity: 'classic',
    puffsPerFrame: 7,
    paperColor: 0xf7f5ef,
    filterColor: 0xb5322e,
    bandColor: 0xd8b154,
    radiusScale: 1.0,
    accentHex: '#c64642',
    smoke: {
      primaryColor: 0xe2e8f0,
      secondaryColor: 0xcad4e0,
      primaryHex: '#e2e8f0',
      durationSec: 9.0,
      opticalDepth: 1.05,
      swirl: 0.52,
      drift: 0.052,
      rise: 0.026,
      particleScale: 1.1,
      styleLabelZh: '银白浓雾',
    },
  },
  {
    id: 'yuxi',
    label: '玉溪·软包',
    shortLabel: '玉溪',
    subtitle: '烟丝紧实耐抽，柔白浓带绕球盘旋十秒不散，每局可抽 8 口',
    rarity: 'rare',
    puffsPerFrame: 8,
    paperColor: 0xf4eee2,
    filterColor: 0xc8833e,
    bandColor: 0xd9b25a,
    radiusScale: 1.02,
    accentHex: '#d9b25a',
    smoke: {
      primaryColor: 0xe4dfd5,
      secondaryColor: 0xd0c9bc,
      primaryHex: '#e4dfd5',
      durationSec: 10.5,
      opticalDepth: 1.15,
      swirl: 0.58,
      drift: 0.042,
      rise: 0.02,
      particleScale: 1.16,
      styleLabelZh: '暖白缠雾',
    },
  },
  {
    id: 'marlboro',
    label: '万宝路·硬红',
    shortLabel: '万宝路',
    subtitle: '平流浓雾贴台宽幅铺开，轻松罩住一片球阵，耐抽 8 口',
    rarity: 'rare',
    puffsPerFrame: 8,
    paperColor: 0xf6f4ee,
    filterColor: 0xcf7c36,
    bandColor: 0xb82924,
    radiusScale: 1.04,
    accentHex: '#cc3d38',
    smoke: {
      primaryColor: 0xd3d7dc,
      secondaryColor: 0xb8bec6,
      primaryHex: '#d3d7dc',
      durationSec: 10.5,
      opticalDepth: 1.18,
      swirl: 0.44,
      drift: 0.062,
      rise: 0.017,
      particleScale: 1.22,
      styleLabelZh: '宽幅浓云',
    },
  },
  {
    id: 'furongwang',
    label: '芙蓉王·硬黄',
    shortLabel: '芙蓉王',
    subtitle: '老哥标配，金褐卷烟浓烟滚滚、涡旋滞留极久，可抽 9 口',
    rarity: 'epic',
    puffsPerFrame: 9,
    paperColor: 0xf6f0df,
    filterColor: 0xc49a3a,
    bandColor: 0x8a641b,
    radiusScale: 1.06,
    accentHex: '#cfa13c',
    smoke: {
      primaryColor: 0xcfdce6,
      secondaryColor: 0xdfd8c5,
      primaryHex: '#cfdce6',
      durationSec: 11.5,
      opticalDepth: 1.24,
      swirl: 0.72,
      drift: 0.045,
      rise: 0.018,
      particleScale: 1.24,
      styleLabelZh: '蓝金浓涡',
    },
  },
  {
    id: 'zhonghua',
    label: '中华·软中华',
    shortLabel: '软中华',
    subtitle: '朱红金箍典藏，青白绵密浓雾盘踞瞄准线，每局可抽 9 口',
    rarity: 'epic',
    puffsPerFrame: 9,
    paperColor: 0xf7f1e3,
    filterColor: 0x9e201d,
    bandColor: 0xe0ba5a,
    radiusScale: 1.05,
    accentHex: '#d64541',
    smoke: {
      primaryColor: 0xd4dfe8,
      secondaryColor: 0xe3d6c4,
      primaryHex: '#d4dfe8',
      durationSec: 11.5,
      opticalDepth: 1.26,
      swirl: 0.64,
      drift: 0.044,
      rise: 0.019,
      particleScale: 1.22,
      styleLabelZh: '青白绵雾',
    },
  },
  {
    id: 'huanghelou',
    label: '黄鹤楼·1916',
    shortLabel: '黄鹤楼',
    subtitle: '皇金短嘴精制，天青金调浓雾贴台缓旋十余秒，耐抽 10 口',
    rarity: 'legendary',
    puffsPerFrame: 10,
    paperColor: 0xf8f3e6,
    filterColor: 0xd8bf78,
    bandColor: 0x9c7b38,
    radiusScale: 1.04,
    accentHex: '#dfca88',
    smoke: {
      primaryColor: 0xd4e2df,
      secondaryColor: 0xe5dec9,
      primaryHex: '#d4e2df',
      durationSec: 12.5,
      opticalDepth: 1.32,
      swirl: 0.82,
      drift: 0.038,
      rise: 0.016,
      particleScale: 1.26,
      styleLabelZh: '青金久雾',
    },
  },
  {
    id: 'cohiba',
    label: '高希霸·迷你雪茄',
    shortLabel: '高希霸',
    subtitle: '黑金茄衣手卷，厚重琥珀浓烟盘踞最久、压迫感拉满，耐抽 10 口',
    rarity: 'legendary',
    puffsPerFrame: 10,
    paperColor: 0x6b4426,
    filterColor: 0x1b1815,
    bandColor: 0xd8b148,
    radiusScale: 1.32,
    accentHex: '#e2bd56',
    smoke: {
      primaryColor: 0xd9d0c1,
      secondaryColor: 0xbeb4a4,
      primaryHex: '#d9d0c1',
      durationSec: 13.5,
      opticalDepth: MAX_SMOKE_OPTICAL_DEPTH,
      swirl: 0.68,
      drift: 0.046,
      rise: 0.015,
      particleScale: 1.32,
      styleLabelZh: '琥珀重雾',
    },
  },
];

const CIGARETTE_BY_ID = new Map<string, CigaretteBrandDef>(CIGARETTE_BRANDS.map((def) => [def.id, def]));

export function isCigaretteBrandId(v: unknown): v is CigaretteBrandId {
  return typeof v === 'string' && CIGARETTE_BY_ID.has(v);
}

export function getCigaretteBrand(id: string | undefined | null): CigaretteBrandDef {
  if (id && CIGARETTE_BY_ID.has(id)) {
    return CIGARETTE_BY_ID.get(id)!;
  }
  return CIGARETTE_BRANDS[0];
}

export interface EffectiveCigaretteSpec {
  readonly puffsPerFrame: number;
  readonly opticalDepth: number;
  readonly durationSec: number;
  readonly particleScale: number;
  readonly rise: number;
  readonly drift: number;
  readonly swirl: number;
}

/**
 * Resolves gameplay parameters for a cigarette brand under the match SetupMode.
 * In 'fixed' (统一器材) matches, all brands share uniform competitive specs while
 * keeping their visual identity and smoke palette intact.
 */
export function resolveEffectiveCigaretteSpec(
  brandId: string | undefined | null,
  setupMode: SetupMode = 'open',
): EffectiveCigaretteSpec {
  const brand = getCigaretteBrand(brandId);
  if (setupMode === 'fixed') {
    return {
      puffsPerFrame: STANDARD_CIGARETTE_PUFFS,
      opticalDepth: STANDARD_CIGARETTE_OPTICAL_DEPTH,
      durationSec: STANDARD_CIGARETTE_DURATION_SEC,
      particleScale: STANDARD_CIGARETTE_PARTICLE_SCALE,
      rise: STANDARD_CIGARETTE_RISE,
      drift: STANDARD_CIGARETTE_DRIFT,
      swirl: STANDARD_CIGARETTE_SWIRL,
    };
  }
  return {
    puffsPerFrame: brand.puffsPerFrame,
    opticalDepth: brand.smoke.opticalDepth,
    durationSec: brand.smoke.durationSec,
    particleScale: brand.smoke.particleScale,
    rise: brand.smoke.rise,
    drift: brand.smoke.drift,
    swirl: brand.smoke.swirl,
  };
}
