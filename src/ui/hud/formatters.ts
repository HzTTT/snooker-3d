import { getCardDef } from '../../../shared/cards.ts';
import type { CardCategory, CardRarity, CardState } from '../../../shared/cards.ts';
import { BALL_COLOR, BALL_VALUE, BLACK, YELLOW } from '../../../shared/constants.ts';
import type { ExamGrade } from '../../../shared/modes.ts';
import { ACHIEVEMENTS } from '../../../shared/progression.ts';
import type { AchievementCategory, LeaderboardVariant, UnlockItemStatus } from '../../../shared/progression.ts';
import type { ChaseOutcomeKind, GameState } from '../../../shared/rules.ts';
import { SHOT_TAG_LABELS_ZH } from '../../../shared/telemetry.ts';
import type { GameVariant } from '../../../shared/variants.ts';
import type { QualityName } from '../../../shared/renderTypes.ts';
import { formatUnlockNotices } from '../../game/account.ts';
import type { UnlockNotice } from '../../game/account.ts';
import type { AiDisruptionLevel, MatchEndSummary, MatchTelemetrySummary, PracticeDrill } from '../../game/types.ts';

export const BALL_LABEL_ZH: Record<number, string> = {
  16: '黄 2',
  17: '绿 3',
  18: '棕 4',
  19: '蓝 5',
  20: '粉 6',
  21: '黑 7',
};

export const QUALITY_LABEL_ZH: Record<QualityName, string> = {
  low: '极速',
  medium: '流畅',
  high: '高清',
  ultra: '极致',
};

export const AI_DISRUPTION_LABEL_ZH: Record<AiDisruptionLevel, string> = {
  off: '关闭',
  low: '偶尔',
  normal: '适中',
  high: '频繁',
};

export const CHASE_KIND_ZH: Record<ChaseOutcomeKind, string> = {
  bigGold: '大金清台',
  goldenBall: '开球黄金球',
  smallGold: '小金接清',
  standard: '普胜',
  threeFouls: '三连犯判胜',
};

export const ACHIEVEMENT_CATEGORY_ZH: Record<AchievementCategory, string> = {
  technique: '单杆技巧',
  specialty: '玩法专精',
  comeback: '残局逆转',
  exam: '考级认证',
  tour: '巡回赛荣誉',
};

export const EXAM_GRADE_BADGE: Record<ExamGrade, { label: string; cls: string }> = {
  none: { label: '未达标', cls: 'grade-none' },
  bronze: { label: '铜牌', cls: 'grade-bronze' },
  silver: { label: '银牌', cls: 'grade-silver' },
  gold: { label: '金牌', cls: 'grade-gold' },
  master: { label: '大师', cls: 'grade-master' },
};

export const LEADERBOARD_VARIANTS: readonly (readonly [LeaderboardVariant, string])[] = [
  ['all', '全部'],
  ['snooker', '斯诺克'],
  ['chinese8', '中式八球'],
  ['cards', '卡牌八球'],
  ['chase9', '九球追分'],
  ['chase6', '六球追分'],
  ['chase4', '四球追分'],
];

export const UNLOCK_KIND_META: Record<UnlockNotice['kind'], { eyebrow: string; tag: string }> = {
  achievement: { eyebrow: 'ACHIEVEMENT UNLOCKED · 成就解锁', tag: '成就' },
  cue: { eyebrow: 'CUE UNLOCKED · 球杆解锁', tag: '球杆' },
  breakCue: { eyebrow: 'BREAK CUE UNLOCKED · 冲杆解锁', tag: '冲杆' },
  tip: { eyebrow: 'CUE TIP UNLOCKED · 皮头解锁', tag: '皮头' },
  chalk: { eyebrow: 'CHALK UNLOCKED · 巧克解锁', tag: '巧克' },
  rest: { eyebrow: 'REST UNLOCKED · 架杆解锁', tag: '架杆' },
  cloth: { eyebrow: 'CLOTH UNLOCKED · 台呢解锁', tag: '台呢' },
  gesture: { eyebrow: 'GESTURE UNLOCKED · 手势解锁', tag: '手势' },
  accessory: { eyebrow: 'ACCESSORY UNLOCKED · 手架解锁', tag: '手架' },
  cigarette: { eyebrow: 'CIGARETTE UNLOCKED · 香烟藏品解锁', tag: '香烟' },
  trophy: { eyebrow: 'TROPHY EARNED · 荣誉奖杯', tag: '奖杯' },
};

export const ICONS = {
  trophy:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9H4a2 2 0 0 1-2-2V5h4"/><path d="M18 9h2a2 2 0 0 0 2-2V5h-4"/><path d="M6 4h12v6a6 6 0 0 1-12 0V4Z"/><path d="M12 16v4"/><path d="M8 20h8"/></svg>',
  sliders:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16"/><circle cx="9" cy="6" r="2"/><path d="M4 12h16"/><circle cx="15" cy="12" r="2"/><path d="M4 18h16"/><circle cx="11" cy="18" r="2"/></svg>',
  help: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .7c0 1.8-2.5 2.1-2.5 3.8"/><circle cx="12" cy="17.2" r="0.6" fill="currentColor"/></svg>',
  pause:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>',
  close:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  walk: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/></svg>',
  down: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="M2 12h3"/><path d="M19 12h3"/></svg>',
  broadcast:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3Z"/></svg>',
  overhead:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="8" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/></svg>',
  replay:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  undo: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  rerack:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4 4 19h16L12 4Z"/></svg>',
  rest: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18 19 6"/><path d="M12 11v8"/><path d="M8 19h8"/></svg>',
  focus:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V5h4"/><path d="M20 9V5h-4"/><path d="M4 15v4h4"/><path d="M20 15v4h-4"/><circle cx="12" cy="12" r="2.5"/></svg>',
  fine: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 8v8"/><path d="M8 12h8"/></svg>',
  feather:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16h16"/><path d="m16 12 4 4-4 4"/><path d="M8 8H4"/><path d="M14 8h-3"/></svg>',
  chevLeft:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  chevRight:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
  check:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  spark:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v4"/><path d="M12 17v4"/><path d="M3 12h4"/><path d="M17 12h4"/><circle cx="12" cy="12" r="2.5"/></svg>',
  lock: '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  spectate:
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="3"/></svg>',
} as const;

export type MenuTab = 'ai' | 'practice' | 'online' | 'tour' | 'challenge';
export type DrawerTab = 'account' | 'armory' | 'achievements' | 'trophies' | 'leaderboard' | 'settings';
export type AchFilter = 'all' | AchievementCategory;
export type ChaseVariant = 'chase9' | 'chase6' | 'chase4';

export function isDrawerTab(value: string | undefined): value is DrawerTab {
  return (
    value === 'account' ||
    value === 'armory' ||
    value === 'achievements' ||
    value === 'trophies' ||
    value === 'leaderboard' ||
    value === 'settings'
  );
}

export function isChaseVariant(variant: GameVariant): variant is ChaseVariant {
  return variant === 'chase9' || variant === 'chase6' || variant === 'chase4';
}

export const DRAWER_SHELL_HTML = `
  <div class="drawer-panel" role="dialog" aria-modal="true" aria-label="球厅档案与设置">
    <div class="drawer-header">
      <div>
        <div class="brand-eyebrow">CLUB ARCHIVE · 球厅档案</div>
        <h2>球厅中心</h2>
      </div>
      <div class="drawer-header-right">
        <div data-role="hub-user-slot"></div>
        <button class="ui-icon-btn" data-act="close-hub" aria-label="关闭">${ICONS.close}</button>
      </div>
    </div>
    <div class="hub-economy-strip" data-role="hub-economy-slot"></div>
    <div class="drawer-tabs-wrap">
      <div class="ui-seg-group" data-role="hub-tabs"></div>
    </div>
    <div class="drawer-body" data-role="hub-body"></div>
  </div>
`;

export const ACHIEVEMENT_DEF_BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));

export const CARD_CATEGORY_LABEL: Record<CardCategory, string> = {
  interfere: '干扰',
  assist: '解局',
  field: '场地',
  counter: '反制',
};

export const CARD_RARITY_LABEL: Record<CardRarity, string> = {
  common: '普通',
  rare: '稀有',
  epic: '史诗',
};

export function drillsForVariant(variant: GameVariant): readonly (readonly [PracticeDrill, string])[] {
  if (variant === 'snooker') {
    return [
      ['standard', '标准 147'],
      ['lineup', '一字蛇彩'],
      ['colours', '六彩清台'],
    ];
  }
  if (variant === 'chinese8' || variant === 'cards') {
    return [
      ['standard', '标准开局'],
      ['endgame', '残局清台'],
    ];
  }
  return [
    ['standard', '标准开球'],
    ['endgame', '清台走位'],
  ];
}

export function chasePlayersLabelZh(players: number): string {
  if (players === 4) return '四人';
  if (players === 3) return '三人';
  return '';
}

export function brandMeta(variant: GameVariant, players: number): { eyebrow: string; title: string } {
  if (variant === 'snooker') {
    return { eyebrow: 'JOY GOLD LEG · 12FT', title: 'SNOOKER · 斯诺克' };
  }
  if (variant === 'chinese8') {
    return { eyebrow: 'JOY GOLD LEG Q8 · 9FT', title: 'CHINESE 8-BALL · 中式八球' };
  }
  if (variant === 'cards') {
    return { eyebrow: 'JOY GOLD LEG Q8 · 9FT · CARDS', title: 'CARDS 8-BALL · 卡牌八球' };
  }
  const labelZh = chasePlayersLabelZh(players);
  if (variant === 'chase9') {
    return {
      eyebrow: `JOY GOLD LEG Q8 · 9FT · ${players}P`,
      title: players >= 3 ? `${players}P CHASE · ${labelZh}九球追分` : '9-BALL CHASE · 九球追分',
    };
  }
  if (variant === 'chase6') {
    return {
      eyebrow: `JOY GOLD LEG Q8 · 9FT · ${players}P`,
      title: players >= 3 ? `${players}P CHASE · ${labelZh}六球追分` : '6-BALL CHASE · 六球追分',
    };
  }
  return {
    eyebrow: `JOY GOLD LEG Q8 · 9FT · ${players}P`,
    title: players >= 3 ? `${players}P CHASE · ${labelZh}四球追分` : '4-BALL CHASE · 四球追分',
  };
}

export function describeActiveModifiers(cs: CardState): string[] {
  const tags: string[] = [];
  if (cs.activeField) {
    const fDef = getCardDef(cs.activeField.cardId);
    tags.push(`${fDef?.nameZh ?? '场地'} (剩余${cs.activeField.remainingShots}杆)`);
  }
  const m = cs.pendingModifiers;
  if (m.pocketScale !== undefined && Math.abs(m.pocketScale - 1) > 0.01) {
    const pct = Math.round(m.pocketScale * 100);
    tags.push(m.pocketScale < 1 ? `袋口缩小 ${pct}%` : `袋口放大 ${pct}%`);
  }
  if (m.frictionScale !== undefined && Math.abs(m.frictionScale - 1) > 0.01) {
    tags.push(m.frictionScale < 1 ? '台面顺滑' : '台面高阻');
  }
  if (m.restitutionScale !== undefined && Math.abs(m.restitutionScale - 1) > 0.01) {
    tags.push(m.restitutionScale > 1 ? '库边高弹' : '库边吸能');
  }
  if ((m.windX !== undefined && m.windX !== 0) || (m.windZ !== undefined && m.windZ !== 0)) {
    tags.push('侧风');
  }
  if (m.spinScale !== undefined && Math.abs(m.spinScale - 1) > 0.01) {
    tags.push(m.spinScale < 1 ? '旋转受限' : '旋转增强');
  }
  if (m.forcedSpinX !== undefined && m.forcedSpinX !== 0) {
    tags.push(m.forcedSpinX < 0 ? '强制左塞' : '强制右塞');
  }
  if (m.minSpeed !== undefined) {
    tags.push(`最小力度 ${m.minSpeed.toFixed(1)}`);
  }
  if (m.maxSpeed !== undefined) {
    tags.push(`限速 ${m.maxSpeed.toFixed(1)}`);
  }
  if (m.aimSightScale !== undefined && Math.abs(m.aimSightScale - 1) > 0.01) {
    const pct = Math.round(m.aimSightScale * 100);
    tags.push(m.aimSightScale < 1 ? `瞄准缩短 ${pct}%` : `瞄准延长 ${pct}%`);
  }
  if (m.foulShield) tags.push('摔袋护盾');
  if (m.ghostFirstHit) tags.push('幽灵首触');
  if (m.mustBankFirst) tags.push('强制翻库');
  if (m.scoreDouble) tags.push('双倍得分');
  return tags;
}

export function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export function formatSigned(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

export function formatSignedFloat(n: number, digits = 2): string {
  if (n > 0) return `+${n.toFixed(digits)}`;
  return n.toFixed(digits);
}

export function renderUnlockProgressHtml(status: UnlockItemStatus<string>): string {
  const pct = status.target > 0 ? Math.min(100, Math.round((status.current / status.target) * 100)) : 0;
  return `
    <div class="armory-progress">
      <div class="armory-progress-meta">
        <span>${escapeHtml(status.description)}</span>
        <span>${status.current} / ${status.target}</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>
    </div>
  `;
}

function renderProStatCardHtml(tel: MatchTelemetrySummary | undefined): string {
  if (!tel || tel.shots === 0) return '';
  const potRate = tel.shots > 0 ? `${Math.round((tel.pots / tel.shots) * 100)}%` : '—';
  const longStr =
    tel.longPotAttempts > 0
      ? `${tel.longPotMade}/${tel.longPotAttempts} (${Math.round((tel.longPotMade / tel.longPotAttempts) * 100)}%)`
      : '—';
  const safeStr =
    tel.safetyAttempts > 0
      ? `${tel.safetySuccesses}/${tel.safetyAttempts} (${Math.round((tel.safetySuccesses / tel.safetyAttempts) * 100)}%)`
      : '—';
  const tagsHtml =
    tel.highlights.length > 0
      ? `<div class="pro-tag-row">
           ${tel.highlights
             .map((t) => `<span class="pro-shot-tag">${escapeHtml(SHOT_TAG_LABELS_ZH[t].title)}</span>`)
             .join('')}
         </div>`
      : '';
  const chipsHtml =
    tel.chipsDelta !== 0
      ? `<div class="pro-chips-delta ${tel.chipsDelta > 0 ? 'pos' : 'neg'}">筹码变动 ${formatSigned(tel.chipsDelta)}</div>`
      : '';
  return `
    <div class="pro-stat-card">
      <div class="pro-stat-grid">
        <div class="pro-stat-cell"><span>TPA</span><strong>${tel.tpa.toFixed(3)}</strong></div>
        <div class="pro-stat-cell"><span>进袋率</span><strong>${potRate}</strong><small>${tel.pots}/${tel.shots}</small></div>
        <div class="pro-stat-cell"><span>长台率</span><strong>${longStr}</strong></div>
        <div class="pro-stat-cell"><span>安全球</span><strong>${safeStr}</strong></div>
      </div>
      ${chipsHtml}
      ${tagsHtml}
    </div>
  `;
}

export function renderMatchSummaryHtml(summary: MatchEndSummary | null): string {
  if (!summary) return '';
  const notices = formatUnlockNotices(summary.newlyUnlocked);
  const hasRating = summary.newRating !== null;
  const proStatHtml = renderProStatCardHtml(summary.telemetry);
  if (!hasRating && notices.length === 0 && !proStatHtml) return '';

  const ratingHtml = hasRating
    ? `<div class="match-rating-row">
         <span>对战积分</span>
         <span class="match-rating-delta ${summary.ratingDelta >= 0 ? 'pos' : 'neg'}">${formatSigned(summary.ratingDelta)}</span>
         <span class="match-rating-arrow">→</span>
         <strong class="match-rating-val">${summary.newRating}</strong>
       </div>`
    : '';

  const unlocksHtml =
    notices.length > 0
      ? `<div class="match-unlock-list">
           ${notices
             .map(
               (n) =>
                 `<span class="match-unlock-pill"><em>${UNLOCK_KIND_META[n.kind].tag}</em>${escapeHtml(n.title)}</span>`,
             )
             .join('')}
         </div>`
      : '';

  return `<div class="match-summary-card">${ratingHtml}${proStatHtml}${unlocksHtml}</div>`;
}

export function describeTarget(g: GameState, nominated: number): { label: string; color: string } {
  if (g.phase === 'over') return { label: '本局结束', color: '#c9a65b' };
  if (g.freeBall) {
    if (nominated > 0)
      return { label: `自由球 ${BALL_LABEL_ZH[nominated] ?? '红球'}`, color: hexCss(BALL_COLOR[nominated]) };
    return { label: '自由球', color: '#ecd28e' };
  }
  if (g.phase === 'reds' && !g.onColour) return { label: '红球', color: hexCss(BALL_COLOR[1]) };
  if (g.phase === 'reds' && g.onColour) {
    if (nominated >= YELLOW && nominated <= BLACK) {
      return { label: `${BALL_LABEL_ZH[nominated]}`, color: hexCss(BALL_COLOR[nominated]) };
    }
    return { label: '彩球', color: '#ecd28e' };
  }
  const c = g.nextColour;
  return {
    label: `${BALL_LABEL_ZH[c] ?? `彩球 (${BALL_VALUE[c]})`}`,
    color: hexCss(BALL_COLOR[c] ?? 0x0b0b0d),
  };
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
  );
}

export function escapeAttr(text: string): string {
  return escapeHtml(text);
}
