import {
  SETUP_MODES,
  TABLE_TIERS,
  computeTableTdf,
  getSetupMode,
  getTableTier,
  resolveTableSpec,
} from '../../../shared/equipment.ts';
import type { SetupMode, TableTierId } from '../../../shared/equipment.ts';
import {
  EXAM_IDS,
  GHOST_IDS,
  TOUR_EVENT_IDS,
  TROPHY_IDS,
  getExamDef,
  getGhostDef,
  getTourEvent,
  getTrophyDef,
} from '../../../shared/modes.ts';
import type { DailyChallengeSpec, ExamGrade, GhostId } from '../../../shared/modes.ts';
import { FREE_CLUB_STIPEND_FLOOR } from '../../../shared/progression.ts';
import { BEST_OF } from '../../../shared/protocol.ts';
import { SHOT_CLOCK_OPTIONS } from '../../../shared/shotClock.ts';
import type { ShotClockSec } from '../../../shared/shotClock.ts';
import { getVariant } from '../../../shared/variants.ts';
import type { GameVariant } from '../../../shared/variants.ts';
import { AI_DISRUPTION_LEVELS } from '../../game/types.ts';
import type { AiDifficulty, PracticeDrill } from '../../game/types.ts';
import { formatSportsmanshipBadgeHtml } from '../flukeBanner.ts';
import {
  AI_DISRUPTION_LABEL_ZH,
  EXAM_GRADE_BADGE,
  ICONS,
  QUALITY_LABEL_ZH,
  brandMeta,
  chasePlayersLabelZh,
  drillsForVariant,
  escapeAttr,
  escapeHtml,
} from './formatters.ts';
import type { ChaseVariant, MenuTab } from './formatters.ts';
import type { HudState } from './types.ts';

export interface AuthGateLoginViewParams {
  readonly joinCode: string;
  readonly preferWatch: boolean;
  readonly loginDraft: string;
  readonly loginError: string;
  readonly loginPending: boolean;
  readonly recentUsers: readonly string[];
}

export function renderAuthGateRestoringHtml(username: string): string {
  return `
    <div class="modal-card auth-gate-card auth-gate-card--restoring" role="dialog" aria-modal="true" aria-label="球手登录">
      <div class="brand-eyebrow">CLUB ENTRY · 球厅入场</div>
      <h2>正在恢复登录</h2>
      <p class="modal-desc">正在连接球手 ${escapeHtml(username)}...</p>
    </div>
  `;
}

export function renderAuthGateLoginHtml(params: AuthGateLoginViewParams): string {
  const inviteHtml = params.joinCode
    ? `<div class="auth-invite-pill">登录后将${params.preferWatch ? '观战' : '加入'}房间 <strong>${escapeHtml(params.joinCode)}</strong></div>`
    : '';

  const recentHtml =
    params.recentUsers.length > 0
      ? `<div class="recent-row">
           <span class="recent-label">最近登录</span>
           ${params.recentUsers
             .map(
               (name) =>
                 `<button type="button" class="ui-ghost" data-act="quick-login" data-username="${escapeAttr(name)}">${escapeHtml(name)}</button>`,
             )
             .join('')}
         </div>`
      : '';

  return `
    <div class="modal-card auth-gate-card" role="dialog" aria-modal="true" aria-label="球手登录">
      <div class="brand-eyebrow">CLUB ENTRY · 球厅入场</div>
      <h2>登录球手账号</h2>
      ${inviteHtml}
      <p class="modal-desc">已为你生成默认随机用户名，可直接登录或自行修改；下次输入相同用户名即可登录并同步战绩。</p>
      <div class="auth-input-row">
        <input
          class="text-input"
          data-input="login-username"
          maxlength="16"
          autocomplete="username"
          value="${escapeAttr(params.loginDraft)}"
          placeholder="输入 1-16 位用户名"
        />
        <button type="button" class="ui-ghost auth-reroll-btn" data-act="reroll-username" title="换一个随机用户名">
          ${ICONS.replay}<span>换一个</span>
        </button>
      </div>
      <div class="login-error ${params.loginError ? '' : 'hidden'}" data-role="login-error">${escapeHtml(params.loginError)}</div>
      <div class="modal-actions">
        <button type="button" class="ui-btn ui-btn--primary ui-btn--block" data-act="login" ${params.loginPending ? 'disabled' : ''}>
          ${params.loginPending ? '登录中...' : '登录进入球厅'}
        </button>
      </div>
      ${recentHtml}
    </div>
  `;
}

interface TierSetupRowsParams {
  readonly variant: GameVariant;
  readonly selectedTableTier: TableTierId;
  readonly selectedSetupMode: SetupMode;
  readonly selectedShotClockSec: ShotClockSec;
  readonly onlineHandicap: boolean;
  readonly selectedPlayers: number;
  readonly showHandicap?: boolean;
  readonly showShotClock?: boolean;
}

function renderTierAndSetupRowsHtml(params: TierSetupRowsParams): string {
  const {
    variant,
    selectedTableTier,
    selectedSetupMode,
    selectedShotClockSec,
    onlineHandicap,
    selectedPlayers,
    showHandicap = false,
    showShotClock = false,
  } = params;

  const tierPills = TABLE_TIERS.map((tier) => {
    const def = getTableTier(tier);
    const tdf = computeTableTdf(resolveTableSpec(variant, tier)).toFixed(2);
    return `<button class="pill tier-pill ${selectedTableTier === tier ? 'active' : ''}" data-tier="${tier}" title="${escapeAttr(def.subtitle)}">
      <span>${def.shortLabel}</span><small>TDF ${tdf}</small>
    </button>`;
  }).join('');

  const setupPills = SETUP_MODES.map((m) => {
    const def = getSetupMode(m);
    return `<button class="pill ${selectedSetupMode === m ? 'active' : ''}" data-setup="${m}" title="${escapeAttr(def.subtitle)}">${def.shortLabel}</button>`;
  }).join('');

  const shotClockHtml = showShotClock
    ? `<div class="field compact-field">
         <label>出杆限时 (Shot Clock)</label>
         <div class="pill-row compact-pills">
           ${SHOT_CLOCK_OPTIONS.map((sec) => {
             const label = sec === 0 ? '不限时' : `${sec}秒`;
             return `<button class="pill ${selectedShotClockSec === sec ? 'active' : ''}" data-shotclock="${sec}">${label}</button>`;
           }).join('')}
         </div>
       </div>`
    : '';

  const handicapHtml = showHandicap
    ? `<div class="field compact-field">
         <label>实力让局 / 让分 (Handicap)</label>
         <div class="pill-row">
           <button class="pill ${!onlineHandicap ? 'active' : ''}" data-handicap="off">平打对决</button>
           <button class="pill ${onlineHandicap ? 'active' : ''}" data-handicap="on" ${selectedPlayers > 2 ? 'disabled title="让分仅支持双人对战"' : ''}>按积分让分</button>
         </div>
       </div>`
    : '';

  return `
    <div class="tier-setup-grid">
      <div class="field compact-field">
        <label>球台难度 (TDF)</label>
        <div class="pill-row compact-pills">${tierPills}</div>
      </div>
      <div class="field compact-field">
        <label>器材配置</label>
        <div class="pill-row compact-pills">${setupPills}</div>
      </div>
    </div>
    ${shotClockHtml}
    ${handicapHtml}
  `;
}

export interface MenuViewContext {
  readonly selectedVariant: GameVariant;
  readonly selectedPlayers: number;
  readonly lastChaseVariant: ChaseVariant;
  readonly menuTab: MenuTab;
  readonly selectedBestOf: number;
  readonly selectedDiff: AiDifficulty;
  readonly selectedDrill: PracticeDrill;
  readonly selectedTableTier: TableTierId;
  readonly selectedSetupMode: SetupMode;
  readonly selectedShotClockSec: ShotClockSec;
  readonly onlineHandicap: boolean;
  readonly selectedGhostId: GhostId;
  readonly selectedGhostRace: number;
  readonly joinCode: string;
  readonly preferWatch: boolean;
  readonly todaySpec: DailyChallengeSpec;
}

export function renderMenuHtml(st: HudState, ctx: MenuViewContext): string {
  const savedRoomCode = st.savedRoomCode;
  const quality = st.settings.quality;
  const user = st.user;
  const unlocks = st.unlocks;
  const spec = getVariant(ctx.selectedVariant);
  const todaySpec = ctx.todaySpec;
  const todayRec = user?.economy.dailyHistory[todaySpec.dateKey];
  const hasJoinCode = ctx.joinCode.trim().length === 5;
  const brand = brandMeta(ctx.selectedVariant, ctx.selectedPlayers);
  const drills = drillsForVariant(ctx.selectedVariant);
  const isChase = spec.carryScores;
  const isMultiPlayer = ctx.selectedPlayers > 2;
  const trophyCount = user?.economy.trophies.length ?? 0;

  const accountCornerHtml = user
    ? `<button class="ui-ghost menu-corner-btn" data-act="open-drawer" data-drawer="account">
         <span class="corner-avatar">${escapeHtml(Array.from(user.username)[0]?.toUpperCase() ?? 'P')}</span>
         <span class="corner-label">${escapeHtml(user.username)}</span>
         <span class="corner-meta">${user.stats.rating} · ${formatSportsmanshipBadgeHtml(user.sportsmanship)} · 💰${user.economy.chips}</span>
       </button>`
    : '';

  const rejoinHtml = savedRoomCode
    ? `<div class="rejoin-strip">
         <span>未结束联机房间 <strong>${escapeHtml(savedRoomCode)}</strong></span>
         <button class="ui-btn ui-btn--sm ui-btn--primary" data-act="rejoin">立即重连</button>
       </div>`
    : '';

  const boButtons = BEST_OF.map(
    (n) =>
      `<button class="ui-seg ${ctx.selectedBestOf === n ? 'is-active' : ''}" data-bo="${n}">${
        isChase ? `${n}局` : `BO${n}`
      }</button>`,
  ).join('');

  const aiStartLabel =
    ctx.selectedVariant === 'snooker'
      ? '开始斯诺克对局'
      : isMultiPlayer
        ? `开始${chasePlayersLabelZh(ctx.selectedPlayers)}${spec.nameZh}`
        : `开始${spec.nameZh}`;

  const createOnlineLabel = isMultiPlayer
    ? `创建 ${ctx.selectedPlayers} 人追分房间`
    : ctx.selectedVariant === 'snooker'
      ? '创建联机房间'
      : `创建${spec.nameZh}房间`;

  const chasePlayerButtons = (isChase ? spec.supportedPlayers : getVariant(ctx.lastChaseVariant).supportedPlayers)
    .map(
      (count) =>
        `<button class="ui-seg ${ctx.selectedPlayers === count ? 'is-active' : ''}" data-players="${count}">${count}人</button>`,
    )
    .join('');

  let controlsHtml = '';
  if (ctx.menuTab === 'ai') {
    controlsHtml = `
      <div class="ui-seg-group">
        ${(['club', 'county', 'pro'] as const)
          .map(
            (d) =>
              `<button class="ui-seg ${ctx.selectedDiff === d ? 'is-active' : ''}" data-diff="${d}">${
                d === 'club'
                  ? '俱乐部'
                  : d === 'county'
                    ? '郡级职业'
                    : ctx.selectedVariant === 'snooker'
                      ? '克鲁斯堡大师'
                      : '职业大师'
              }</button>`,
          )
          .join('')}
      </div>
      <div class="ui-seg-group">${boButtons}</div>
      ${renderTierAndSetupRowsHtml({
        variant: ctx.selectedVariant,
        selectedTableTier: ctx.selectedTableTier,
        selectedSetupMode: ctx.selectedSetupMode,
        selectedShotClockSec: ctx.selectedShotClockSec,
        onlineHandicap: ctx.onlineHandicap,
        selectedPlayers: ctx.selectedPlayers,
        showHandicap: false,
        showShotClock: true,
      })}
      <div class="field compact-field">
        <label>AI 吐烟干扰</label>
        <div class="pill-row compact-pills">
          ${AI_DISRUPTION_LEVELS.map(
            (lvl) =>
              `<button class="pill ${st.settings.aiDisruptionLevel === lvl ? 'active' : ''}" data-ai-disrupt="${lvl}">${AI_DISRUPTION_LABEL_ZH[lvl]}</button>`,
          ).join('')}
        </div>
      </div>
      <button class="ui-btn ui-btn--primary ui-btn--block" data-act="start-ai">${aiStartLabel}</button>
    `;
  } else if (ctx.menuTab === 'practice') {
    controlsHtml = `
      <div class="ui-seg-group">
        ${drills
          .map(
            ([id, label]) =>
              `<button class="ui-seg ${ctx.selectedDrill === id ? 'is-active' : ''}" data-drill="${id}">${label}</button>`,
          )
          .join('')}
      </div>
      ${renderTierAndSetupRowsHtml({
        variant: ctx.selectedVariant,
        selectedTableTier: ctx.selectedTableTier,
        selectedSetupMode: ctx.selectedSetupMode,
        selectedShotClockSec: ctx.selectedShotClockSec,
        onlineHandicap: ctx.onlineHandicap,
        selectedPlayers: ctx.selectedPlayers,
        showHandicap: false,
        showShotClock: false,
      })}
      <button class="ui-btn ui-btn--primary ui-btn--block" data-act="start-practice">开始${spec.nameZh}练习</button>
    `;
  } else if (ctx.menuTab === 'online') {
    const primaryJoin = hasJoinCode && !ctx.preferWatch;
    const primaryWatch = hasJoinCode && ctx.preferWatch;
    controlsHtml = `
      <div class="ui-seg-group">${boButtons}</div>
      ${renderTierAndSetupRowsHtml({
        variant: ctx.selectedVariant,
        selectedTableTier: ctx.selectedTableTier,
        selectedSetupMode: ctx.selectedSetupMode,
        selectedShotClockSec: ctx.selectedShotClockSec,
        onlineHandicap: ctx.onlineHandicap,
        selectedPlayers: ctx.selectedPlayers,
        showHandicap: true,
        showShotClock: true,
      })}
      <button class="ui-btn ${hasJoinCode ? '' : 'ui-btn--primary'} ui-btn--block" data-act="create-online">${createOnlineLabel}</button>
      <div class="online-join-row">
        <input class="text-input code-input" data-input="code" maxlength="5" value="${escapeAttr(ctx.joinCode)}" placeholder="5位房间码" />
        <button class="ui-btn ${primaryJoin ? 'ui-btn--primary' : ''}" data-act="join-online">加入房间</button>
        <button class="ui-btn ${primaryWatch ? 'ui-btn--primary' : ''}" data-act="spectate-online">${ICONS.spectate}<span>观战</span></button>
      </div>
    `;
  } else if (ctx.menuTab === 'tour') {
    const chips = user?.economy.chips ?? 0;
    const merit = user?.economy.orderOfMerit ?? 0;
    const showStipend = Boolean(user && chips < FREE_CLUB_STIPEND_FLOOR);
    const setupPills = SETUP_MODES.map((m) => {
      const def = getSetupMode(m);
      return `<button class="pill ${ctx.selectedSetupMode === m ? 'active' : ''}" data-setup="${m}">${def.label}</button>`;
    }).join('');

    const eventCards = TOUR_EVENT_IDS.map((id) => {
      const ev = getTourEvent(id);
      const trophy = getTrophyDef(ev.trophyId);
      const tier = getTableTier(ev.tableTier);
      const tdf = computeTableTdf(resolveTableSpec(ev.variant, ev.tableTier)).toFixed(2);
      const totalPrize = ev.roundPrizes[0] + ev.roundPrizes[1] + ev.roundPrizes[2];
      const earned = Boolean(user?.economy.trophies.includes(ev.trophyId));
      const lockedByMerit = ev.minOrderOfMerit > 0 && merit < ev.minOrderOfMerit;
      const variantZh = getVariant(ev.variant).nameZh;

      return `
        <div class="tour-card ${earned ? 'won' : ''} ${lockedByMerit ? 'locked' : ''}">
          <div class="tour-card-top">
            <div>
              <div class="tour-title">${ev.title} ${earned ? '<span class="trophy-won-pill">已夺冠</span>' : ''}</div>
              <div class="tour-meta">${variantZh} · BO${ev.bestOf} · ${tier.shortLabel} (TDF ${tdf})</div>
            </div>
            <span class="trophy-chip" style="--trophy-c:${trophy.accentHex}">${trophy.shortLabel}</span>
          </div>
          <div class="tour-card-bot">
            <div class="tour-reqs">
              <span>报名费 <strong>${ev.buyIn}</strong></span>
              <span>总奖金 <strong>${totalPrize}</strong></span>
              ${ev.minOrderOfMerit > 0 ? `<span class="${lockedByMerit ? 'req-miss' : ''}">门槛 ${ev.minOrderOfMerit} 积分</span>` : '<span>无门槛</span>'}
            </div>
            <button class="ui-btn ui-btn--sm ${lockedByMerit ? 'is-locked' : 'ui-btn--primary'}" data-start-tour="${ev.id}">
              ${lockedByMerit ? '未达积分' : '报名参赛'}
            </button>
          </div>
        </div>
      `;
    }).join('');

    controlsHtml = `
      <div class="tour-bankroll">
        <span>筹码 <strong>${chips}</strong></span>
        <span>奖金积分 <strong>${merit}</strong></span>
        <span>奖杯 <strong>${trophyCount}/${TROPHY_IDS.length}</strong></span>
        ${showStipend ? '<button class="ui-btn ui-btn--sm ui-btn--primary" data-act="claim-stipend">领免费补贴</button>' : ''}
      </div>
      <div class="field compact-field">
        <label>巡回赛器材配置</label>
        <div class="pill-row">${setupPills}</div>
      </div>
      <div class="tour-list">${eventCards}</div>
    `;
  } else {
    const dailyTier = getTableTier(todaySpec.tableTier);
    const dailyVariantZh = getVariant(todaySpec.variant).nameZh;
    const dailyBadge = todayRec?.cleared
      ? `<span class="grade-badge ${EXAM_GRADE_BADGE[todayRec.grade].cls}">已通关 · ${EXAM_GRADE_BADGE[todayRec.grade].label} (${todayRec.shotsTaken}杆)</span>`
      : `<span class="grade-badge grade-none">今日未通关</span>`;

    const ghostDef = getGhostDef(ctx.selectedGhostId);
    const ghostWins = user?.economy.ghostWinsById[ctx.selectedGhostId] ?? 0;
    const ghostPills = GHOST_IDS.map((gid) => {
      const g = getGhostDef(gid);
      return `<button class="pill ${ctx.selectedGhostId === gid ? 'active' : ''}" data-ghost="${gid}">${g.shortLabel}</button>`;
    }).join('');
    const ghostRacePills = [3, 5, 7]
      .map(
        (r) =>
          `<button class="pill ${ctx.selectedGhostRace === r ? 'active' : ''}" data-ghost-race="${r}">抢${r}</button>`,
      )
      .join('');
    const ghostTierPills = TABLE_TIERS.map((tier) => {
      const def = getTableTier(tier);
      return `<button class="pill ${ctx.selectedTableTier === tier ? 'active' : ''}" data-tier="${tier}">${def.shortLabel}</button>`;
    }).join('');

    const examCards = EXAM_IDS.map((eid) => {
      const ex = getExamDef(eid);
      const rec = user?.economy.examBest[eid];
      const grade: ExamGrade = rec?.bestGrade ?? 'none';
      const gBadge = EXAM_GRADE_BADGE[grade];
      const tier = getTableTier(ex.tableTier);
      return `
        <div class="exam-card ${grade !== 'none' ? 'passed' : ''}">
          <div class="exam-card-head">
            <span class="exam-card-title">${ex.shortLabel}</span>
            <span class="grade-badge ${gBadge.cls}">${rec ? `${gBadge.label} ${rec.bestScore}` : '未考'}</span>
          </div>
          <div class="exam-card-meta">${getVariant(ex.variant).nameZh} · ${tier.shortLabel}</div>
          <button class="ui-btn ui-btn--sm ui-btn--primary" data-start-exam="${ex.id}">参加考级</button>
        </div>
      `;
    }).join('');

    controlsHtml = `
      <div class="challenge-stack">
        <div class="challenge-card daily-card">
          <div class="challenge-head">
            <div>
              <div class="challenge-eyebrow">DAILY CHALLENGE · ${todaySpec.dateKey}</div>
              <div class="challenge-title">每日确定性残局</div>
            </div>
            ${dailyBadge}
          </div>
          <div class="challenge-meta">${dailyVariantZh} · ${dailyTier.shortLabel} · 标准杆 ${todaySpec.parShots} 杆 · 奖励 ${todaySpec.rewardChips} 筹码</div>
          <button class="ui-btn ui-btn--sm ui-btn--primary ui-btn--block" data-act="start-daily">开始今日挑战</button>
        </div>

        <div class="challenge-card ghost-card">
          <div class="challenge-head">
            <div>
              <div class="challenge-eyebrow">PLAYING THE GHOST</div>
              <div class="challenge-title">打幽灵清台赛</div>
            </div>
            <span class="challenge-stat">胜场 ${ghostWins} · 胜奖 ${ghostDef.rewardChipsPerWin} 筹码</span>
          </div>
          <div class="pill-row compact-pills">${ghostPills}</div>
          <div class="ghost-sub-controls">
            <div class="pill-row compact-pills">${ghostRacePills}</div>
            <div class="pill-row compact-pills">${ghostTierPills}</div>
          </div>
          <button class="ui-btn ui-btn--sm ui-btn--primary ui-btn--block" data-act="start-ghost">迎战${ghostDef.shortLabel}</button>
        </div>

        <div class="challenge-card exam-panel">
          <div class="challenge-head">
            <div>
              <div class="challenge-eyebrow">PAT / BU CERTIFICATION</div>
              <div class="challenge-title">PAT / BU 考级认证</div>
            </div>
            <span class="challenge-stat">6 项专项考核</span>
          </div>
          <div class="exam-grid">${examCards}</div>
        </div>
      </div>
    `;
  }

  const showVariantSelector = ctx.menuTab === 'ai' || ctx.menuTab === 'practice' || ctx.menuTab === 'online';
  const isWideMenu = ctx.menuTab === 'tour' || ctx.menuTab === 'challenge';

  return `
    <div class="menu-topbar">
      <div class="menu-brand">
        <div class="brand-eyebrow">${brand.eyebrow}</div>
        <h1 class="brand-title">${brand.title}</h1>
      </div>
      <div class="menu-corners">
        ${accountCornerHtml}
        <button class="ui-ghost menu-corner-btn" data-act="open-hub" data-hub="armory">
          ${ICONS.trophy}
          <span class="corner-label">馆藏</span>
          <span class="corner-meta">${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount}</span>
        </button>
        <button class="ui-ghost menu-corner-btn" data-act="open-hub" data-hub="trophies">
          <span class="corner-label">荣誉</span>
          <span class="corner-meta">${trophyCount}/${TROPHY_IDS.length}</span>
        </button>
        <button class="ui-ghost menu-corner-btn" data-act="open-drawer" data-drawer="settings">
          ${ICONS.sliders}
          <span class="corner-label">${QUALITY_LABEL_ZH[quality]}</span>
        </button>
      </div>
    </div>

    <div class="menu-launch ${isWideMenu ? 'is-wide' : ''}">
      ${rejoinHtml}
      ${
        showVariantSelector
          ? `<div class="ui-seg-group menu-family-group">
               <button class="ui-seg ${ctx.selectedVariant === 'snooker' ? 'is-active' : ''}" data-preset="snooker">斯诺克</button>
               <button class="ui-seg ${ctx.selectedVariant === 'chinese8' ? 'is-active' : ''}" data-preset="chinese8">中式八球</button>
               <button class="ui-seg ${ctx.selectedVariant === 'cards' ? 'is-active' : ''}" data-preset="cards">卡牌八球</button>
               <button class="ui-seg ${isChase ? 'is-active' : ''}" data-family="chase">追分</button>
             </div>
             <div class="chase-subrow ${isChase ? '' : 'hidden'}" data-role="chase-options">
               <div class="ui-seg-group">
                 <button class="ui-seg ${ctx.selectedVariant === 'chase9' ? 'is-active' : ''}" data-preset="chase9">9球</button>
                 <button class="ui-seg ${ctx.selectedVariant === 'chase6' ? 'is-active' : ''}" data-preset="chase6">6球</button>
                 <button class="ui-seg ${ctx.selectedVariant === 'chase4' ? 'is-active' : ''}" data-preset="chase4">4球</button>
               </div>
               <div class="ui-seg-group">
                 ${chasePlayerButtons}
               </div>
             </div>`
          : ''
      }
      <div class="ui-seg-group">
        <button class="ui-seg ${ctx.menuTab === 'ai' ? 'is-active' : ''}" data-tab="ai">对战 AI</button>
        <button class="ui-seg ${ctx.menuTab === 'practice' ? 'is-active' : ''}" data-tab="practice">练习</button>
        <button class="ui-seg ${ctx.menuTab === 'online' ? 'is-active' : ''}" data-tab="online">${isMultiPlayer ? `${chasePlayersLabelZh(ctx.selectedPlayers)}联机` : '联机'}</button>
        <button class="ui-seg ${ctx.menuTab === 'tour' ? 'is-active' : ''}" data-tab="tour">巡回赛</button>
        <button class="ui-seg ${ctx.menuTab === 'challenge' ? 'is-active' : ''}" data-tab="challenge">考级挑战</button>
      </div>
      <div class="menu-controls">${controlsHtml}</div>
    </div>
  `;
}

export function renderLobbyHtml(st: HudState): string {
  const spec = getVariant(st.variant);
  const tier = getTableTier(st.tableTier);
  const matchTag = spec.carryScores ? `共 ${st.bestOf} 局` : `BEST OF ${st.bestOf}`;
  const setupTag = st.setupMode === 'open' ? '开放球包' : '统一器材';
  const isSpectator = st.role === 'spectator';
  const seatRows: string[] = [];
  for (let i = 0; i < st.playerCount; i++) {
    const p = st.players[i];
    const online = Boolean(p?.online);
    const label = p?.name || (i === 0 ? '房主' : '等待对手入座...');
    seatRows.push(`
      <div class="seat-row">
        <span><i class="dot ${online ? 'online' : ''}"></i><span class="seat-tag">${i + 1}号位</span>${escapeHtml(label)}</span>
        <span style="color: ${online ? 'var(--brass-bright)' : 'var(--muted)'}">${online ? '已入座' : '空位'}</span>
      </div>
    `);
  }

  const handicapLine = st.handicapPlan?.enabled
    ? `<div class="handicap-banner">${escapeHtml(st.handicapPlan.description)}</div>`
    : '';

  const spectatorStripHtml =
    st.spectators.length > 0
      ? `<div class="spectator-strip">
           <span class="spectator-strip-label">${ICONS.spectate}<span>观战席 (${st.spectators.length})</span></span>
           <span class="spectator-strip-names">${st.spectators.map((s) => escapeHtml(s.name)).join(' · ')}</span>
         </div>`
      : '';

  const eyebrowBase = `${spec.nameZh} · ${st.playerCount}人 · ${matchTag} · ${tier.shortLabel} (TDF ${st.tableTdf.toFixed(2)}) · ${setupTag}`;
  const eyebrow = isSpectator ? `观战席 · ${eyebrowBase}` : eyebrowBase;

  const desc = isSpectator
    ? `你正在观战席等候，${st.playerCount}位球手全部入座后将自动进入球台观战。`
    : `将房间码或邀请链接发送给好友，${st.playerCount}位球手全部入座后立即开局。`;

  const actionsHtml = isSpectator
    ? `
        <button class="ui-btn ui-btn--primary ui-btn--block" data-act="copy-watch">复制观战链接</button>
        <button class="ui-btn ui-btn--block" data-act="leave-menu">退出观战</button>
      `
    : `
        <button class="ui-btn ui-btn--primary ui-btn--block" data-act="copy-invite">复制邀请链接</button>
        <button class="ui-btn ui-btn--block" data-act="copy-watch">复制观战链接</button>
        <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
      `;

  return `
    <div class="lobby-card">
      <div class="brand-eyebrow">${eyebrow}</div>
      <div class="room-code">${escapeHtml(st.roomCode || '-----')}</div>
      <p class="modal-desc">${desc}</p>
      ${handicapLine}
      <div class="seat-list">${seatRows.join('')}</div>
      ${spectatorStripHtml}
      <div class="modal-actions">${actionsHtml}</div>
    </div>
  `;
}
