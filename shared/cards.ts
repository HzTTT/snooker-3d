export type CardCategory = 'interfere' | 'assist' | 'field' | 'counter';
export type CardRarity = 'common' | 'rare' | 'epic';
type CardTiming = 'opponent_pre_shot' | 'self_pre_shot' | 'any_pre_shot';
type CounterAction = 'nullify' | 'reflect' | 'clear_field' | 'swap_hand' | 'redraw';

export interface ShotModifiers {
  pocketScale?: number;
  frictionScale?: number;
  restitutionScale?: number;
  windX?: number;
  windZ?: number;
  spinScale?: number;
  forcedSpinX?: number;
  minSpeed?: number;
  maxSpeed?: number;
  aimSightScale?: number;
  foulShield?: boolean;
  ghostFirstHit?: boolean;
  mustBankFirst?: boolean;
  scoreDouble?: boolean;
  counterAction?: CounterAction;
}

export interface CardDef {
  id: string;
  nameZh: string;
  descZh: string;
  category: CardCategory;
  rarity: CardRarity;
  timing: CardTiming;
  durationShots?: number;
  modifiers: ShotModifiers;
}

interface PlayedCardEntry {
  seat: number;
  cardId: string;
  overrideModifiers?: ShotModifiers;
}

interface ActiveFieldCard {
  cardId: string;
  remainingShots: number;
  owner: number;
}

export interface CardState {
  deck: string[];
  discard: string[];
  hands: string[][];
  playedThisShot: PlayedCardEntry[];
  activeField: ActiveFieldCard | null;
  pendingModifiers: ShotModifiers;
  rngState: number;
}

export const MAX_HAND_SIZE = 3;
export const INITIAL_HAND_SIZE = 2;

interface CardTemplate {
  prefix: string;
  category: CardCategory;
  timing: CardTiming;
  rarity: CardRarity;
  nameZh: string;
  descZh: string;
  durationShots?: number;
  modifiers: ShotModifiers;
}

const INTERFERE_TEMPLATES: readonly CardTemplate[] = [
  // 8 pocket shrink (4 common, 3 rare, 1 epic)
  {
    prefix: 'int_pocket_1',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '微缩袋口',
    descZh: '对手本杆袋口缩小至88%',
    modifiers: { pocketScale: 0.88 },
  },
  {
    prefix: 'int_pocket_2',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '窄口陷阱',
    descZh: '对手本杆袋口缩小至85%',
    modifiers: { pocketScale: 0.85 },
  },
  {
    prefix: 'int_pocket_3',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '紧缩袋角',
    descZh: '对手本杆袋口缩小至82%',
    modifiers: { pocketScale: 0.82 },
  },
  {
    prefix: 'int_pocket_4',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '针孔袋口',
    descZh: '对手本杆袋口缩小至80%',
    modifiers: { pocketScale: 0.8 },
  },
  {
    prefix: 'int_pocket_5',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '铁门封袋',
    descZh: '对手本杆袋口缩小至76%',
    modifiers: { pocketScale: 0.76 },
  },
  {
    prefix: 'int_pocket_6',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '魔鬼袋口',
    descZh: '对手本杆袋口缩小至72%',
    modifiers: { pocketScale: 0.72 },
  },
  {
    prefix: 'int_pocket_7',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '一线生机',
    descZh: '对手本杆袋口缩小至68%',
    modifiers: { pocketScale: 0.68 },
  },
  {
    prefix: 'int_pocket_8',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'epic',
    nameZh: '绝对封锁',
    descZh: '对手本杆袋口缩小至62%',
    modifiers: { pocketScale: 0.62 },
  },

  // 8 friction / restitution (4 common, 3 rare, 1 epic)
  {
    prefix: 'int_cloth_1',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '泥泞台呢',
    descZh: '对手本杆台面摩擦提高25%',
    modifiers: { frictionScale: 1.25 },
  },
  {
    prefix: 'int_cloth_2',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '粘滞绒布',
    descZh: '对手本杆台面摩擦提高35%',
    modifiers: { frictionScale: 1.35 },
  },
  {
    prefix: 'int_cloth_3',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '弹力库边',
    descZh: '对手本杆库边反弹增强15%',
    modifiers: { restitutionScale: 1.15 },
  },
  {
    prefix: 'int_cloth_4',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '软绵库边',
    descZh: '对手本杆库边反弹减弱15%',
    modifiers: { restitutionScale: 0.85 },
  },
  {
    prefix: 'int_cloth_5',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '沼泽球台',
    descZh: '对手本杆台面摩擦提高50%',
    modifiers: { frictionScale: 1.5 },
  },
  {
    prefix: 'int_cloth_6',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '冰面失控',
    descZh: '对手本杆台面摩擦降至70%',
    modifiers: { frictionScale: 0.7 },
  },
  {
    prefix: 'int_cloth_7',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '弹簧护栏',
    descZh: '对手本杆库边反弹增强30%',
    modifiers: { restitutionScale: 1.3 },
  },
  {
    prefix: 'int_cloth_8',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'epic',
    nameZh: '混沌物理',
    descZh: '对手本杆摩擦大幅增加且反弹剧烈',
    modifiers: { frictionScale: 1.65, restitutionScale: 1.35 },
  },

  // 8 wind / forced spin (4 common, 3 rare, 1 epic)
  {
    prefix: 'int_wind_1',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '左侧横风',
    descZh: '对手本杆受到向左风力干扰',
    modifiers: { windZ: -0.18 },
  },
  {
    prefix: 'int_wind_2',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '右侧横风',
    descZh: '对手本杆受到向右风力干扰',
    modifiers: { windZ: 0.18 },
  },
  {
    prefix: 'int_wind_3',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '逆风阻力',
    descZh: '对手本杆受到逆向风力干扰',
    modifiers: { windX: -0.18 },
  },
  {
    prefix: 'int_wind_4',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '顺风推背',
    descZh: '对手本杆受到顺向风力干扰',
    modifiers: { windX: 0.18 },
  },
  {
    prefix: 'int_wind_5',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '强风偏航',
    descZh: '对手本杆受到强力侧风干扰',
    modifiers: { windZ: 0.32 },
  },
  {
    prefix: 'int_wind_6',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '强制左塞',
    descZh: '对手本杆被迫附加左塞旋转',
    modifiers: { forcedSpinX: -1.5 },
  },
  {
    prefix: 'int_wind_7',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '强制右塞',
    descZh: '对手本杆被迫附加右塞旋转',
    modifiers: { forcedSpinX: 1.5 },
  },
  {
    prefix: 'int_wind_8',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'epic',
    nameZh: '飓风旋涡',
    descZh: '对手本杆承受强风与强制强塞',
    modifiers: { windX: 0.35, windZ: -0.25, forcedSpinX: 2.2 },
  },

  // 8 speed / aimSight (4 common, 3 rare, 1 epic)
  {
    prefix: 'int_ctrl_1',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '限速轻推',
    descZh: '对手本杆最大击球速度限制为3.8',
    modifiers: { maxSpeed: 3.8 },
  },
  {
    prefix: 'int_ctrl_2',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '力道封印',
    descZh: '对手本杆最大击球速度限制为3.2',
    modifiers: { maxSpeed: 3.2 },
  },
  {
    prefix: 'int_ctrl_3',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '强制大力',
    descZh: '对手本杆最小击球速度要求1.8',
    modifiers: { minSpeed: 1.8 },
  },
  {
    prefix: 'int_ctrl_4',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '狂暴发力',
    descZh: '对手本杆最小击球速度要求2.2',
    modifiers: { minSpeed: 2.2 },
  },
  {
    prefix: 'int_ctrl_5',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '视野模糊',
    descZh: '对手本杆瞄准辅助线缩短至50%',
    modifiers: { aimSightScale: 0.5 },
  },
  {
    prefix: 'int_ctrl_6',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '盲区狙击',
    descZh: '对手本杆瞄准辅助线缩短至35%',
    modifiers: { aimSightScale: 0.35 },
  },
  {
    prefix: 'int_ctrl_7',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'rare',
    nameZh: '重锤限速',
    descZh: '对手本杆最大击球速度限制为2.6',
    modifiers: { maxSpeed: 2.6 },
  },
  {
    prefix: 'int_ctrl_8',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'epic',
    nameZh: '蒙眼极限',
    descZh: '对手瞄准线大幅缩短且限速2.4',
    modifiers: { aimSightScale: 0.2, maxSpeed: 2.4 },
  },

  // 8 common rule / spin / bank interfere (8 common -> total 24 common, 12 rare, 4 epic = 40)
  {
    prefix: 'int_rule_1',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '强制翻袋',
    descZh: '对手本杆必须先碰库才能合法击球',
    modifiers: { mustBankFirst: true },
  },
  {
    prefix: 'int_rule_2',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '库边考验',
    descZh: '对手本杆需先碰库且袋口略微收窄',
    modifiers: { mustBankFirst: true, pocketScale: 0.92 },
  },
  {
    prefix: 'int_rule_3',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '单库约束',
    descZh: '对手本杆需先碰库且台面略微变涩',
    modifiers: { mustBankFirst: true, frictionScale: 1.1 },
  },
  {
    prefix: 'int_rule_4',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '盲打翻库',
    descZh: '对手本杆需先碰库且瞄准线略短',
    modifiers: { mustBankFirst: true, aimSightScale: 0.8 },
  },
  {
    prefix: 'int_rule_5',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '消旋诅咒',
    descZh: '对手本杆旋转效果减半',
    modifiers: { spinScale: 0.5 },
  },
  {
    prefix: 'int_rule_6',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '锁死杆法',
    descZh: '对手本杆旋转效果降至40%',
    modifiers: { spinScale: 0.4 },
  },
  {
    prefix: 'int_rule_7',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '重击命令',
    descZh: '对手本杆最小击球速度要求2.5',
    modifiers: { minSpeed: 2.5 },
  },
  {
    prefix: 'int_rule_8',
    category: 'interfere',
    timing: 'opponent_pre_shot',
    rarity: 'common',
    nameZh: '轻柔限制',
    descZh: '对手本杆最大击球速度限制为3.0',
    modifiers: { maxSpeed: 3.0 },
  },
];

const ASSIST_TEMPLATES: readonly CardTemplate[] = [
  // 15 common
  {
    prefix: 'ast_c_1',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '宽口微调',
    descZh: '己方本杆袋口放大至112%',
    modifiers: { pocketScale: 1.12 },
  },
  {
    prefix: 'ast_c_2',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '宽松袋角',
    descZh: '己方本杆袋口放大至115%',
    modifiers: { pocketScale: 1.15 },
  },
  {
    prefix: 'ast_c_3',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '大口吸球',
    descZh: '己方本杆袋口放大至118%',
    modifiers: { pocketScale: 1.18 },
  },
  {
    prefix: 'ast_c_4',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '黄金袋口',
    descZh: '己方本杆袋口放大至120%',
    modifiers: { pocketScale: 1.2 },
  },
  {
    prefix: 'ast_c_5',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '精准准星',
    descZh: '己方本杆瞄准线延长至125%',
    modifiers: { aimSightScale: 1.25 },
  },
  {
    prefix: 'ast_c_6',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '鹰眼瞄准',
    descZh: '己方本杆瞄准线延长至135%',
    modifiers: { aimSightScale: 1.35 },
  },
  {
    prefix: 'ast_c_7',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '激光导轨',
    descZh: '己方本杆瞄准线延长至150%',
    modifiers: { aimSightScale: 1.5 },
  },
  {
    prefix: 'ast_c_8',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '强力加塞',
    descZh: '己方本杆旋转效果提升25%',
    modifiers: { spinScale: 1.25 },
  },
  {
    prefix: 'ast_c_9',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '魔术杆法',
    descZh: '己方本杆旋转效果提升40%',
    modifiers: { spinScale: 1.4 },
  },
  {
    prefix: 'ast_c_10',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '极限旋球',
    descZh: '己方本杆旋转效果提升50%',
    modifiers: { spinScale: 1.5 },
  },
  {
    prefix: 'ast_c_11',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '顺滑台呢',
    descZh: '己方本杆台面摩擦降至88%',
    modifiers: { frictionScale: 0.88 },
  },
  {
    prefix: 'ast_c_12',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '丝滑走位',
    descZh: '己方本杆台面摩擦降至82%',
    modifiers: { frictionScale: 0.82 },
  },
  {
    prefix: 'ast_c_13',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '稳健库边',
    descZh: '己方本杆库边反弹微调为92%',
    modifiers: { restitutionScale: 0.92 },
  },
  {
    prefix: 'ast_c_14',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '弹性翻库',
    descZh: '己方本杆库边反弹提升10%',
    modifiers: { restitutionScale: 1.1 },
  },
  {
    prefix: 'ast_c_15',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'common',
    nameZh: '双倍积分',
    descZh: '己方本杆进球计分翻倍',
    modifiers: { scoreDouble: true },
  },

  // 7 rare
  {
    prefix: 'ast_r_1',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'rare',
    nameZh: '超级大袋',
    descZh: '己方本杆袋口放大至128%',
    modifiers: { pocketScale: 1.28 },
  },
  {
    prefix: 'ast_r_2',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'rare',
    nameZh: '黑洞袋口',
    descZh: '己方本杆袋口放大至132%',
    modifiers: { pocketScale: 1.32 },
  },
  {
    prefix: 'ast_r_3',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'rare',
    nameZh: '全知视角',
    descZh: '己方本杆瞄准线延长至180%',
    modifiers: { aimSightScale: 1.8 },
  },
  {
    prefix: 'ast_r_4',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'rare',
    nameZh: '弹道锁定',
    descZh: '己方本杆瞄准线延长至200%',
    modifiers: { aimSightScale: 2.0 },
  },
  {
    prefix: 'ast_r_5',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'rare',
    nameZh: '犯规护盾',
    descZh: '免疫白球落袋导致的犯规换边',
    modifiers: { foulShield: true },
  },
  {
    prefix: 'ast_r_6',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'rare',
    nameZh: '免死金牌',
    descZh: '护盾保护白球落袋不失局权',
    modifiers: { foulShield: true, aimSightScale: 1.15 },
  },
  {
    prefix: 'ast_r_7',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'rare',
    nameZh: '幽灵首触',
    descZh: '己方本杆首触判定宽容增强',
    modifiers: { ghostFirstHit: true },
  },

  // 3 epic
  {
    prefix: 'ast_e_1',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'epic',
    nameZh: '神之袋口',
    descZh: '袋口放大至145%且瞄准线220%',
    modifiers: { pocketScale: 1.45, aimSightScale: 2.2 },
  },
  {
    prefix: 'ast_e_2',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'epic',
    nameZh: '绝对守护',
    descZh: '犯规护盾并放大袋口至125%',
    modifiers: { foulShield: true, pocketScale: 1.25 },
  },
  {
    prefix: 'ast_e_3',
    category: 'assist',
    timing: 'self_pre_shot',
    rarity: 'epic',
    nameZh: '幽灵双倍',
    descZh: '幽灵首触并获得双倍得分效果',
    modifiers: { ghostFirstHit: true, scoreDouble: true },
  },
];

const FIELD_TEMPLATES: readonly CardTemplate[] = [
  // 9 common
  {
    prefix: 'fld_c_1',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 3,
    nameZh: '东风吹拂',
    descZh: '全场持续3杆：微弱顺风',
    modifiers: { windX: 0.14 },
  },
  {
    prefix: 'fld_c_2',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 3,
    nameZh: '西风呼啸',
    descZh: '全场持续3杆：微弱逆风',
    modifiers: { windX: -0.14 },
  },
  {
    prefix: 'fld_c_3',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 3,
    nameZh: '北风偏斜',
    descZh: '全场持续3杆：微弱侧风',
    modifiers: { windZ: 0.14 },
  },
  {
    prefix: 'fld_c_4',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 3,
    nameZh: '快桌场地',
    descZh: '全场持续3杆：台面摩擦降至85%',
    modifiers: { frictionScale: 0.85 },
  },
  {
    prefix: 'fld_c_5',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 3,
    nameZh: '慢桌场地',
    descZh: '全场持续3杆：台面摩擦增至125%',
    modifiers: { frictionScale: 1.25 },
  },
  {
    prefix: 'fld_c_6',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 3,
    nameZh: '高弹库边',
    descZh: '全场持续3杆：库边弹性增至118%',
    modifiers: { restitutionScale: 1.18 },
  },
  {
    prefix: 'fld_c_7',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 3,
    nameZh: '吸能库边',
    descZh: '全场持续3杆：库边弹性降至85%',
    modifiers: { restitutionScale: 0.85 },
  },
  {
    prefix: 'fld_c_8',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 2,
    nameZh: '娱乐大袋',
    descZh: '全场持续2杆：袋口放大至115%',
    modifiers: { pocketScale: 1.15 },
  },
  {
    prefix: 'fld_c_9',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'common',
    durationShots: 2,
    nameZh: '职业严苛',
    descZh: '全场持续2杆：袋口缩小至88%',
    modifiers: { pocketScale: 0.88 },
  },

  // 4 rare
  {
    prefix: 'fld_r_1',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'rare',
    durationShots: 3,
    nameZh: '狂风结界',
    descZh: '全场持续3杆：强风吹拂球桌',
    modifiers: { windX: 0.28, windZ: 0.15 },
  },
  {
    prefix: 'fld_r_2',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'rare',
    durationShots: 3,
    nameZh: '极寒冰面',
    descZh: '全场持续3杆：台面摩擦降至65%',
    modifiers: { frictionScale: 0.65 },
  },
  {
    prefix: 'fld_r_3',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'rare',
    durationShots: 3,
    nameZh: '大师狭口',
    descZh: '全场持续3杆：袋口缩小至78%',
    modifiers: { pocketScale: 0.78 },
  },
  {
    prefix: 'fld_r_4',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'rare',
    durationShots: 2,
    nameZh: '翻袋竞技',
    descZh: '全场持续2杆：所有击球必须先碰库',
    modifiers: { mustBankFirst: true },
  },

  // 2 epic
  {
    prefix: 'fld_e_1',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'epic',
    durationShots: 4,
    nameZh: '风暴中心',
    descZh: '全场持续4杆：强风且高弹性库边',
    modifiers: { windX: 0.32, windZ: -0.22, restitutionScale: 1.3 },
  },
  {
    prefix: 'fld_e_2',
    category: 'field',
    timing: 'any_pre_shot',
    rarity: 'epic',
    durationShots: 3,
    nameZh: '盛宴球场',
    descZh: '全场持续3杆：大袋口与双倍积分',
    modifiers: { pocketScale: 1.35, scoreDouble: true },
  },
];

const COUNTER_TEMPLATES: readonly CardTemplate[] = [
  // 12 common
  {
    prefix: 'cnt_c_1',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '无效化',
    descZh: '抵消对手本杆打出的一张卡牌效果',
    modifiers: { counterAction: 'nullify' },
  },
  {
    prefix: 'cnt_c_2',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '法术反制',
    descZh: '抵消对手本杆打出的一张卡牌效果',
    modifiers: { counterAction: 'nullify' },
  },
  {
    prefix: 'cnt_c_3',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '静默护符',
    descZh: '抵消对手本杆打出的一张卡牌效果',
    modifiers: { counterAction: 'nullify' },
  },
  {
    prefix: 'cnt_c_4',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '破法之盾',
    descZh: '抵消对手本杆打出的一张卡牌效果',
    modifiers: { counterAction: 'nullify' },
  },
  {
    prefix: 'cnt_c_5',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '净手契约',
    descZh: '抵消对手本杆打出的一张卡牌效果',
    modifiers: { counterAction: 'nullify' },
  },
  {
    prefix: 'cnt_c_6',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '手牌重构',
    descZh: '弃掉当前其余手牌并重新抽取等量卡牌',
    modifiers: { counterAction: 'redraw' },
  },
  {
    prefix: 'cnt_c_7',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '灵感刷新',
    descZh: '弃掉当前其余手牌并重新抽取等量卡牌',
    modifiers: { counterAction: 'redraw' },
  },
  {
    prefix: 'cnt_c_8',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '战术换牌',
    descZh: '弃掉当前其余手牌并重新抽取等量卡牌',
    modifiers: { counterAction: 'redraw' },
  },
  {
    prefix: 'cnt_c_9',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '洗牌重摸',
    descZh: '弃掉当前其余手牌并重新抽取等量卡牌',
    modifiers: { counterAction: 'redraw' },
  },
  {
    prefix: 'cnt_c_10',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '命运轮转',
    descZh: '弃掉当前其余手牌并重新抽取等量卡牌',
    modifiers: { counterAction: 'redraw' },
  },
  {
    prefix: 'cnt_c_11',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '清场微风',
    descZh: '立即清除当前生效的场地卡效果',
    modifiers: { counterAction: 'clear_field' },
  },
  {
    prefix: 'cnt_c_12',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'common',
    nameZh: '回归标准',
    descZh: '立即清除当前生效的场地卡效果',
    modifiers: { counterAction: 'clear_field' },
  },

  // 7 rare
  {
    prefix: 'cnt_r_1',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'rare',
    nameZh: '镜面反射',
    descZh: '反转对手本杆打出的卡牌数值效果',
    modifiers: { counterAction: 'reflect' },
  },
  {
    prefix: 'cnt_r_2',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'rare',
    nameZh: '以彼之道',
    descZh: '反转对手本杆打出的卡牌数值效果',
    modifiers: { counterAction: 'reflect' },
  },
  {
    prefix: 'cnt_r_3',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'rare',
    nameZh: '反弹结界',
    descZh: '反转对手本杆打出的卡牌数值效果',
    modifiers: { counterAction: 'reflect' },
  },
  {
    prefix: 'cnt_r_4',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'rare',
    nameZh: '因果逆转',
    descZh: '反转对手本杆打出的卡牌数值效果',
    modifiers: { counterAction: 'reflect' },
  },
  {
    prefix: 'cnt_r_5',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'rare',
    nameZh: '秩序净化',
    descZh: '立即清除当前生效的场地卡效果',
    modifiers: { counterAction: 'clear_field' },
  },
  {
    prefix: 'cnt_r_6',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'rare',
    nameZh: '绝对净土',
    descZh: '立即清除当前生效的场地卡效果',
    modifiers: { counterAction: 'clear_field' },
  },
  {
    prefix: 'cnt_r_7',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'rare',
    nameZh: '乾坤挪移',
    descZh: '与对手交换剩余手牌',
    modifiers: { counterAction: 'swap_hand' },
  },

  // 1 epic
  {
    prefix: 'cnt_e_1',
    category: 'counter',
    timing: 'any_pre_shot',
    rarity: 'epic',
    nameZh: '终极镜反',
    descZh: '反转对手卡牌效果并附加犯规护盾',
    modifiers: { counterAction: 'reflect', foulShield: true },
  },
];

const ALL_TEMPLATES: readonly CardTemplate[] = [
  ...INTERFERE_TEMPLATES,
  ...ASSIST_TEMPLATES,
  ...FIELD_TEMPLATES,
  ...COUNTER_TEMPLATES,
];

export const CARD_CATALOG: readonly CardDef[] = ALL_TEMPLATES.map((t, index) => ({
  id: `${t.prefix}_${String(index + 1).padStart(3, '0')}`,
  nameZh: t.nameZh,
  descZh: t.descZh,
  category: t.category,
  rarity: t.rarity,
  timing: t.timing,
  ...(t.durationShots !== undefined ? { durationShots: t.durationShots } : {}),
  modifiers: { ...t.modifiers },
}));

const CARD_MAP = new Map<string, CardDef>(CARD_CATALOG.map((c) => [c.id, c]));

export function getCardDef(cardId: string): CardDef | undefined {
  return CARD_MAP.get(cardId);
}

function nextRng(state: number): [number, number] {
  const a = (state + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, a];
}

function shuffleWithRng<T>(items: readonly T[], rngState: number): { result: T[]; rngState: number } {
  const arr = items.slice();
  let state = rngState >>> 0;
  for (let i = arr.length - 1; i > 0; i--) {
    const [u, next] = nextRng(state);
    state = next;
    const j = Math.floor(u * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return { result: arr, rngState: state };
}

function drawFromDeck(
  deck: string[],
  discard: string[],
  rngState: number,
  count: number,
): { drawn: string[]; deck: string[]; discard: string[]; rngState: number } {
  const d = deck.slice();
  let disc = discard.slice();
  let state = rngState;
  const drawn: string[] = [];

  for (let i = 0; i < count; i++) {
    if (d.length === 0 && disc.length > 0) {
      const reshuffled = shuffleWithRng(disc, state);
      d.push(...reshuffled.result);
      disc = [];
      state = reshuffled.rngState;
    }
    const card = d.shift();
    if (!card) break;
    drawn.push(card);
  }
  return { drawn, deck: d, discard: disc, rngState: state };
}

function mergeModifiers(base: ShotModifiers, add: ShotModifiers): ShotModifiers {
  const out: ShotModifiers = { ...base };
  const mul = (k: 'pocketScale' | 'frictionScale' | 'restitutionScale' | 'spinScale' | 'aimSightScale') => {
    const v = add[k];
    if (v !== undefined) out[k] = (out[k] ?? 1) * v;
  };
  mul('pocketScale');
  mul('frictionScale');
  mul('restitutionScale');
  mul('spinScale');
  mul('aimSightScale');

  if (add.windX !== undefined) out.windX = (out.windX ?? 0) + add.windX;
  if (add.windZ !== undefined) out.windZ = (out.windZ ?? 0) + add.windZ;
  if (add.forcedSpinX !== undefined) out.forcedSpinX = (out.forcedSpinX ?? 0) + add.forcedSpinX;
  if (add.minSpeed !== undefined)
    out.minSpeed = out.minSpeed !== undefined ? Math.max(out.minSpeed, add.minSpeed) : add.minSpeed;
  if (add.maxSpeed !== undefined)
    out.maxSpeed = out.maxSpeed !== undefined ? Math.min(out.maxSpeed, add.maxSpeed) : add.maxSpeed;
  if (add.foulShield) out.foulShield = true;
  if (add.ghostFirstHit) out.ghostFirstHit = true;
  if (add.mustBankFirst) out.mustBankFirst = true;
  if (add.scoreDouble) out.scoreDouble = true;
  return out;
}

function invertModifiers(m: ShotModifiers): ShotModifiers {
  const out: ShotModifiers = {};
  const invScale = (v: number | undefined): number | undefined => {
    if (v === undefined) return undefined;
    return Math.max(0.5, Math.min(2.0, 2 - v));
  };
  if (m.pocketScale !== undefined) out.pocketScale = invScale(m.pocketScale);
  if (m.frictionScale !== undefined) out.frictionScale = invScale(m.frictionScale);
  if (m.restitutionScale !== undefined) out.restitutionScale = invScale(m.restitutionScale);
  if (m.spinScale !== undefined) out.spinScale = invScale(m.spinScale);
  if (m.aimSightScale !== undefined) out.aimSightScale = invScale(m.aimSightScale);
  if (m.windX !== undefined) out.windX = -m.windX;
  if (m.windZ !== undefined) out.windZ = -m.windZ;
  if (m.forcedSpinX !== undefined) out.forcedSpinX = -m.forcedSpinX;
  return out;
}

function rebuildPendingModifiers(
  activeField: ActiveFieldCard | null,
  playedThisShot: readonly PlayedCardEntry[],
): ShotModifiers {
  let mods: ShotModifiers = {};
  if (activeField) {
    const fDef = getCardDef(activeField.cardId);
    if (fDef) mods = mergeModifiers(mods, fDef.modifiers);
  }
  for (const entry of playedThisShot) {
    if (entry.overrideModifiers) {
      mods = mergeModifiers(mods, entry.overrideModifiers);
      continue;
    }
    const def = getCardDef(entry.cardId);
    if (!def || def.category === 'field') continue;
    mods = mergeModifiers(mods, def.modifiers);
  }
  return mods;
}

export function createInitialCardState(seed: number, playerCount: number): CardState {
  const allIds = CARD_CATALOG.map((c) => c.id);
  const shuffled = shuffleWithRng(allIds, seed >>> 0);
  let deck = shuffled.result;
  let discard: string[] = [];
  let rngState = shuffled.rngState;
  const hands: string[][] = [];

  for (let i = 0; i < playerCount; i++) {
    const res = drawFromDeck(deck, discard, rngState, INITIAL_HAND_SIZE);
    hands.push(res.drawn);
    deck = res.deck;
    discard = res.discard;
    rngState = res.rngState;
  }

  return {
    deck,
    discard,
    hands,
    playedThisShot: [],
    activeField: null,
    pendingModifiers: {},
    rngState,
  };
}

export function canPlayCard(cardState: CardState, seat: number, turn: number, cardId: string): boolean {
  if (!Number.isInteger(seat) || seat < 0 || seat >= cardState.hands.length) return false;
  if (cardState.playedThisShot.some((p) => p.seat === seat)) return false;
  if (!cardState.hands[seat].includes(cardId)) return false;
  const def = getCardDef(cardId);
  if (!def) return false;
  if (def.timing === 'self_pre_shot') return seat === turn;
  if (def.timing === 'opponent_pre_shot') return seat !== turn;
  return true;
}

export function playCard(cardState: CardState, seat: number, turn: number, cardId: string): CardState {
  if (!canPlayCard(cardState, seat, turn, cardId)) {
    throw new Error(`Cannot play card ${cardId} for seat ${seat} on turn ${turn}`);
  }
  const def = getCardDef(cardId)!;
  let deck = cardState.deck.slice();
  let discard = cardState.discard.slice();
  const hands = cardState.hands.map((h) => h.slice());
  const playedThisShot = cardState.playedThisShot.map((p) => ({ ...p }));
  let activeField = cardState.activeField ? { ...cardState.activeField } : null;
  let rngState = cardState.rngState;

  const idx = hands[seat].indexOf(cardId);
  hands[seat].splice(idx, 1);

  if (def.category === 'field') {
    if (activeField) discard.push(activeField.cardId);
    activeField = {
      cardId,
      remainingShots: def.durationShots ?? 3,
      owner: seat,
    };
    playedThisShot.push({ seat, cardId });
  } else if (def.category === 'counter') {
    discard.push(cardId);
    const action = def.modifiers.counterAction;
    if (action === 'nullify') {
      const targetIdx = findLastOpponentPlayIndex(playedThisShot, seat);
      if (targetIdx >= 0) playedThisShot.splice(targetIdx, 1);
      playedThisShot.push({ seat, cardId });
    } else if (action === 'reflect') {
      const targetIdx = findLastOpponentPlayIndex(playedThisShot, seat);
      let reflected: ShotModifiers = {};
      if (targetIdx >= 0) {
        const targetEntry = playedThisShot[targetIdx];
        const targetDef = getCardDef(targetEntry.cardId);
        if (targetDef) reflected = invertModifiers(targetDef.modifiers);
        playedThisShot.splice(targetIdx, 1);
      }
      if (def.modifiers.foulShield) reflected.foulShield = true;
      playedThisShot.push({ seat, cardId, overrideModifiers: reflected });
    } else if (action === 'clear_field') {
      if (activeField) {
        discard.push(activeField.cardId);
        activeField = null;
      }
      playedThisShot.push({ seat, cardId });
    } else if (action === 'swap_hand') {
      if (hands.length > 1) {
        const other = (seat + 1) % hands.length;
        const tmp = hands[seat];
        hands[seat] = hands[other];
        hands[other] = tmp;
      }
      playedThisShot.push({ seat, cardId });
    } else if (action === 'redraw') {
      const count = hands[seat].length;
      if (count > 0) {
        discard.push(...hands[seat]);
        hands[seat] = [];
        const res = drawFromDeck(deck, discard, rngState, count);
        hands[seat] = res.drawn;
        deck = res.deck;
        discard = res.discard;
        rngState = res.rngState;
      }
      playedThisShot.push({ seat, cardId });
    }
  } else {
    discard.push(cardId);
    playedThisShot.push({ seat, cardId });
  }

  const pendingModifiers = rebuildPendingModifiers(activeField, playedThisShot);
  return {
    deck,
    discard,
    hands,
    playedThisShot,
    activeField,
    pendingModifiers,
    rngState,
  };
}

function findLastOpponentPlayIndex(playedThisShot: readonly PlayedCardEntry[], seat: number): number {
  for (let i = playedThisShot.length - 1; i >= 0; i--) {
    const entry = playedThisShot[i];
    if (entry.seat === seat) continue;
    const def = getCardDef(entry.cardId);
    if (def && def.category !== 'counter') return i;
  }
  return -1;
}

export function onShotResolved(cardState: CardState, shooterSeat: number, pottedCount: number): CardState {
  let deck = cardState.deck.slice();
  let discard = cardState.discard.slice();
  const hands = cardState.hands.map((h) => h.slice());
  let rngState = cardState.rngState;

  if (pottedCount > 0) {
    for (let s = 0; s < hands.length; s++) {
      if (s === shooterSeat) continue;
      const res = drawFromDeck(deck, discard, rngState, 1);
      deck = res.deck;
      discard = res.discard;
      rngState = res.rngState;
      hands[s].push(...res.drawn);
      while (hands[s].length > MAX_HAND_SIZE) {
        const dropped = hands[s].shift();
        if (dropped) discard.push(dropped);
      }
    }
  }

  let activeField = cardState.activeField ? { ...cardState.activeField } : null;
  if (activeField) {
    activeField.remainingShots -= 1;
    if (activeField.remainingShots <= 0) {
      discard.push(activeField.cardId);
      activeField = null;
    }
  }

  const pendingModifiers = rebuildPendingModifiers(activeField, []);
  return {
    deck,
    discard,
    hands,
    playedThisShot: [],
    activeField,
    pendingModifiers,
    rngState,
  };
}
