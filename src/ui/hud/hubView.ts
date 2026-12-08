import { CIGARETTE_BRANDS } from '../../../shared/cigarettes.ts';
import {
  BREAK_CUE_IDS,
  CHALK_BRAND_IDS,
  CLOTH_STYLE_IDS,
  CUE_TIP_IDS,
  PLAYING_CUE_PHYSICS,
  REST_STYLE_IDS,
  getBreakCue,
  getChalkBrand,
  getClothStyle,
  getCueTip,
  getRestStyle,
} from '../../../shared/equipment.ts';
import { isHonorBadgeVisible } from '../../../shared/etiquette.ts';
import {
  EXAM_IDS,
  GHOST_IDS,
  TROPHY_IDS,
  getExamDef,
  getGhostDef,
  getTrophyDef,
  todayUtcDateKey,
} from '../../../shared/modes.ts';
import type { ExamGrade } from '../../../shared/modes.ts';
import {
  ACHIEVEMENT_TIER_RANK,
  CHALK_REFILL_COST,
  CUE_STYLES,
  FREE_CLUB_STIPEND_FLOOR,
  HAND_ACCESSORIES,
  HAND_GESTURES,
  ROBUSTNESS_ESTABLISHED,
  TIP_RESHAPE_COST,
} from '../../../shared/progression.ts';
import type {
  LeaderboardResponse,
  LeaderboardScope,
  LeaderboardVariant,
  UnlockItemStatus,
} from '../../../shared/progression.ts';
import { NAME_MAX } from '../../../shared/protocol.ts';
import { computeTpa } from '../../../shared/telemetry.ts';
import type { QualityName } from '../../../shared/renderTypes.ts';
import { AI_DISRUPTION_LEVELS } from '../../game/types.ts';
import { formatSportsmanshipBadgeHtml } from '../flukeBanner.ts';
import {
  ACHIEVEMENT_CATEGORY_ZH,
  ACHIEVEMENT_DEF_BY_ID,
  AI_DISRUPTION_LABEL_ZH,
  EXAM_GRADE_BADGE,
  ICONS,
  LEADERBOARD_VARIANTS,
  QUALITY_LABEL_ZH,
  escapeAttr,
  escapeHtml,
  formatSignedFloat,
  renderUnlockProgressHtml,
} from './formatters.ts';
import type { AchFilter, DrawerTab } from './formatters.ts';
import type { HudState } from './types.ts';

export interface AccountRenameViewState {
  readonly renameOpen: boolean;
  readonly renameDraft: string;
  readonly renameError: string;
  readonly renamePending: boolean;
}

export interface LeaderboardViewState {
  readonly data: LeaderboardResponse | null;
  readonly scope: LeaderboardScope;
  readonly variant: LeaderboardVariant;
  readonly loading: boolean;
}

export function renderHubHeaderParts(
  st: HudState,
  hubTab: DrawerTab,
): { userPillHtml: string; ecoStripHtml: string; tabsHtml: string } {
  const user = st.user;
  const unlocks = st.unlocks;

  const userPillHtml = user
    ? `<div class="drawer-user-badge">
         <span>${escapeHtml(user.username)}</span>
         <span class="drawer-user-rating">${user.stats.rating}</span>
         ${formatSportsmanshipBadgeHtml(user.sportsmanship)}
       </div>`
    : '';

  const ecoStripHtml = user
    ? `<div class="hub-eco-left">
         <span>筹码 <strong>${user.economy.chips}</strong></span>
         <span>奖金积分 <strong>${user.economy.orderOfMerit}</strong></span>
         <span>巧粉 <strong>${user.economy.chalkCondition}%</strong></span>
         <span>皮头 <strong>${user.economy.tipHealth}%</strong></span>
       </div>
       <div class="hub-eco-actions">
         <button class="ui-ghost" data-act="refill-chalk">补充巧粉 -${CHALK_REFILL_COST}</button>
         <button class="ui-ghost" data-act="reshape-tip">修整皮头 -${TIP_RESHAPE_COST}</button>
         ${
           user.economy.chips < FREE_CLUB_STIPEND_FLOOR
             ? `<button class="ui-btn ui-btn--sm ui-btn--primary" data-act="claim-stipend">领免费补贴</button>`
             : ''
         }
       </div>`
    : '';

  const tabsHtml = `
    <button class="ui-seg ${hubTab === 'account' ? 'is-active' : ''}" data-hub-tab="account">账号</button>
    <button class="ui-seg ${hubTab === 'armory' ? 'is-active' : ''}" data-hub-tab="armory">球杆包</button>
    <button class="ui-seg ${hubTab === 'achievements' ? 'is-active' : ''}" data-hub-tab="achievements">成就 ${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount}</button>
    <button class="ui-seg ${hubTab === 'trophies' ? 'is-active' : ''}" data-hub-tab="trophies">荣誉</button>
    <button class="ui-seg ${hubTab === 'leaderboard' ? 'is-active' : ''}" data-hub-tab="leaderboard">排行</button>
    <button class="ui-seg ${hubTab === 'settings' ? 'is-active' : ''}" data-hub-tab="settings">设置</button>
  `;

  return { userPillHtml, ecoStripHtml, tabsHtml };
}

function renderShopActionHtml(
  equipped: boolean,
  unlocked: boolean,
  equipAttr: string,
  status: UnlockItemStatus<string> | undefined,
  chips: number,
  loggedIn: boolean,
): string {
  if (equipped) return '<span class="status-badge equipped">已装备</span>';
  if (unlocked) return `<button class="ui-btn ui-btn--primary ui-btn--sm" ${equipAttr}>装备</button>`;
  return status?.shopKey && status.shopPrice !== undefined
    ? `<button class="ui-btn ui-btn--sm shop-buy-btn ${loggedIn && chips >= status.shopPrice ? 'can-afford' : ''}" data-buy-item="${status.shopKey}">购买 (${status.shopPrice} 筹码)</button>`
    : `<button class="ui-btn ui-btn--sm is-locked" ${equipAttr}>${ICONS.lock}<span>未解锁</span></button>`;
}

export function renderAccountTabHtml(st: HudState, rename: AccountRenameViewState): string {
  const user = st.user;
  if (!user) return '';
  const unlocks = st.unlocks;

  const renameBoxHtml = rename.renameOpen
    ? `
      <div class="account-rename-box">
        <div class="account-rename-row">
          <input
            class="text-input"
            data-input="rename-username"
            maxlength="${NAME_MAX}"
            autocomplete="off"
            value="${escapeAttr(rename.renameDraft)}"
            placeholder="输入 1-${NAME_MAX} 位新游戏名"
            ${rename.renamePending ? 'disabled' : ''}
          />
          <button
            type="button"
            class="ui-ghost account-rename-reroll-btn"
            data-act="reroll-rename"
            title="随机一个有梗游戏名"
            ${rename.renamePending ? 'disabled' : ''}
          >
            ${ICONS.replay}<span>随机</span>
          </button>
          <button type="button" class="ui-btn ui-btn--primary ui-btn--sm" data-act="submit-rename" ${rename.renamePending ? 'disabled' : ''}>
            ${rename.renamePending ? '保存中...' : '保存'}
          </button>
          <button type="button" class="ui-ghost ui-btn--sm" data-act="cancel-rename" ${rename.renamePending ? 'disabled' : ''}>取消</button>
        </div>
        <div class="account-rename-hint">改名后保留全部战绩、筹码、装备与成就；下次登录请使用新游戏名</div>
        <div class="login-error ${rename.renameError ? '' : 'hidden'}" data-role="rename-error">${escapeHtml(rename.renameError)}</div>
      </div>
    `
    : '';

  return `
    <div class="account-card">
      <div class="account-profile">
        <div class="account-avatar">${escapeHtml(Array.from(user.username)[0]?.toUpperCase() ?? 'P')}</div>
        <div>
          <div class="account-name-line">
            <span class="account-name">${escapeHtml(user.username)}</span>
            <span class="account-tag">${st.accountOnline ? '云端同步' : '本地缓存'}</span>
            <button type="button" class="ui-ghost account-rename-toggle" data-act="toggle-rename">${rename.renameOpen ? '收起' : '改名'}</button>
          </div>
        </div>
      </div>
      ${renameBoxHtml}
      <div class="account-stats-grid">
        <div class="stat-tile"><span>对战积分</span><strong>${user.stats.rating}</strong></div>
        <div class="stat-tile"><span>体育精神</span><strong>${user.sportsmanship.tier} · ${user.sportsmanship.rating}${isHonorBadgeVisible(user.sportsmanship) ? ' ★' : ''}</strong></div>
        <div class="stat-tile"><span>筹码</span><strong>${user.economy.chips}</strong></div>
        <div class="stat-tile"><span>奖金积分</span><strong>${user.economy.orderOfMerit}</strong></div>
        <div class="stat-tile"><span>胜 / 负</span><strong>${user.stats.wins} / ${user.stats.losses}</strong></div>
        <div class="stat-tile"><span>成就解锁</span><strong>${unlocks.unlockedAchievementCount}/${unlocks.totalAchievementCount}</strong></div>
        <div class="stat-tile"><span>奖杯陈列</span><strong>${user.economy.trophies.length}/${TROPHY_IDS.length}</strong></div>
        <div class="stat-tile"><span>累计进球</span><strong>${user.stats.totalPots}</strong></div>
        <div class="stat-tile"><span>最高单杆</span><strong>${user.stats.bestSnookerBreak}</strong></div>
        <div class="stat-tile"><span>最长连进</span><strong>${user.stats.bestPotStreak}</strong></div>
      </div>
      <div class="account-remember-row">
        <span>下次输入此用户名即可登录</span>
        <button type="button" class="ui-ghost" data-act="copy-username">复制用户名</button>
      </div>
      <button type="button" class="ui-btn ui-btn--danger ui-btn--block" data-act="logout">切换账号</button>
    </div>
  `;
}

export function renderSettingsTabHtml(st: HudState): string {
  const s = st.settings;
  const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
  return `
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>画面与操控</h3>
        <span>实时生效</span>
      </div>
      <div class="setting-row">
        <span>画面画质</span>
        <div class="ui-seg-group setting-quality-group">
          ${(['low', 'medium', 'high', 'ultra'] as QualityName[])
            .map(
              (q) =>
                `<button class="ui-seg ${s.quality === q ? 'is-active' : ''}" data-q="${q}">${QUALITY_LABEL_ZH[q]}</button>`,
            )
            .join('')}
        </div>
      </div>
      <div class="setting-row">
        <span>主音量 (<span data-role="vol-val">${Math.round(s.volume * 100)}</span>%)</span>
        <input type="range" min="0" max="100" value="${Math.round(s.volume * 100)}" data-range="volume" />
      </div>
      <div class="setting-row">
        <span>球厅环境音</span>
        <button class="ui-ghost ${s.ambience ? 'is-active' : ''}" data-act="toggle-ambience">${s.ambience ? '已开启' : '已关闭'}</button>
      </div>
      <div class="setting-row">
        <span>屏蔽对手表情</span>
        <button class="ui-ghost ${s.muteOpponentEmotes ? 'is-active' : ''}" data-act="toggle-mute-emotes">${s.muteOpponentEmotes ? '已开启' : '已关闭'}</button>
      </div>
      <div class="setting-row">
        <span>AI 吐烟干扰</span>
        <div class="ui-seg-group">
          ${AI_DISRUPTION_LEVELS.map(
            (lvl) =>
              `<button class="ui-seg ${s.aiDisruptionLevel === lvl ? 'is-active' : ''}" data-ai-disrupt="${lvl}">${AI_DISRUPTION_LABEL_ZH[lvl]}</button>`,
          ).join('')}
        </div>
      </div>
      <div class="setting-row">
        <span>${touchUi ? '触控灵敏度' : '鼠标灵敏度'} (<span data-role="sens-val">${s.sensitivity.toFixed(1)}</span>x)</span>
        <input type="range" min="4" max="20" value="${Math.round(s.sensitivity * 10)}" data-range="sens" />
      </div>
    </div>
  `;
}

export function renderArmoryTabHtml(st: HudState): string {
  const unlocks = st.unlocks;
  const chips = st.user?.economy.chips ?? 0;
  const loggedIn = Boolean(st.user);

  const cueStatusMap = new Map(unlocks.cues.map((c) => [c.id, c]));
  const breakStatusMap = new Map(unlocks.breakCues.map((c) => [c.id, c]));
  const tipStatusMap = new Map(unlocks.tips.map((c) => [c.id, c]));
  const chalkStatusMap = new Map(unlocks.chalks.map((c) => [c.id, c]));
  const restStatusMap = new Map(unlocks.rests.map((c) => [c.id, c]));
  const clothStatusMap = new Map(unlocks.cloths.map((c) => [c.id, c]));
  const gestureStatusMap = new Map(unlocks.gestures.map((g) => [g.id, g]));
  const accStatusMap = new Map(unlocks.accessories.map((a) => [a.id, a]));
  const cigStatusMap = new Map(unlocks.cigarettes.map((c) => [c.id, c]));

  const cueCards = CUE_STYLES.map((cue) => {
    const status = cueStatusMap.get(cue.id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.cueStyle === cue.id;
    const phys = PLAYING_CUE_PHYSICS[cue.id] ?? PLAYING_CUE_PHYSICS.classic;
    const actionHtml = renderShopActionHtml(equipped, unlocked, `data-equip-cue="${cue.id}"`, status, chips, loggedIn);

    const previewUrl = st.cuePreviews[cue.id];
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="cue-preview">
          ${
            previewUrl
              ? `<img class="cue-preview-img" src="${previewUrl}" alt="${escapeAttr(cue.label)}" draggable="false" />`
              : '<div class="cue-preview-placeholder" aria-hidden="true"></div>'
          }
        </div>
        <div class="armory-head">
          <div>
            <div class="armory-title">${cue.label}</div>
            <div class="armory-sub">${cue.subtitle}</div>
            <div class="phys-badges">
              <span class="phys-pill">杆重 ${phys.cueMass.toFixed(2)}kg</span>
              <span class="phys-pill ${phys.cueEndMass <= 0.004 ? 'accent' : ''}">低偏 ${phys.cueEndMass.toFixed(4)}</span>
            </div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const breakCards = BREAK_CUE_IDS.map((id) => {
    const item = getBreakCue(id);
    const status = breakStatusMap.get(id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.breakCue === id;
    const spdPct = Math.round((item.maxCueSpeedScale - 1) * 100);
    const actionHtml = renderShopActionHtml(equipped, unlocked, `data-equip-break="${id}"`, status, chips, loggedIn);
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="armory-head">
          <div>
            <div class="armory-title"><span class="swatch-dot" style="background:${item.accentHex}"></span>${item.label}</div>
            <div class="armory-sub">${item.subtitle}</div>
            <div class="phys-badges">
              <span class="phys-pill accent">高弹 ${item.eTip.toFixed(2)}</span>
              <span class="phys-pill">冲速 +${spdPct}%</span>
              <span class="phys-pill">偏移 ${item.cueEndMass.toFixed(4)}</span>
            </div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const tipCards = CUE_TIP_IDS.map((id) => {
    const item = getCueTip(id);
    const status = tipStatusMap.get(id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.tipId === id;
    const actionHtml = renderShopActionHtml(equipped, unlocked, `data-equip-tip="${id}"`, status, chips, loggedIn);
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="armory-head">
          <div>
            <div class="armory-title"><span class="swatch-dot" style="background:${item.colorHex}"></span>${item.label}</div>
            <div class="armory-sub">${item.subtitle}</div>
            <div class="phys-badges">
              <span class="phys-pill">弹性 ${formatSignedFloat(item.eTipDelta, 2)}</span>
              <span class="phys-pill accent">抓球 ${formatSignedFloat(item.muTipDelta, 2)}</span>
              ${item.endMassFactor < 1 ? `<span class="phys-pill accent">低偏 -${Math.round((1 - item.endMassFactor) * 100)}%</span>` : ''}
            </div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const chalkCards = CHALK_BRAND_IDS.map((id) => {
    const item = getChalkBrand(id);
    const status = chalkStatusMap.get(id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.chalkId === id;
    const actionHtml = renderShopActionHtml(equipped, unlocked, `data-equip-chalk="${id}"`, status, chips, loggedIn);
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="armory-head">
          <div>
            <div class="armory-title"><span class="swatch-dot square" style="background:${item.colorHex}"></span>${item.label}</div>
            <div class="armory-sub">${item.subtitle}</div>
            <div class="phys-badges">
              <span class="phys-pill accent">抓球 +${item.muTipDelta.toFixed(3)}</span>
            </div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const restCards = REST_STYLE_IDS.map((id) => {
    const item = getRestStyle(id);
    const status = restStatusMap.get(id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.restStyle === id;
    const actionHtml = renderShopActionHtml(equipped, unlocked, `data-equip-rest="${id}"`, status, chips, loggedIn);
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="armory-head">
          <div>
            <div class="armory-title"><span class="swatch-dot" style="background:${item.accentHex}"></span>${item.label}</div>
            <div class="armory-sub">${item.subtitle}</div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const clothCards = CLOTH_STYLE_IDS.map((id) => {
    const item = getClothStyle(id);
    const status = clothStatusMap.get(id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.clothStyle === id;
    const actionHtml = renderShopActionHtml(equipped, unlocked, `data-equip-cloth="${id}"`, status, chips, loggedIn);
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="cloth-swatch-bar" style="background:${item.previewHex}"></div>
        <div class="armory-head">
          <div>
            <div class="armory-title">${item.label}</div>
            <div class="armory-sub">${item.subtitle}</div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const gestureCards = HAND_GESTURES.map((gesture) => {
    const status = gestureStatusMap.get(gesture.id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.handGesture === gesture.id;
    const actionHtml = renderShopActionHtml(
      equipped,
      unlocked,
      `data-equip-gesture="${gesture.id}"`,
      status,
      chips,
      loggedIn,
    );
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="armory-head">
          <div>
            <div class="armory-title"><span class="armory-tag">${gesture.shortLabel}</span>${gesture.label}</div>
            <div class="armory-sub">${gesture.subtitle}</div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const accCards = HAND_ACCESSORIES.map((acc) => {
    const status = accStatusMap.get(acc.id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.bridgeAccessory === acc.id;
    const actionHtml = renderShopActionHtml(
      equipped,
      unlocked,
      `data-equip-accessory="${acc.id}"`,
      status,
      chips,
      loggedIn,
    );
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="armory-head">
          <div>
            <div class="armory-title"><span class="armory-tag">${acc.shortLabel}</span>${acc.label}</div>
            <div class="armory-sub">${acc.subtitle}</div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const cigCards = CIGARETTE_BRANDS.map((cig) => {
    const status = cigStatusMap.get(cig.id);
    const unlocked = Boolean(status?.unlocked);
    const equipped = st.settings.cigaretteId === cig.id;
    const actionHtml = renderShopActionHtml(
      equipped,
      unlocked,
      `data-equip-cigarette="${cig.id}"`,
      status,
      chips,
      loggedIn,
    );
    const filterHex = `#${cig.filterColor.toString(16).padStart(6, '0')}`;
    const bandHex = `#${cig.bandColor.toString(16).padStart(6, '0')}`;
    const paperHex = `#${cig.paperColor.toString(16).padStart(6, '0')}`;
    return `
      <div class="armory-card ${equipped ? 'equipped' : ''} ${unlocked ? '' : 'locked'}">
        <div class="cig-swatch" aria-hidden="true">
          <span class="cig-swatch-stick">
            <span class="cig-filter" style="background:${filterHex}"></span>
            <span class="cig-band" style="background:${bandHex}"></span>
            <span class="cig-paper" style="background:${paperHex};width:34px"></span>
            <span class="cig-ember"></span>
          </span>
          <span class="cig-smoke-badge" style="border-color:${cig.smoke.primaryHex};color:${cig.smoke.primaryHex}">${cig.smoke.styleLabelZh}</span>
        </div>
        <div class="armory-head">
          <div>
            <div class="armory-title"><span class="armory-tag">耐抽 ${cig.puffsPerFrame} 口</span>${cig.label}</div>
            <div class="armory-sub">${cig.subtitle}</div>
          </div>
          ${actionHtml}
        </div>
        ${!unlocked && status ? renderUnlockProgressHtml(status) : ''}
      </div>
    `;
  }).join('');

  const countUnlocked = (arr: readonly { unlocked: boolean }[]) => arr.filter((x) => x.unlocked).length;

  return `
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>香烟藏品 (Cigarettes · 耐抽口数与烟雾风格各异，仅限奖励解锁)</h3>
        <span>已解锁 ${countUnlocked(unlocks.cigarettes)} / ${CIGARETTE_BRANDS.length}</span>
      </div>
      <div class="armory-grid">${cigCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>主战球杆 (Playing Cue)</h3>
        <span>已解锁 ${countUnlocked(unlocks.cues)} / ${CUE_STYLES.length}</span>
      </div>
      <div class="armory-grid">${cueCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>冲球杆 (Break Cue · 开放球包生效)</h3>
        <span>已解锁 ${countUnlocked(unlocks.breakCues)} / ${BREAK_CUE_IDS.length}</span>
      </div>
      <div class="armory-grid">${breakCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>球杆皮头 (Cue Tip · 物理微调)</h3>
        <span>已解锁 ${countUnlocked(unlocks.tips)} / ${CUE_TIP_IDS.length}</span>
      </div>
      <div class="armory-grid">${tipCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>巧克品牌 (Chalk · 3D台边与粉尘实时变色)</h3>
        <span>已解锁 ${countUnlocked(unlocks.chalks)} / ${CHALK_BRAND_IDS.length}</span>
      </div>
      <div class="armory-grid">${chalkCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>架杆器外观 (Rest Style)</h3>
        <span>已解锁 ${countUnlocked(unlocks.rests)} / ${REST_STYLE_IDS.length}</span>
      </div>
      <div class="armory-grid">${restCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>球厅台呢主题 (Cloth Theme)</h3>
        <span>已解锁 ${countUnlocked(unlocks.cloths)} / ${CLOTH_STYLE_IDS.length}</span>
      </div>
      <div class="armory-grid">${clothCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>架杆手势</h3>
        <span>已解锁 ${countUnlocked(unlocks.gestures)} / ${HAND_GESTURES.length}</span>
      </div>
      <div class="armory-grid">${gestureCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>手部配饰</h3>
        <span>已解锁 ${countUnlocked(unlocks.accessories)} / ${HAND_ACCESSORIES.length}</span>
      </div>
      <div class="armory-grid">${accCards}</div>
    </div>
  `;
}

export function renderAchievementsTabHtml(st: HudState, achFilter: AchFilter): string {
  const unlocks = st.unlocks;
  const pct =
    unlocks.totalAchievementCount > 0
      ? Math.round((unlocks.unlockedAchievementCount / unlocks.totalAchievementCount) * 100)
      : 0;
  const stats = st.user?.stats;
  const eco = st.user?.economy;
  const careerTpa = stats ? computeTpa(stats.tpaMade, stats.tpaErrors) : 0;
  const potRate = stats && stats.totalShots > 0 ? Math.round((stats.totalPots / stats.totalShots) * 100) : 0;

  const careerHtml =
    stats && eco
      ? `<div class="career-strip">
           <span>生涯 TPA <strong>${careerTpa > 0 ? careerTpa.toFixed(3) : '—'}</strong></span>
           <span>进袋率 <strong>${stats.totalShots > 0 ? `${potRate}%` : '—'}</strong></span>
           <span>最高单杆 <strong>${stats.bestSnookerBreak}</strong></span>
           <span>大金 / 小金 <strong>${stats.bigGolds} / ${stats.smallGolds}</strong></span>
           <span>长台 <strong>${stats.longPotsMade}/${stats.longPotAttempts}</strong></span>
           <span>奖杯 <strong>${eco.trophies.length}/${TROPHY_IDS.length}</strong></span>
         </div>`
      : '';

  const filters: readonly (readonly [AchFilter, string])[] = [
    ['all', '全部'],
    ['technique', '单杆技巧'],
    ['specialty', '玩法专精'],
    ['comeback', '残局逆转'],
    ['exam', '考级认证'],
    ['tour', '巡回赛荣誉'],
  ];
  const filterBarHtml = `
    <div class="ach-filter-bar">
      ${filters
        .map(
          ([cat, label]) =>
            `<button class="mini-btn ${achFilter === cat ? 'btn-primary' : ''}" data-ach-cat="${cat}">${label}</button>`,
        )
        .join('')}
    </div>
  `;

  const visibleAchievements =
    achFilter === 'all' ? unlocks.achievements : unlocks.achievements.filter((a) => a.category === achFilter);

  const cardsHtml = visibleAchievements
    .map((ach) => {
      const def = ACHIEVEMENT_DEF_BY_ID.get(ach.id);
      const rank = ACHIEVEMENT_TIER_RANK[ach.tier];
      const achPct =
        ach.tier === 'gold' ? 100 : ach.target > 0 ? Math.min(100, Math.round((ach.current / ach.target) * 100)) : 0;
      const pipsHtml = def?.singleTier
        ? `<span class="tier-pips"><i class="tier-pip gold ${rank >= 3 ? 'lit' : ''}" title="金星成就"></i></span>`
        : `<span class="tier-pips">
             <i class="tier-pip bronze ${rank >= 1 ? 'lit' : ''}" title="铜级"></i>
             <i class="tier-pip silver ${rank >= 2 ? 'lit' : ''}" title="银级"></i>
             <i class="tier-pip gold ${rank >= 3 ? 'lit' : ''}" title="金级"></i>
           </span>`;
      const rewardChip = def
        ? def.singleTier
          ? def.rewardChips[2]
          : rank < 3
            ? def.rewardChips[rank]
            : def.rewardChips[2]
        : 0;
      const rewardTag =
        rewardChip > 0 ? `<span class="ach-reward">${rank >= 3 ? '满级奖励' : `+${rewardChip} 筹码`}</span>` : '';

      return `
        <div class="ach-card ${ach.unlocked ? 'unlocked' : ''} tier-${ach.tier}">
          <div class="ach-top">
            <span class="ach-cat cat-${ach.category}">${ACHIEVEMENT_CATEGORY_ZH[ach.category]}</span>
            <div class="ach-top-right">
              ${pipsHtml}
              ${
                ach.tier === 'gold'
                  ? '<span class="ach-stamp">满级</span>'
                  : `<span class="ach-count">${ach.current} / ${ach.target}</span>`
              }
            </div>
          </div>
          <div class="ach-title-row">
            <span class="ach-title">${ach.title}</span>
            ${rewardTag}
          </div>
          <div class="ach-desc">${ach.description}</div>
          <div class="progress-track">
            <div class="progress-fill ${ach.tier === 'gold' ? 'complete' : ''}" style="width:${achPct}%"></div>
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="ach-summary">
      <div class="ach-summary-head">
        <div>
          <span class="ach-summary-label">成就完成度</span>
          <strong class="ach-summary-val">${unlocks.unlockedAchievementCount} / ${unlocks.totalAchievementCount}</strong>
        </div>
        <span class="ach-summary-pct">${pct}%</span>
      </div>
      <div class="progress-track lg">
        <div class="progress-fill complete" style="width:${pct}%"></div>
      </div>
      ${careerHtml}
    </div>
    ${filterBarHtml}
    <div class="ach-grid">${cardsHtml}</div>
  `;
}

export function renderTrophiesTabHtml(st: HudState): string {
  const user = st.user;
  const eco = user?.economy;
  const stats = user?.stats;
  const trophiesEarned = new Set(eco?.trophies ?? []);

  const trophyCards = TROPHY_IDS.map((tid) => {
    const def = getTrophyDef(tid);
    const earned = trophiesEarned.has(tid);
    return `
      <div class="trophy-card ${earned ? 'earned' : 'locked'}" style="--trophy-c:${def.accentHex}">
        <div class="trophy-crest">${earned ? '🏆' : '◇'}</div>
        <div class="trophy-info">
          <div class="trophy-title">${def.title}</div>
          <div class="trophy-sub">${def.subtitle}</div>
        </div>
        <span class="status-badge ${earned ? 'equipped' : 'muted'}">${earned ? '已陈列' : '未获得'}</span>
      </div>
    `;
  }).join('');

  const examCards = EXAM_IDS.map((eid) => {
    const def = getExamDef(eid);
    const rec = eco?.examBest[eid];
    const grade: ExamGrade = rec?.bestGrade ?? 'none';
    const badge = EXAM_GRADE_BADGE[grade];
    return `
      <div class="trophy-exam-card ${grade !== 'none' ? 'passed' : ''}">
        <div class="trophy-exam-head">
          <span class="trophy-exam-title">${def.title}</span>
          <span class="grade-badge ${badge.cls}">${badge.label}</span>
        </div>
        <div class="trophy-exam-meta">
          <span>最高分 <strong>${rec?.bestScore ?? 0}</strong>/100</span>
          <span>参加 ${rec?.attempts ?? 0} 次</span>
          <button class="mini-btn" data-start-exam="${eid}">去考级</button>
        </div>
      </div>
    `;
  }).join('');

  const todayKey = todayUtcDateKey();
  const todayRec = eco?.dailyHistory[todayKey];
  const ghostBreakdown = GHOST_IDS.map((gid) => {
    const g = getGhostDef(gid);
    const wins = eco?.ghostWinsById[gid] ?? 0;
    return `<span>${g.shortLabel} <strong>${wins}胜</strong></span>`;
  }).join('');

  return `
    <div class="diegetic-note">
      已解锁球杆、单杆破百/大金铭牌、PAT/BU 考级证书与巡回赛奖杯会实时陈列在 3D 球厅墙面与奖杯柜中，切至「环视 [1]」视角即可近距离欣赏。
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>巡回赛冠军奖杯墙</h3>
        <span>已获 ${trophiesEarned.size} / ${TROPHY_IDS.length} · 奖金积分 ${eco?.orderOfMerit ?? 0}</span>
      </div>
      <div class="trophy-grid">${trophyCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>PAT / BU 考级认证档案</h3>
        <span>6 项认证</span>
      </div>
      <div class="trophy-exam-grid">${examCards}</div>
    </div>
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>幽灵赛 &amp; 每日残局记录</h3>
        <span>幽灵总胜 ${stats?.ghostWins ?? 0} · 每日通关 ${stats?.dailyClears ?? 0}</span>
      </div>
      <div class="records-card">
        <div class="records-row">
          <span class="records-label">幽灵赛战绩</span>
          <div class="records-vals">
            <span>最高连清 <strong>${stats?.bestGhostStreak ?? 0}</strong></span>
            ${ghostBreakdown}
          </div>
        </div>
        <div class="records-row">
          <span class="records-label">今日残局 (${todayKey})</span>
          <div class="records-vals">
            ${
              todayRec?.cleared
                ? `<span class="grade-badge ${EXAM_GRADE_BADGE[todayRec.grade].cls}">${EXAM_GRADE_BADGE[todayRec.grade].label} · ${todayRec.shotsTaken} 杆通关</span>`
                : '<span>尚未通关今日残局</span>'
            }
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderLeaderboardTabHtml(st: HudState, lb: LeaderboardViewState): string {
  const { data, scope, variant, loading } = lb;
  const viewerKey = st.user?.key ?? null;

  const toolbarHtml = `
    <div class="lb-toolbar">
      <div class="ui-seg-group lb-scopes">
        <button class="ui-seg ${scope === 'all' ? 'is-active' : ''}" data-lb-scope="all">综合榜</button>
        <button class="ui-seg ${scope === 'online' ? 'is-active' : ''}" data-lb-scope="online">联机榜</button>
        <button class="ui-seg ${scope === 'ai' ? 'is-active' : ''}" data-lb-scope="ai">人机榜</button>
      </div>
      <div class="lb-toolbar-right">
        ${data ? `<span class="lb-total">共 ${data.totalPlayers} 位</span>` : ''}
        <button class="ui-ghost" data-act="refresh-lb" ${loading ? 'disabled' : ''}>${loading ? '加载中' : '刷新'}</button>
      </div>
    </div>
    <div class="lb-variants">
      ${LEADERBOARD_VARIANTS.map(
        ([v, label]) =>
          `<button class="mini-btn ${variant === v ? 'btn-primary' : ''}" data-lb-variant="${v}">${label}</button>`,
      ).join('')}
    </div>
  `;

  let viewerBannerHtml = '';
  if (st.user && data) {
    if (data.viewer) {
      const v = data.viewer;
      const estBadge = v.established
        ? '<span class="est-badge established">已定级</span>'
        : `<span class="est-badge provisional">定级中 ${v.robustness}/${ROBUSTNESS_ESTABLISHED}</span>`;
      viewerBannerHtml = `
        <div class="lb-viewer-banner">
          <span class="rank-badge ${v.rank <= 3 ? `rank-${v.rank}` : ''}">#${v.rank}</span>
          <strong class="lb-viewer-name">${escapeHtml(v.username)}</strong>
          ${estBadge}
          <span>积分 <strong>${v.rating}</strong></span>
          <span>${v.wins}胜 ${v.losses}负</span>
          <span>TPA <strong>${v.tpa > 0 ? v.tpa.toFixed(3) : '—'}</strong></span>
          <span>奖杯 <strong>${v.trophyCount}</strong></span>
        </div>
      `;
    } else {
      viewerBannerHtml = `
        <div class="lb-viewer-banner unranked">
          <span>当前账号 <strong>${escapeHtml(st.user.username)}</strong> 暂无该榜单对战记录，完成 1 场对应玩法对战即可上榜</span>
        </div>
      `;
    }
  }

  if (loading && !data) {
    return `${toolbarHtml}<div class="lb-empty">正在读取最新排行榜...</div>`;
  }

  if (!data || data.entries.length === 0) {
    return `
      ${toolbarHtml}
      ${viewerBannerHtml}
      <div class="lb-empty">暂无对战上榜记录，完成一场人机、巡回赛或联机对战即可登榜。</div>
    `;
  }

  const rowsHtml = data.entries
    .map((entry) => {
      const isMe = viewerKey !== null && entry.key === viewerKey;
      const rankCls = entry.rank <= 3 ? `rank-${entry.rank}` : '';
      const estBadge = entry.established
        ? '<span class="est-badge established">已定级</span>'
        : `<span class="est-badge provisional">定级中 ${entry.robustness}/${ROBUSTNESS_ESTABLISHED}</span>`;
      return `
        <tr class="${isMe ? 'is-viewer' : ''}">
          <td><span class="rank-badge ${rankCls}">${entry.rank}</span></td>
          <td class="lb-name-cell">
            <span>${escapeHtml(entry.username)}</span>
            ${isMe ? '<span class="me-tag">我</span>' : ''}
            ${estBadge}
          </td>
          <td class="lb-rating">${entry.rating}</td>
          <td>${entry.wins} / ${entry.losses} (${Math.round(entry.winRate * 100)}%)</td>
          <td>${entry.tpa > 0 ? entry.tpa.toFixed(3) : '—'}</td>
          <td>🏆 ${entry.trophyCount}</td>
          <td>${entry.bestSnookerBreak} / ${entry.bestPotStreak}</td>
        </tr>
      `;
    })
    .join('');

  return `
    ${toolbarHtml}
    ${viewerBannerHtml}
    <div class="lb-table-wrap">
      <table class="lb-table">
        <thead>
          <tr>
            <th>排名</th>
            <th>球手 / 定级</th>
            <th>积分</th>
            <th>战绩</th>
            <th>TPA</th>
            <th>奖杯</th>
            <th>单杆 / 连进</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}
