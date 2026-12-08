import { isEmoteId } from '../../shared/avatar.ts';
import { isCigaretteBrandId } from '../../shared/cigarettes.ts';
import { PHYS } from '../../shared/constants.ts';
import {
  isBreakCueId,
  isChalkBrandId,
  isClothStyleId,
  isCueTipId,
  isRestStyleId,
  isSetupMode,
  isTableTierId,
} from '../../shared/equipment.ts';
import type { SetupMode, TableTierId } from '../../shared/equipment.ts';
import {
  EXAM_IDS,
  createDailyChallenge,
  isExamId,
  isGhostId,
  isTourEventId,
  todayUtcDateKey,
} from '../../shared/modes.ts';
import type { DailyChallengeSpec, GhostId } from '../../shared/modes.ts';
import { isCueStyleId, isHandAccessoryId, isHandGestureId, parseLeaderboardVariant } from '../../shared/progression.ts';
import type { LeaderboardResponse, LeaderboardScope, LeaderboardVariant } from '../../shared/progression.ts';
import {
  DEFAULT_SHOT_CLOCK_SEC,
  SHOT_CLOCK_URGENT_SEC,
  SHOT_CLOCK_WARNING_SEC,
  isShotClockSec,
} from '../../shared/shotClock.ts';
import type { ShotClockSec } from '../../shared/shotClock.ts';
import { getVariant } from '../../shared/variants.ts';
import type { GameVariant } from '../../shared/variants.ts';
import type { QualityName } from '../../shared/renderTypes.ts';
import type { UnlockNotice } from '../game/account.ts';
import type { FlukePromptView } from '../game/flukeApology.ts';
import { VirtualJoystickController, computePowerPullState } from '../game/touchInput.ts';
import { isAiDisruptionLevel } from '../game/types.ts';
import type { AiDifficulty, Callout, PracticeDrill, Settings, TableStance } from '../game/types.ts';
import { mountFlukeBanner } from './flukeBanner.ts';
import type { FlukeBannerController } from './flukeBanner.ts';
import {
  DRAWER_SHELL_HTML,
  UNLOCK_KIND_META,
  drillsForVariant,
  isChaseVariant,
  isDrawerTab,
} from './hud/formatters.ts';
import type { AchFilter, ChaseVariant, DrawerTab, MenuTab } from './hud/formatters.ts';
import {
  renderAccountTabHtml,
  renderAchievementsTabHtml,
  renderArmoryTabHtml,
  renderHubHeaderParts,
  renderLeaderboardTabHtml,
  renderSettingsTabHtml,
  renderTrophiesTabHtml,
} from './hud/hubView.ts';
import {
  renderAuthGateLoginHtml,
  renderAuthGateRestoringHtml,
  renderLobbyHtml,
  renderMenuHtml,
} from './hud/menuView.ts';
import {
  buildHudRootShellHtml,
  renderCardHudParts,
  renderDecideModalHtml,
  renderFrameOverModalHtml,
  renderHelpPopoverHtml,
  renderPauseModalHtml,
} from './hud/overlayViews.ts';
import { queryHudNodes, renderTableHudNodes } from './hud/tableHudView.ts';
import type { HudNodes } from './hud/tableHudView.ts';
import type { HudActions, HudState } from './hud/types.ts';

export type { HudActions, HudState };

export class Hud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;

  private selectedVariant: GameVariant = 'snooker';
  private selectedPlayers = 2;
  private lastChaseVariant: ChaseVariant = 'chase9';
  private lastChasePlayers = 2;
  private menuTab: MenuTab = 'ai';
  private selectedBestOf = 3;
  private selectedDiff: AiDifficulty = 'county';
  private selectedDrill: PracticeDrill = 'standard';
  private selectedTableTier: TableTierId = 'club';
  private selectedSetupMode: SetupMode = 'fixed';
  private selectedShotClockSec: ShotClockSec = DEFAULT_SHOT_CLOCK_SEC;
  private onlineHandicap = false;
  private selectedGhostId: GhostId = 'ghost9';
  private selectedGhostRace = 5;
  private joinCode = '';
  private preferWatch = false;

  private readonly menuEl: HTMLElement;
  private readonly lobbyEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly helpEl: HTMLElement;
  private readonly pauseEl: HTMLElement;
  private readonly decideEl: HTMLElement;
  private readonly overEl: HTMLElement;
  private readonly hubEl: HTMLElement;
  private readonly authGateEl: HTMLElement;
  private readonly unlockStackEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly flukeBanner: FlukeBannerController;
  private readonly nodes: HudNodes;

  private hubTab: DrawerTab | null = null;
  private lastRenderedHubTab: DrawerTab | null = null;
  private lastHubBodyKey = '';
  private achFilter: AchFilter = 'all';
  private helpOpen = false;
  private lastHelpKey = '';
  private lastCardHudKey = '';
  private leaderboardScope: LeaderboardScope = 'all';
  private leaderboardVariant: LeaderboardVariant = 'all';
  private leaderboardData: LeaderboardResponse | null = null;
  private leaderboardLoading = false;
  private leaderboardReqSeq = 0;
  private cachedDailySpec: DailyChallengeSpec | null = null;
  private lastSuggestedUsername = '';
  private lastAuthGateKey = '';
  private loginDraft = '';
  private loginError = '';
  private loginPending = false;
  private renameOpen = false;
  private renameDraft = '';
  private renameError = '';
  private renamePending = false;
  private lastState: HudState | null = null;

  private calloutTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private spinDragging = false;
  private spinPointerId: number | null = null;
  private spinExpanded = false;
  private readonly walkStick = new VirtualJoystickController();
  private walkStickRadius = 44;
  private powerDragging = false;
  private powerPointerId: number | null = null;
  private powerStartX = 0;
  private powerStartY = 0;
  private powerFrac = 0;
  private powerCancelZone = false;
  private holdDelayTimer: ReturnType<typeof setTimeout> | null = null;
  private holdRepeatTimer: ReturnType<typeof setInterval> | null = null;
  private holdPointerId: number | null = null;
  private holdAction: string | null = null;
  private holdFired = false;
  private suppressHoldClickAct: string | null = null;
  private suppressHoldClickUntil = 0;
  private lastRoomKey = '';
  private lastPauseKey = '';
  private lastShotClockKey = '';
  private currentAmbience = true;
  private currentMuteOpponentEmotes = false;
  private stanceMidMode: 'down' | 'broadcast' = 'down';
  private readonly htmlCache = new WeakMap<HTMLElement, string>();

  constructor(root: HTMLElement, actions: HudActions, initialJoinCode: string, initialPreferWatch = false) {
    this.root = root;
    this.actions = actions;
    this.joinCode = initialJoinCode;
    this.preferWatch = initialPreferWatch;
    if (initialJoinCode) this.menuTab = 'online';

    this.root.innerHTML = buildHudRootShellHtml();

    this.menuEl = this.q('[data-role="menu"]');
    this.lobbyEl = this.q('[data-role="lobby"]');
    this.hudEl = this.q('[data-role="hud"]');
    this.helpEl = this.q('[data-role="help-popover"]');
    this.pauseEl = this.q('[data-role="pause"]');
    this.decideEl = this.q('[data-role="decide"]');
    this.overEl = this.q('[data-role="over"]');
    this.hubEl = this.q('[data-role="hub"]');
    this.authGateEl = this.q('[data-role="auth-gate"]');
    this.unlockStackEl = this.q('[data-role="unlock-stack"]');
    this.toastEl = this.q('[data-role="toast"]');

    this.nodes = queryHudNodes(this.root);

    this.bindSpinPad();
    this.bindPowerBar();
    this.bindWalkPad();
    this.bindGlobalClicks();
    this.flukeBanner = mountFlukeBanner(this.root, () => this.actions.onTriggerEmote('apologize'));
  }

  syncFlukePrompt(view: FlukePromptView | null): void {
    this.flukeBanner.update(view);
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing HUD element: ${sel}`);
    return el;
  }

  private setHtml(el: HTMLElement, html: string): void {
    if (this.htmlCache.get(el) === html) return;
    this.htmlCache.set(el, html);
    el.innerHTML = html;
  }

  private getTodayDailySpec(): DailyChallengeSpec {
    const key = todayUtcDateKey();
    if (!this.cachedDailySpec || this.cachedDailySpec.dateKey !== key) {
      this.cachedDailySpec = createDailyChallenge(key);
    }
    return this.cachedDailySpec;
  }

  showCallout(c: Callout, durationMs = 2400): void {
    this.nodes.calloutTitle.textContent = c.title;
    this.nodes.calloutSub.textContent = c.subtitle;
    this.nodes.callout.dataset.tone = c.tone;
    this.nodes.callout.classList.add('is-visible');
    this.nodes.bannerLane.classList.add('has-callout');
    if (this.calloutTimer !== null) clearTimeout(this.calloutTimer);
    this.calloutTimer = setTimeout(() => {
      this.nodes.callout.classList.remove('is-visible');
      this.nodes.bannerLane.classList.remove('has-callout');
    }, durationMs);
  }

  showToast(text: string, durationMs = 2200): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, durationMs);
  }

  showUnlockNotice(notice: UnlockNotice): void {
    const meta = UNLOCK_KIND_META[notice.kind];
    const toast = document.createElement('div');
    toast.className = `unlock-toast kind-${notice.kind}`;

    const eyebrow = document.createElement('div');
    eyebrow.className = 'unlock-eyebrow';
    eyebrow.textContent = meta.eyebrow;

    const title = document.createElement('div');
    title.className = 'unlock-title';
    title.textContent = notice.title;

    const sub = document.createElement('div');
    sub.className = 'unlock-sub';
    sub.textContent = notice.subtitle;

    toast.append(eyebrow, title, sub);
    this.unlockStackEl.appendChild(toast);

    while (this.unlockStackEl.childElementCount > 4) {
      this.unlockStackEl.firstElementChild?.remove();
    }

    requestAnimationFrame(() => {
      toast.classList.add('show');
    });

    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 320);
    }, 3600);
  }

  isHubOpen(): boolean {
    return this.hubTab !== null || this.helpOpen;
  }

  isArmoryOpen(): boolean {
    return this.hubTab === 'armory';
  }

  closeHub(): void {
    if (this.hubTab !== null) {
      this.hubTab = null;
      this.lastRenderedHubTab = null;
      this.lastHubBodyKey = '';
      this.renameOpen = false;
      this.renameDraft = '';
      this.renameError = '';
      this.hubEl.classList.add('hidden');
      this.setHtml(this.hubEl, '');
    }
    if (this.helpOpen) {
      this.closeHelp();
    }
  }

  private closeHelp(): void {
    if (!this.helpOpen) return;
    this.helpOpen = false;
    this.lastHelpKey = '';
    this.helpEl.classList.add('hidden');
    this.nodes.btnHelp.classList.remove('is-active');
    if (document.activeElement === this.nodes.btnHelp) {
      this.nodes.btnHelp.blur();
    }
  }

  private toggleHelp(): void {
    if (this.helpOpen) {
      this.closeHelp();
      return;
    }
    if (this.hubTab !== null) {
      this.hubTab = null;
      this.lastRenderedHubTab = null;
      this.lastHubBodyKey = '';
      this.hubEl.classList.add('hidden');
      this.setHtml(this.hubEl, '');
    }
    this.spinExpanded = false;
    this.nodes.spin.classList.remove('is-expanded');
    this.helpOpen = true;
    this.nodes.btnHelp.classList.add('is-active');
    if (this.lastState) {
      this.renderHelpPopover(this.lastState);
    }
  }

  private openHub(tab: DrawerTab): void {
    this.closeHelp();
    if (tab !== 'account') {
      this.renameOpen = false;
      this.renameDraft = '';
      this.renameError = '';
    }
    this.hubTab = tab;
    if (tab === 'leaderboard') {
      void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
    }
    if (tab === 'armory') {
      this.actions.onOpenArmory?.();
    }
    if (this.lastState && this.lastRenderedHubTab !== tab) {
      this.renderHubModal(this.lastState);
    }
  }

  private async loadLeaderboard(
    scope: LeaderboardScope,
    variant: LeaderboardVariant = this.leaderboardVariant,
  ): Promise<void> {
    this.leaderboardScope = scope;
    this.leaderboardVariant = variant;
    this.leaderboardLoading = true;
    const reqId = ++this.leaderboardReqSeq;
    if (this.lastState && this.hubTab === 'leaderboard') {
      this.renderHubModal(this.lastState);
    }
    try {
      const data = await this.actions.onFetchLeaderboard(scope, variant);
      if (reqId !== this.leaderboardReqSeq) return;
      this.leaderboardData = data;
    } finally {
      if (reqId === this.leaderboardReqSeq) {
        this.leaderboardLoading = false;
        if (this.lastState && this.hubTab === 'leaderboard') {
          this.renderHubModal(this.lastState);
        }
      }
    }
  }

  private async submitLogin(rawUsername: string): Promise<void> {
    if (this.loginPending) return;
    this.loginPending = true;
    this.loginError = '';
    const submitBtn = this.authGateEl.querySelector<HTMLButtonElement>('button[data-act="login"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '登录中...';
    }
    try {
      const res = await this.actions.onLogin(rawUsername);
      if (res.ok) {
        this.loginDraft = '';
        this.loginError = '';
        const name = this.lastState?.user?.username ?? rawUsername.trim();
        this.showToast(`欢迎进入球厅 · ${name}`, 2000);
        if (this.hubTab === 'leaderboard') {
          void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
        }
      } else {
        this.loginError = res.error;
        const errEl = this.authGateEl.querySelector<HTMLElement>('[data-role="login-error"]');
        if (errEl) {
          errEl.textContent = res.error;
          errEl.classList.remove('hidden');
        }
      }
    } finally {
      this.loginPending = false;
      const btn = this.authGateEl.querySelector<HTMLButtonElement>('button[data-act="login"]');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '登录进入球厅';
      }
    }
  }

  private openRenameEditor(): void {
    if (this.renamePending) return;
    this.renameOpen = true;
    this.renameDraft = this.lastState?.user?.username ?? '';
    this.renameError = '';
    if (this.lastState && this.hubTab === 'account') {
      this.renderHubModal(this.lastState);
      const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
      if (input) {
        input.value = this.renameDraft;
        input.focus();
        input.select();
      }
    }
  }

  private closeRenameEditor(): void {
    if (this.renamePending) return;
    this.renameOpen = false;
    this.renameDraft = '';
    this.renameError = '';
    if (this.lastState && this.hubTab === 'account') {
      this.renderHubModal(this.lastState);
    }
  }

  private async submitRename(rawUsername: string): Promise<void> {
    if (this.renamePending) return;
    this.renamePending = true;
    this.renameDraft = rawUsername;
    this.renameError = '';
    if (this.lastState && this.hubTab === 'account') {
      this.renderHubModal(this.lastState);
    }
    try {
      const res = await this.actions.onRenameUsername(rawUsername);
      if (res.ok) {
        this.renameOpen = false;
        this.renameDraft = '';
        this.renameError = '';
        this.leaderboardData = null;
        this.showToast(`游戏名已修改为 ${res.username}`, 2200);
      } else {
        this.renameOpen = true;
        this.renameError = res.error;
        const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
        if (errEl) {
          errEl.textContent = res.error;
          errEl.classList.remove('hidden');
        }
      }
    } finally {
      this.renamePending = false;
      if (this.lastState && this.hubTab === 'account') {
        this.renderHubModal(this.lastState);
        if (this.renameOpen) {
          const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
          if (input) {
            input.value = this.renameDraft;
            input.focus();
          }
          const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
          if (errEl && this.renameError) {
            errEl.textContent = this.renameError;
            errEl.classList.remove('hidden');
          }
        }
      }
    }
  }

  render(st: HudState): void {
    this.lastState = st;
    this.syncSettingsMirror(st.settings);

    if (st.authState.status !== 'authenticated') {
      this.spinExpanded = false;
      this.resetWalkStick();
      this.stopHoldRepeat();
      this.closeHub();
      this.menuEl.classList.add('hidden');
      if (this.menuEl.childElementCount > 0) {
        this.menuEl.innerHTML = '';
        this.lastRoomKey = '';
      }
      this.lobbyEl.classList.add('hidden');
      this.setHtml(this.lobbyEl, '');
      this.hudEl.classList.add('hidden');
      this.hudEl.dataset.declutter = 'none';
      this.pauseEl.classList.add('hidden');
      if (this.pauseEl.childElementCount > 0) {
        this.pauseEl.innerHTML = '';
        this.lastPauseKey = '';
      }
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      this.syncFlukePrompt(null);
      this.authGateEl.classList.remove('hidden');
      this.renderAuthGate(st);
      return;
    }

    this.authGateEl.classList.add('hidden');
    this.setHtml(this.authGateEl, '');
    this.lastAuthGateKey = '';
    this.lastSuggestedUsername = '';
    this.loginDraft = '';
    this.loginError = '';

    if (st.screen !== 'table' || st.paused || st.phase.kind !== 'aim' || st.drawing) {
      this.spinExpanded = false;
    }
    if (st.screen !== 'table' || st.paused) {
      this.closeHelp();
    }
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const powerActive =
      st.screen === 'table' &&
      !st.paused &&
      st.phase.kind === 'aim' &&
      (st.phase.stance === 'down' || st.phase.stance === 'overhead');
    const walkPadActive =
      st.screen === 'table' &&
      !st.paused &&
      touchUi &&
      !powerActive &&
      st.cameraMode === 'walk' &&
      !st.drawing &&
      !st.sightFocus &&
      st.phase.kind !== 'frameOver' &&
      st.phase.kind !== 'decide' &&
      st.phase.kind !== 'place';
    if (!walkPadActive) {
      this.resetWalkStick();
    }
    if (st.screen !== 'table' || st.paused || st.phase.kind !== 'aim') {
      this.stopHoldRepeat();
    }
    if (!powerActive && (this.powerDragging || this.powerPointerId !== null)) {
      const activeId = this.powerPointerId;
      this.powerDragging = false;
      this.powerPointerId = null;
      this.powerFrac = 0;
      this.powerCancelZone = false;
      if (activeId !== null && this.nodes.power.hasPointerCapture(activeId)) {
        try {
          this.nodes.power.releasePointerCapture(activeId);
        } catch {}
      }
    }

    this.menuEl.classList.toggle('hidden', st.screen !== 'menu');
    this.lobbyEl.classList.toggle('hidden', st.screen !== 'lobby');
    this.hudEl.classList.toggle('hidden', st.screen !== 'table');

    if (st.screen === 'menu') {
      this.hudEl.dataset.declutter = 'none';
      if (this.selectedVariant !== st.variant || this.selectedPlayers !== st.playerCount) {
        this.selectedVariant = st.variant;
        this.selectedPlayers = st.playerCount;
        if (isChaseVariant(st.variant)) {
          this.lastChaseVariant = st.variant;
          this.lastChasePlayers = st.playerCount;
        }
        this.ensureValidDrill();
      }
      this.selectedTableTier = st.settings.tableTier;
      this.selectedSetupMode = st.settings.setupMode;
      this.renderMenu(st);
      this.setHtml(this.lobbyEl, '');
      this.pauseEl.innerHTML = '';
      this.lastPauseKey = '';
      this.pauseEl.classList.add('hidden');
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      this.syncFlukePrompt(null);
      this.setShotClockDisplay(null, false);
      this.renderHubModal(st);
      return;
    }

    if (this.menuEl.childElementCount > 0) {
      this.menuEl.innerHTML = '';
      this.lastRoomKey = '';
    }

    if (st.screen === 'lobby') {
      this.hudEl.dataset.declutter = 'none';
      this.renderLobby(st);
      this.pauseEl.innerHTML = '';
      this.lastPauseKey = '';
      this.pauseEl.classList.add('hidden');
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      this.syncFlukePrompt(null);
      this.setShotClockDisplay(null, false);
      this.renderHubModal(st);
      return;
    }

    this.setHtml(this.lobbyEl, '');
    this.renderTableHud(st);
    this.renderHelpPopover(st);
    this.renderDecideModal(st);
    this.renderFrameOverModal(st);
    this.renderPauseModal(st);
    this.renderHubModal(st);
  }

  private renderAuthGate(st: HudState): void {
    const auth = st.authState;
    if (auth.status === 'restoring') {
      const key = `restoring|${auth.username}`;
      if (key === this.lastAuthGateKey && this.authGateEl.childElementCount > 0) return;
      this.lastAuthGateKey = key;
      this.setHtml(this.authGateEl, renderAuthGateRestoringHtml(auth.username));
      return;
    }

    if (auth.status !== 'unauthenticated') return;

    const suggestedChanged = auth.suggestedUsername !== this.lastSuggestedUsername;
    if (suggestedChanged) {
      this.lastSuggestedUsername = auth.suggestedUsername;
      this.loginDraft = auth.suggestedUsername;
    }

    const key = [
      'unauthenticated',
      this.joinCode,
      this.preferWatch ? '1' : '0',
      this.loginPending ? '1' : '0',
      st.recentUsers.join(','),
    ].join('|');

    if (key === this.lastAuthGateKey && this.authGateEl.childElementCount > 0) {
      if (suggestedChanged) {
        const input = this.authGateEl.querySelector<HTMLInputElement>('input[data-input="login-username"]');
        if (input) input.value = this.loginDraft;
      }
      return;
    }
    this.lastAuthGateKey = key;

    this.setHtml(
      this.authGateEl,
      renderAuthGateLoginHtml({
        joinCode: this.joinCode,
        preferWatch: this.preferWatch,
        loginDraft: this.loginDraft,
        loginError: this.loginError,
        loginPending: this.loginPending,
        recentUsers: st.recentUsers,
      }),
    );
  }

  private ensureValidDrill(): void {
    const valid = drillsForVariant(this.selectedVariant);
    if (!valid.some(([id]) => id === this.selectedDrill)) {
      this.selectedDrill = 'standard';
    }
  }

  setShotClockDisplay(remainingSec: number | null, isMyTurn: boolean): void {
    const key = remainingSec === null ? 'off' : `${remainingSec}|${isMyTurn ? 1 : 0}`;
    if (key === this.lastShotClockKey) return;
    this.lastShotClockKey = key;
    const n = this.nodes;
    const visible = remainingSec !== null;
    const warn = visible && remainingSec <= SHOT_CLOCK_WARNING_SEC && remainingSec > SHOT_CLOCK_URGENT_SEC;
    const urgent = visible && remainingSec <= SHOT_CLOCK_URGENT_SEC;
    const text = visible ? `${remainingSec}s` : '';
    for (const [wrap, val] of [
      [n.sbDuelClock, n.sbDuelClockVal],
      [n.sbChaseClock, n.sbChaseClockVal],
    ] as const) {
      wrap.classList.toggle('hidden', !visible);
      if (visible) {
        val.textContent = text;
        wrap.classList.toggle('is-warn', warn);
        wrap.classList.toggle('is-urgent', urgent);
        wrap.classList.toggle('is-mine', isMyTurn);
      } else {
        wrap.classList.remove('is-warn', 'is-urgent', 'is-mine');
      }
    }
  }

  private renderMenu(st: HudState): void {
    const savedRoomCode = st.savedRoomCode;
    const quality = st.settings.quality;
    const user = st.user;
    const unlocks = st.unlocks;
    const todaySpec = this.getTodayDailySpec();
    const todayRec = user?.economy.dailyHistory[todaySpec.dateKey];
    const examSig = user
      ? EXAM_IDS.map(
          (id) => `${user.economy.examBest[id]?.bestScore ?? 0}:${user.economy.examBest[id]?.bestGrade ?? ''}`,
        ).join(',')
      : '';
    const hasJoinCode = this.joinCode.trim().length === 5;
    const key = [
      this.selectedVariant,
      this.selectedPlayers,
      this.menuTab,
      this.selectedBestOf,
      this.selectedDiff,
      this.selectedDrill,
      this.selectedTableTier,
      this.selectedSetupMode,
      this.selectedShotClockSec,
      this.onlineHandicap ? '1' : '0',
      this.selectedGhostId,
      this.selectedGhostRace,
      savedRoomCode ?? '',
      quality,
      user?.key ?? '',
      user?.username ?? '',
      user?.stats.rating ?? 0,
      user?.sportsmanship.rating ?? 0,
      user?.sportsmanship.recentSnubStreak ?? 0,
      user?.stats.wins ?? 0,
      user?.stats.losses ?? 0,
      user?.economy.chips ?? 0,
      user?.economy.orderOfMerit ?? 0,
      user?.economy.trophies.join(',') ?? '',
      todayRec?.cleared ? `1:${todayRec.grade}:${todayRec.shotsTaken}` : '0',
      examSig,
      st.settings.cueStyle,
      st.settings.handGesture,
      st.settings.bridgeAccessory,
      st.settings.cigaretteId,
      st.settings.clothStyle,
      st.settings.aiDisruptionLevel,
      unlocks.unlockedAchievementCount,
      unlocks.totalAchievementCount,
      hasJoinCode ? '1' : '0',
      this.preferWatch ? '1' : '0',
    ].join('|');
    if (key === this.lastRoomKey && this.menuEl.children.length > 0) return;
    this.lastRoomKey = key;

    this.menuEl.innerHTML = renderMenuHtml(st, {
      selectedVariant: this.selectedVariant,
      selectedPlayers: this.selectedPlayers,
      lastChaseVariant: this.lastChaseVariant,
      menuTab: this.menuTab,
      selectedBestOf: this.selectedBestOf,
      selectedDiff: this.selectedDiff,
      selectedDrill: this.selectedDrill,
      selectedTableTier: this.selectedTableTier,
      selectedSetupMode: this.selectedSetupMode,
      selectedShotClockSec: this.selectedShotClockSec,
      onlineHandicap: this.onlineHandicap,
      selectedGhostId: this.selectedGhostId,
      selectedGhostRace: this.selectedGhostRace,
      joinCode: this.joinCode,
      preferWatch: this.preferWatch,
      todaySpec,
    });
  }

  private renderLobby(st: HudState): void {
    this.setHtml(this.lobbyEl, renderLobbyHtml(st));
  }

  private renderTableHud(st: HudState): void {
    renderTableHudNodes(st, {
      hudEl: this.hudEl,
      nodes: this.nodes,
      helpOpen: this.helpOpen,
      spinExpanded: this.spinExpanded,
      powerDragging: this.powerDragging,
      powerFrac: this.powerFrac,
      powerCancelZone: this.powerCancelZone,
      stanceMidMode: this.stanceMidMode,
      setStanceMidMode: (mode) => {
        this.stanceMidMode = mode;
      },
      isHubOpen: () => this.isHubOpen(),
      syncFlukePrompt: (view) => this.syncFlukePrompt(view),
    });
    this.renderCardHud(st);
  }

  private renderCardHud(st: HudState): void {
    const g = st.game;
    const n = this.nodes;
    if (!g || g.variant !== 'cards' || !g.cardState) {
      n.cardHud.classList.add('hidden');
      this.lastCardHudKey = '';
      return;
    }
    n.cardHud.classList.remove('hidden');

    const cs = g.cardState;
    const localSeat = st.mode === 'practice' ? g.turn : (st.seat ?? 0);
    const key = [
      g.turn,
      g.phase,
      st.phase.kind,
      st.mode,
      st.role,
      localSeat,
      JSON.stringify(cs.hands),
      JSON.stringify(cs.playedThisShot),
      JSON.stringify(cs.activeField),
      JSON.stringify(cs.pendingModifiers),
    ].join('|');
    if (key === this.lastCardHudKey) return;
    this.lastCardHudKey = key;

    const parts = renderCardHudParts(st, localSeat);
    n.cardStatus.innerHTML = parts.statusHtml;
    n.cardHand.innerHTML = parts.handHtml;
  }

  private renderHelpPopover(st: HudState): void {
    if (!this.helpOpen || !st.game) {
      this.helpEl.classList.add('hidden');
      return;
    }
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const variant = st.game.variant;
    const key = `${variant}|${touchUi ? '1' : '0'}|${st.role}`;
    this.helpEl.classList.remove('hidden');
    if (key === this.lastHelpKey && this.helpEl.childElementCount > 0) return;
    this.lastHelpKey = key;

    this.setHtml(this.helpEl, renderHelpPopoverHtml(st, touchUi));
  }

  private renderDecideModal(st: HudState): void {
    if (st.phase.kind !== 'decide') {
      this.decideEl.classList.add('hidden');
      this.setHtml(this.decideEl, '');
      return;
    }
    this.decideEl.classList.remove('hidden');
    this.setHtml(this.decideEl, renderDecideModalHtml(st.phase.canPutBack, st.phase.missed));
  }

  private renderFrameOverModal(st: HudState): void {
    if (st.phase.kind !== 'frameOver' || !st.game) {
      this.overEl.classList.add('hidden');
      this.setHtml(this.overEl, '');
      return;
    }
    this.overEl.classList.remove('hidden');
    this.setHtml(this.overEl, renderFrameOverModalHtml(st));
  }

  private renderPauseModal(st: HudState): void {
    if (!st.paused) {
      this.pauseEl.classList.add('hidden');
      if (this.pauseEl.childElementCount > 0) this.pauseEl.innerHTML = '';
      this.lastPauseKey = '';
      return;
    }
    this.pauseEl.classList.remove('hidden');
    const s = st.settings;
    const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
    const pauseKey = [
      s.quality,
      s.ambience ? '1' : '0',
      s.muteOpponentEmotes ? '1' : '0',
      s.aiDisruptionLevel,
      st.mode,
      st.role,
      st.roomCode,
      st.spectators.length,
      st.game?.phase === 'over' ? '1' : '0',
      touchUi ? '1' : '0',
    ].join('|');

    if (pauseKey !== this.lastPauseKey || this.pauseEl.childElementCount === 0) {
      this.lastPauseKey = pauseKey;
      this.pauseEl.innerHTML = renderPauseModalHtml(st, touchUi);
    }

    this.syncRangeInputs(this.pauseEl, s);
  }

  private syncRangeInputs(container: HTMLElement, s: Settings): void {
    const volVal = Math.round(s.volume * 100);
    const volLabel = container.querySelector<HTMLElement>('[data-role="vol-val"]');
    if (volLabel) volLabel.textContent = String(volVal);
    const volInput = container.querySelector<HTMLInputElement>('input[data-range="volume"]');
    if (volInput && document.activeElement !== volInput) {
      volInput.value = String(volVal);
    }

    const sensLabel = container.querySelector<HTMLElement>('[data-role="sens-val"]');
    if (sensLabel) sensLabel.textContent = s.sensitivity.toFixed(1);
    const sensInput = container.querySelector<HTMLInputElement>('input[data-range="sens"]');
    if (sensInput && document.activeElement !== sensInput) {
      sensInput.value = String(Math.round(s.sensitivity * 10));
    }
  }

  private renderHubModal(st: HudState): void {
    if (this.hubTab === null) {
      this.lastRenderedHubTab = null;
      this.lastHubBodyKey = '';
      this.hubEl.classList.add('hidden');
      this.setHtml(this.hubEl, '');
      return;
    }

    this.hubEl.classList.remove('hidden');
    if (!this.hubEl.querySelector('.drawer-panel')) {
      this.htmlCache.delete(this.hubEl);
      this.setHtml(this.hubEl, DRAWER_SHELL_HTML);
    }

    const userSlot = this.hubEl.querySelector<HTMLElement>('[data-role="hub-user-slot"]');
    const ecoSlot = this.hubEl.querySelector<HTMLElement>('[data-role="hub-economy-slot"]');
    const tabsEl = this.hubEl.querySelector<HTMLElement>('[data-role="hub-tabs"]');
    const bodyEl = this.hubEl.querySelector<HTMLElement>('[data-role="hub-body"]');
    if (!userSlot || !ecoSlot || !tabsEl || !bodyEl) return;

    const header = renderHubHeaderParts(st, this.hubTab);
    this.setHtml(userSlot, header.userPillHtml);
    this.setHtml(ecoSlot, header.ecoStripHtml);
    this.setHtml(tabsEl, header.tabsHtml);

    const user = st.user;
    const unlocks = st.unlocks;
    const tabChanged = this.lastRenderedHubTab !== this.hubTab;

    if (this.hubTab === 'settings') {
      const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
      const bodyKey = `settings|${st.settings.quality}|${st.settings.ambience ? '1' : '0'}|${st.settings.muteOpponentEmotes ? '1' : '0'}|${st.settings.aiDisruptionLevel}|${touchUi ? '1' : '0'}`;
      if (tabChanged || bodyKey !== this.lastHubBodyKey) {
        this.lastHubBodyKey = bodyKey;
        this.setHtml(bodyEl, renderSettingsTabHtml(st));
        if (tabChanged) bodyEl.scrollTop = 0;
      }
      this.syncRangeInputs(bodyEl, st.settings);
      this.lastRenderedHubTab = this.hubTab;
      return;
    }

    if (this.hubTab === 'account') {
      const bodyKey = [
        'account',
        user?.key ?? '',
        user?.username ?? '',
        user?.stats.rating ?? 0,
        user?.sportsmanship.rating ?? 0,
        user?.sportsmanship.recentSnubStreak ?? 0,
        user?.stats.wins ?? 0,
        user?.stats.losses ?? 0,
        user?.stats.totalPots ?? 0,
        user?.stats.bestSnookerBreak ?? 0,
        user?.economy.chips ?? 0,
        user?.economy.orderOfMerit ?? 0,
        user?.economy.trophies.length ?? 0,
        unlocks.unlockedAchievementCount,
        st.accountOnline ? '1' : '0',
        this.renameOpen ? '1' : '0',
        this.renamePending ? '1' : '0',
      ].join('|');
      if (tabChanged || bodyKey !== this.lastHubBodyKey) {
        this.lastHubBodyKey = bodyKey;
        this.setHtml(
          bodyEl,
          renderAccountTabHtml(st, {
            renameOpen: this.renameOpen,
            renameDraft: this.renameDraft,
            renameError: this.renameError,
            renamePending: this.renamePending,
          }),
        );
        if (tabChanged) bodyEl.scrollTop = 0;
      }
      this.lastRenderedHubTab = this.hubTab;
      return;
    }

    let bodyHtml = '';
    if (this.hubTab === 'armory') {
      bodyHtml = renderArmoryTabHtml(st);
    } else if (this.hubTab === 'achievements') {
      bodyHtml = renderAchievementsTabHtml(st, this.achFilter);
    } else if (this.hubTab === 'trophies') {
      bodyHtml = renderTrophiesTabHtml(st);
    } else {
      bodyHtml = renderLeaderboardTabHtml(st, {
        data: this.leaderboardData,
        scope: this.leaderboardScope,
        variant: this.leaderboardVariant,
        loading: this.leaderboardLoading,
      });
    }

    const prevScrollTop = !tabChanged && this.htmlCache.get(bodyEl) !== bodyHtml ? bodyEl.scrollTop : 0;
    this.lastHubBodyKey = '';
    this.setHtml(bodyEl, bodyHtml);
    bodyEl.scrollTop = tabChanged ? 0 : prevScrollTop;
    this.lastRenderedHubTab = this.hubTab;
  }

  private bindSpinPad(): void {
    const pad = this.nodes.spinPad;
    const updateFromEvent = (ev: PointerEvent): void => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const r = rect.width * 0.42;
      let oa = (ev.clientX - cx) / r;
      let ob = -(ev.clientY - cy) / r;
      const mag = Math.hypot(oa, ob);
      if (mag > PHYS.maxOffset) {
        oa = (oa / mag) * PHYS.maxOffset;
        ob = (ob / mag) * PHYS.maxOffset;
      }
      this.actions.onSetSpin(oa, ob);
    };
    const endSpin = (ev: PointerEvent): void => {
      if (this.spinPointerId !== ev.pointerId) return;
      this.spinDragging = false;
      this.spinPointerId = null;
      pad.classList.remove('dragging');
      if (pad.hasPointerCapture(ev.pointerId)) {
        try {
          pad.releasePointerCapture(ev.pointerId);
        } catch {}
      }
    };
    pad.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (this.spinPointerId !== null) return;
      ev.stopPropagation();
      this.spinDragging = true;
      this.spinPointerId = ev.pointerId;
      pad.classList.add('dragging');
      try {
        pad.setPointerCapture(ev.pointerId);
      } catch {}
      updateFromEvent(ev);
    });
    pad.addEventListener('pointermove', (ev) => {
      if (!this.spinDragging || this.spinPointerId !== ev.pointerId) return;
      ev.stopPropagation();
      updateFromEvent(ev);
    });
    pad.addEventListener('pointerup', endSpin);
    pad.addEventListener('pointercancel', endSpin);
    pad.addEventListener('lostpointercapture', endSpin);
    pad.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      this.actions.onResetSpin();
    });
  }

  private updateWalkStickVisual(normX: number, normY: number, active: boolean): void {
    const maxOffset = Math.max(18, this.walkStickRadius * 0.76);
    const tx = (normX * maxOffset).toFixed(1);
    const ty = (normY * maxOffset).toFixed(1);
    this.nodes.walkPad.classList.toggle('is-active', active);
    this.nodes.walkPadKnob.style.transform = `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px))`;
  }

  private resetWalkStick(): void {
    if (!this.walkStick.snapshot.active) return;
    this.walkStick.reset();
    this.updateWalkStickVisual(0, 0, false);
    this.actions.onWalkMove(0, 0);
  }

  private bindWalkPad(): void {
    const pad = this.nodes.walkPad;
    const ring = this.nodes.walkPadRing;

    const endStick = (ev: PointerEvent): void => {
      const snap = this.walkStick.onEnd(ev.pointerId);
      if (!snap) return;
      if (pad.hasPointerCapture(ev.pointerId)) {
        try {
          pad.releasePointerCapture(ev.pointerId);
        } catch {}
      }
      this.updateWalkStickVisual(0, 0, false);
      this.actions.onWalkMove(0, 0);
    };

    pad.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (this.walkStick.snapshot.active) return;
      ev.stopPropagation();
      const rect = ring.getBoundingClientRect();
      const centerX = rect.left + rect.width * 0.5;
      const centerY = rect.top + rect.height * 0.5;
      const radius = Math.max(16, rect.width * 0.42);
      this.walkStickRadius = radius;
      try {
        pad.setPointerCapture(ev.pointerId);
      } catch {}
      const snap = this.walkStick.onDown(ev.pointerId, ev.clientX, ev.clientY, centerX, centerY, radius);
      this.updateWalkStickVisual(snap.normX, snap.normY, snap.active);
      this.actions.onWalkMove(snap.forward, snap.right);
    });

    pad.addEventListener('pointermove', (ev) => {
      const snap = this.walkStick.onMove(ev.pointerId, ev.clientX, ev.clientY);
      if (!snap) return;
      ev.stopPropagation();
      this.updateWalkStickVisual(snap.normX, snap.normY, snap.active);
      this.actions.onWalkMove(snap.forward, snap.right);
    });

    pad.addEventListener('pointerup', endStick);
    pad.addEventListener('pointercancel', endStick);
    pad.addEventListener('lostpointercapture', endStick);
  }

  private bindPowerBar(): void {
    const bar = this.nodes.power;
    const track = this.nodes.powerTrack;
    const evalPull = (clientX: number, clientY: number) => {
      const rect = track.getBoundingClientRect();
      return computePowerPullState({
        startX: this.powerStartX,
        startY: this.powerStartY,
        clientX,
        clientY,
        trackHeight: rect.height,
        viewportHeight: window.visualViewport?.height ?? window.innerHeight,
      });
    };

    const cancelActivePower = (pointerId?: number): void => {
      if (!this.powerDragging) return;
      if (pointerId !== undefined && this.powerPointerId !== null && pointerId !== this.powerPointerId) return;
      const activeId = this.powerPointerId;
      this.powerDragging = false;
      this.powerPointerId = null;
      this.powerFrac = 0;
      this.powerCancelZone = false;
      if (activeId !== null && bar.hasPointerCapture(activeId)) {
        try {
          bar.releasePointerCapture(activeId);
        } catch {}
      }
      this.actions.onPowerCancel();
    };

    bar.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      cancelActivePower();
    });

    bar.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) {
        cancelActivePower();
        return;
      }
      if (ev.button !== 0 || this.powerPointerId !== null) return;
      ev.stopPropagation();
      this.powerDragging = true;
      this.powerPointerId = ev.pointerId;
      this.powerStartX = ev.clientX;
      this.powerStartY = ev.clientY;
      this.powerFrac = 0;
      this.powerCancelZone = true;
      try {
        bar.setPointerCapture(ev.pointerId);
      } catch {}
      this.actions.onPowerPull(0);
    });

    bar.addEventListener('pointermove', (ev) => {
      if (!this.powerDragging || this.powerPointerId !== ev.pointerId) return;
      ev.stopPropagation();
      const pull = evalPull(ev.clientX, ev.clientY);
      this.powerFrac = pull.frac;
      this.powerCancelZone = pull.inCancelZone;
      this.actions.onPowerPull(this.powerFrac);
    });

    bar.addEventListener('pointerup', (ev) => {
      if (!this.powerDragging || this.powerPointerId !== ev.pointerId) return;
      ev.stopPropagation();
      const finalFrac = this.powerFrac;
      const shouldCancel = this.powerCancelZone || finalFrac <= 0.06;
      this.powerDragging = false;
      this.powerPointerId = null;
      this.powerFrac = 0;
      this.powerCancelZone = false;
      if (bar.hasPointerCapture(ev.pointerId)) {
        try {
          bar.releasePointerCapture(ev.pointerId);
        } catch {}
      }
      if (!shouldCancel) this.actions.onPowerRelease(finalFrac);
      else this.actions.onPowerCancel();
    });

    bar.addEventListener('pointercancel', (ev) => cancelActivePower(ev.pointerId));
    bar.addEventListener('lostpointercapture', (ev) => cancelActivePower(ev.pointerId));
  }

  private fireRepeatableAction(act: string): void {
    switch (act) {
      case 'el-up':
        this.actions.onAdjustElevation((4 * Math.PI) / 180);
        break;
      case 'el-down':
        this.actions.onAdjustElevation((-4 * Math.PI) / 180);
        break;
      case 'nudge-left':
        this.actions.onNudgeAim((-0.12 * Math.PI) / 180);
        break;
      case 'nudge-right':
        this.actions.onNudgeAim((0.12 * Math.PI) / 180);
        break;
    }
  }

  private stopHoldRepeat(pointerId?: number): void {
    if (pointerId !== undefined && this.holdPointerId !== null && pointerId !== this.holdPointerId) {
      return;
    }
    if (this.holdDelayTimer !== null) {
      clearTimeout(this.holdDelayTimer);
      this.holdDelayTimer = null;
    }
    if (this.holdRepeatTimer !== null) {
      clearInterval(this.holdRepeatTimer);
      this.holdRepeatTimer = null;
    }
    if (this.holdFired && this.holdAction) {
      this.suppressHoldClickAct = this.holdAction;
      this.suppressHoldClickUntil = performance.now() + 400;
    }
    this.holdPointerId = null;
    this.holdAction = null;
    this.holdFired = false;
  }

  private copyTextWithFallback(text: string, code: string, label = '邀请链接'): void {
    const fallbackCopy = (): boolean => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    };

    if (window.isSecureContext && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => this.showToast(`${label}已复制 (${code})`),
        () => {
          const ok = fallbackCopy();
          this.showToast(ok ? `${label}已复制 (${code})` : `复制失败，请手动复制 ${code}`, 2800);
        },
      );
      return;
    }
    const ok = fallbackCopy();
    this.showToast(ok ? `${label}已复制 (${code})` : `复制失败，请手动复制 ${code}`, 2800);
  }

  private bindGlobalClicks(): void {
    const repeatableActs = new Set(['nudge-left', 'nudge-right', 'el-up', 'el-down']);

    window.addEventListener('pointerdown', (ev) => {
      const target = ev.target as HTMLElement | null;
      if (this.spinExpanded && (!target || !target.closest('[data-role="spin"]'))) {
        this.spinExpanded = false;
        this.nodes.spin.classList.remove('is-expanded');
      }
      if (
        this.helpOpen &&
        (!target || (!target.closest('[data-role="help-popover"]') && !target.closest('[data-act="toggle-help"]')))
      ) {
        this.closeHelp();
      }
    });

    this.root.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
      const act = btn?.dataset.act;
      if (!btn || !act || !repeatableActs.has(act) || btn.disabled) return;
      this.stopHoldRepeat();
      this.suppressHoldClickAct = null;
      this.holdPointerId = ev.pointerId;
      this.holdAction = act;
      this.holdFired = false;
      this.holdDelayTimer = setTimeout(() => {
        this.holdDelayTimer = null;
        this.holdFired = true;
        this.fireRepeatableAction(act);
        this.holdRepeatTimer = setInterval(() => {
          this.fireRepeatableAction(act);
        }, 65);
      }, 240);
    });

    window.addEventListener('pointerup', (ev) => this.stopHoldRepeat(ev.pointerId));
    window.addEventListener('pointercancel', (ev) => this.stopHoldRepeat(ev.pointerId));
    window.addEventListener('blur', () => {
      this.stopHoldRepeat();
      this.resetWalkStick();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.stopHoldRepeat();
        this.resetWalkStick();
      }
    });
    this.root.addEventListener('lostpointercapture', (ev) => this.stopHoldRepeat(ev.pointerId));

    this.hubEl.addEventListener('click', (ev) => {
      if (ev.target === this.hubEl) {
        this.closeHub();
      }
    });

    this.root.addEventListener('keydown', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (ev.key === 'Escape') {
        if (this.lastState && this.lastState.authState.status !== 'authenticated') {
          return;
        }
        if (this.renameOpen && !this.renamePending) {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeRenameEditor();
          return;
        }
        if (this.isHubOpen()) {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeHub();
        }
        return;
      }
      if (target?.dataset.input === 'login-username' && ev.key === 'Enter') {
        ev.preventDefault();
        this.loginDraft = target.value;
        void this.submitLogin(this.loginDraft);
      } else if (target?.dataset.input === 'rename-username' && ev.key === 'Enter') {
        ev.preventDefault();
        this.renameDraft = target.value;
        void this.submitRename(this.renameDraft);
      }
    });

    this.root.addEventListener('input', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (!target) return;
      if (target.dataset.input === 'login-username') {
        this.loginDraft = target.value;
        if (this.loginError) {
          this.loginError = '';
          const errEl = this.authGateEl.querySelector<HTMLElement>('[data-role="login-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
        }
      } else if (target.dataset.input === 'rename-username') {
        this.renameDraft = target.value;
        if (this.renameError) {
          this.renameError = '';
          const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
        }
      } else if (target.dataset.input === 'code') {
        this.joinCode = target.value.toUpperCase();
        target.value = this.joinCode;
        const hasCode = this.joinCode.trim().length === 5;
        this.menuEl
          .querySelector<HTMLElement>('button[data-act="create-online"]')
          ?.classList.toggle('ui-btn--primary', !hasCode);
        this.menuEl
          .querySelector<HTMLElement>('button[data-act="join-online"]')
          ?.classList.toggle('ui-btn--primary', hasCode && !this.preferWatch);
        this.menuEl
          .querySelector<HTMLElement>('button[data-act="spectate-online"]')
          ?.classList.toggle('ui-btn--primary', hasCode && this.preferWatch);
      } else if (target.dataset.range === 'volume') {
        this.actions.onUpdateSettings({ volume: Number(target.value) / 100 });
      } else if (target.dataset.range === 'sens') {
        this.actions.onUpdateSettings({ sensitivity: Number(target.value) / 10 });
      }
    });

    this.root.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('button');
      if (!btn) return;
      ev.stopPropagation();

      if (
        btn.dataset.act &&
        btn.dataset.act === this.suppressHoldClickAct &&
        performance.now() < this.suppressHoldClickUntil
      ) {
        this.suppressHoldClickAct = null;
        return;
      }

      if (btn.dataset.family === 'chase') {
        this.selectedVariant = this.lastChaseVariant;
        this.selectedPlayers = this.lastChasePlayers;
        this.ensureValidDrill();
        this.lastRoomKey = '';
        this.actions.onSelectVariant(this.selectedVariant, this.selectedPlayers);
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }

      if (btn.dataset.preset) {
        const preset = btn.dataset.preset;
        if (
          preset === 'snooker' ||
          preset === 'chinese8' ||
          preset === 'cards' ||
          preset === 'chase9' ||
          preset === 'chase6' ||
          preset === 'chase4'
        ) {
          const spec = getVariant(preset);
          this.selectedVariant = preset;
          if (isChaseVariant(preset)) {
            this.lastChaseVariant = preset;
            if (!spec.supportedPlayers.includes(this.selectedPlayers)) {
              this.selectedPlayers = this.lastChasePlayers;
            }
          } else {
            this.selectedPlayers = spec.defaultPlayers;
          }
          if (this.selectedPlayers > 2) this.onlineHandicap = false;
          this.ensureValidDrill();
          this.lastRoomKey = '';
          this.actions.onSelectVariant(this.selectedVariant, this.selectedPlayers);
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }

      if (btn.dataset.players) {
        const spec = getVariant(this.selectedVariant);
        const count = Number(btn.dataset.players);
        if (spec.supportedPlayers.includes(count)) {
          this.selectedPlayers = count;
          if (count > 2) this.onlineHandicap = false;
          if (isChaseVariant(this.selectedVariant)) {
            this.lastChasePlayers = count;
          }
          this.lastRoomKey = '';
          this.actions.onSelectVariant(this.selectedVariant, this.selectedPlayers);
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }

      if (btn.dataset.tab) {
        const tab = btn.dataset.tab;
        if (tab === 'ai' || tab === 'practice' || tab === 'online' || tab === 'tour' || tab === 'challenge') {
          this.menuTab = tab;
          this.lastRoomKey = '';
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }
      if (btn.dataset.tier && isTableTierId(btn.dataset.tier)) {
        this.selectedTableTier = btn.dataset.tier;
        this.lastRoomKey = '';
        this.actions.onUpdateSettings({ tableTier: btn.dataset.tier });
        return;
      }
      if (btn.dataset.setup && isSetupMode(btn.dataset.setup)) {
        this.selectedSetupMode = btn.dataset.setup;
        this.lastRoomKey = '';
        this.actions.onUpdateSettings({ setupMode: btn.dataset.setup });
        return;
      }
      if (btn.dataset.shotclock !== undefined) {
        const parsed = Number(btn.dataset.shotclock);
        if (isShotClockSec(parsed)) {
          this.selectedShotClockSec = parsed;
          this.lastRoomKey = '';
          if (this.lastState) this.renderMenu(this.lastState);
        }
        return;
      }
      if (btn.dataset.handicap) {
        this.onlineHandicap = btn.dataset.handicap === 'on' && this.selectedPlayers === 2;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.ghost && isGhostId(btn.dataset.ghost)) {
        this.selectedGhostId = btn.dataset.ghost;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.ghostRace) {
        this.selectedGhostRace = Number(btn.dataset.ghostRace) || 5;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.startTour && isTourEventId(btn.dataset.startTour)) {
        this.closeHub();
        this.actions.onStartTour(btn.dataset.startTour, this.selectedSetupMode);
        return;
      }
      if (btn.dataset.startExam && isExamId(btn.dataset.startExam)) {
        this.closeHub();
        this.actions.onStartExam(btn.dataset.startExam);
        return;
      }
      if (btn.dataset.buyItem) {
        void this.actions.onBuyShopItem(btn.dataset.buyItem);
        return;
      }
      if (btn.dataset.bo) {
        this.selectedBestOf = Number(btn.dataset.bo);
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.diff) {
        this.selectedDiff = btn.dataset.diff as AiDifficulty;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.drill) {
        this.selectedDrill = btn.dataset.drill as PracticeDrill;
        this.lastRoomKey = '';
        if (this.lastState) this.renderMenu(this.lastState);
        return;
      }
      if (btn.dataset.hubTab && isDrawerTab(btn.dataset.hubTab)) {
        this.openHub(btn.dataset.hubTab);
        return;
      }
      if (btn.dataset.achCat) {
        const cat = btn.dataset.achCat;
        if (
          cat === 'all' ||
          cat === 'technique' ||
          cat === 'specialty' ||
          cat === 'comeback' ||
          cat === 'exam' ||
          cat === 'tour'
        ) {
          this.achFilter = cat;
          if (this.lastState && this.hubTab === 'achievements') this.renderHubModal(this.lastState);
        }
        return;
      }
      if (btn.dataset.lbScope) {
        const scope = btn.dataset.lbScope;
        if (scope === 'all' || scope === 'online' || scope === 'ai') {
          void this.loadLeaderboard(scope, this.leaderboardVariant);
        }
        return;
      }
      if (btn.dataset.lbVariant) {
        const variant = parseLeaderboardVariant(btn.dataset.lbVariant);
        void this.loadLeaderboard(this.leaderboardScope, variant);
        return;
      }
      if (btn.dataset.equipCue && isCueStyleId(btn.dataset.equipCue)) {
        this.actions.onSelectCueStyle(btn.dataset.equipCue);
        return;
      }
      if (btn.dataset.equipBreak && isBreakCueId(btn.dataset.equipBreak)) {
        this.actions.onSelectBreakCue(btn.dataset.equipBreak);
        return;
      }
      if (btn.dataset.equipTip && isCueTipId(btn.dataset.equipTip)) {
        this.actions.onSelectCueTip(btn.dataset.equipTip);
        return;
      }
      if (btn.dataset.equipChalk && isChalkBrandId(btn.dataset.equipChalk)) {
        this.actions.onSelectChalkBrand(btn.dataset.equipChalk);
        return;
      }
      if (btn.dataset.equipRest && isRestStyleId(btn.dataset.equipRest)) {
        this.actions.onSelectRestStyle(btn.dataset.equipRest);
        return;
      }
      if (btn.dataset.equipCloth && isClothStyleId(btn.dataset.equipCloth)) {
        this.actions.onSelectClothStyle(btn.dataset.equipCloth);
        return;
      }
      if (btn.dataset.equipGesture && isHandGestureId(btn.dataset.equipGesture)) {
        this.actions.onSelectHandGesture(btn.dataset.equipGesture);
        return;
      }
      if (btn.dataset.equipAccessory && isHandAccessoryId(btn.dataset.equipAccessory)) {
        this.actions.onSelectBridgeAccessory(btn.dataset.equipAccessory);
        return;
      }
      if (btn.dataset.equipCigarette && isCigaretteBrandId(btn.dataset.equipCigarette)) {
        this.actions.onSelectCigarette(btn.dataset.equipCigarette);
        return;
      }
      if (btn.dataset.cue && isCueStyleId(btn.dataset.cue)) {
        this.actions.onSelectCueStyle(btn.dataset.cue);
        return;
      }
      if (btn.dataset.cloth && isClothStyleId(btn.dataset.cloth)) {
        this.actions.onSelectClothStyle(btn.dataset.cloth);
        return;
      }
      if (btn.dataset.gesture && isHandGestureId(btn.dataset.gesture)) {
        this.actions.onSelectHandGesture(btn.dataset.gesture);
        return;
      }
      if (btn.dataset.bridge && isHandAccessoryId(btn.dataset.bridge)) {
        this.actions.onSelectBridgeAccessory(btn.dataset.bridge);
        return;
      }
      if (btn.dataset.stance) {
        this.actions.onSetStance(btn.dataset.stance as TableStance);
        return;
      }
      if (btn.dataset.emote && isEmoteId(btn.dataset.emote)) {
        this.actions.onTriggerEmote(btn.dataset.emote);
        return;
      }
      if (btn.dataset.nom) {
        this.actions.onNominate(Number(btn.dataset.nom));
        return;
      }
      if (btn.dataset.playCard) {
        this.actions.onPlayCard(btn.dataset.playCard);
        return;
      }
      if (btn.dataset.decide) {
        this.actions.onDecide(btn.dataset.decide as 'play' | 'putBack' | 'replace');
        return;
      }
      if (btn.dataset.q) {
        this.actions.onUpdateSettings({ quality: btn.dataset.q as QualityName });
        return;
      }
      if (btn.dataset.aiDisrupt && isAiDisruptionLevel(btn.dataset.aiDisrupt)) {
        this.actions.onUpdateSettings({ aiDisruptionLevel: btn.dataset.aiDisrupt });
        return;
      }

      switch (btn.dataset.act) {
        case 'login': {
          const input = this.authGateEl.querySelector<HTMLInputElement>('input[data-input="login-username"]');
          const raw = input ? input.value : this.loginDraft;
          this.loginDraft = raw;
          void this.submitLogin(raw);
          break;
        }
        case 'reroll-username': {
          const input = this.authGateEl.querySelector<HTMLInputElement>('input[data-input="login-username"]');
          const currentDraft = input ? input.value : this.loginDraft;
          const next = this.actions.onRerollUsername(currentDraft);
          this.lastSuggestedUsername = next;
          this.loginDraft = next;
          this.loginError = '';
          if (input) input.value = next;
          const errEl = this.authGateEl.querySelector<HTMLElement>('[data-role="login-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
          break;
        }
        case 'reroll-rename': {
          if (this.renamePending) break;
          const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
          const currentDraft = input ? input.value : this.renameDraft;
          const next = this.actions.onRerollUsername(currentDraft);
          this.renameDraft = next;
          this.renameError = '';
          if (input) {
            input.value = next;
            input.focus();
          }
          const errEl = this.hubEl.querySelector<HTMLElement>('[data-role="rename-error"]');
          if (errEl) {
            errEl.textContent = '';
            errEl.classList.add('hidden');
          }
          break;
        }
        case 'quick-login':
          if (btn.dataset.username) {
            void this.submitLogin(btn.dataset.username);
          }
          break;
        case 'copy-username': {
          const username = this.lastState?.user?.username;
          if (!username) break;
          this.copyTextWithFallback(username, username, '用户名');
          break;
        }
        case 'toggle-rename':
          if (this.renameOpen) {
            this.closeRenameEditor();
          } else {
            this.openRenameEditor();
          }
          break;
        case 'submit-rename': {
          const input = this.hubEl.querySelector<HTMLInputElement>('input[data-input="rename-username"]');
          const raw = input ? input.value : this.renameDraft;
          this.renameDraft = raw;
          void this.submitRename(raw);
          break;
        }
        case 'cancel-rename':
          this.closeRenameEditor();
          break;
        case 'logout':
          this.lastSuggestedUsername = '';
          this.loginDraft = '';
          this.loginError = '';
          this.renameOpen = false;
          this.renameDraft = '';
          this.renameError = '';
          this.renamePending = false;
          this.actions.onLogout();
          break;
        case 'open-drawer': {
          const tab = isDrawerTab(btn.dataset.drawer) ? btn.dataset.drawer : 'account';
          this.openHub(tab);
          break;
        }
        case 'open-hub': {
          const tab = isDrawerTab(btn.dataset.hub) ? btn.dataset.hub : 'armory';
          this.openHub(tab);
          break;
        }
        case 'close-hub':
          this.closeHub();
          break;
        case 'toggle-help':
          this.toggleHelp();
          break;
        case 'refresh-lb':
          void this.loadLeaderboard(this.leaderboardScope, this.leaderboardVariant);
          break;
        case 'claim-stipend':
          void this.actions.onClaimStipend();
          break;
        case 'refill-chalk':
          void this.actions.onRefillChalk();
          break;
        case 'reshape-tip':
          void this.actions.onReshapeTip();
          break;
        case 'start-daily':
          this.closeHub();
          this.actions.onStartDaily();
          break;
        case 'start-ghost':
          this.closeHub();
          this.actions.onStartGhost(
            this.selectedGhostId,
            this.selectedGhostRace,
            this.selectedTableTier,
            this.selectedSetupMode,
          );
          break;
        case 'advance-tour':
          this.actions.onAdvanceTourRound();
          break;
        case 'retry-challenge':
          this.actions.onRetryChallenge();
          break;
        case 'start-ai':
          this.actions.onStartAi(
            this.selectedBestOf,
            this.selectedDiff,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
            this.selectedShotClockSec,
          );
          break;
        case 'start-practice':
          this.actions.onStartPractice(
            this.selectedDrill,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
          );
          break;
        case 'create-online':
          this.actions.onCreateOnline(
            this.selectedBestOf,
            this.selectedVariant,
            this.selectedPlayers,
            this.selectedTableTier,
            this.selectedSetupMode,
            this.onlineHandicap && this.selectedPlayers === 2,
            this.selectedShotClockSec,
          );
          break;
        case 'join-online': {
          const code = this.joinCode.trim().toUpperCase();
          if (code.length !== 5) {
            this.showToast('请输入 5 位房间码');
            return;
          }
          this.actions.onJoinOnline(code);
          break;
        }
        case 'spectate-online': {
          const code = this.joinCode.trim().toUpperCase();
          if (code.length !== 5) {
            this.showToast('请输入 5 位房间码');
            return;
          }
          this.actions.onSpectateOnline(code);
          break;
        }
        case 'rejoin':
        case 'rejoin-online':
          this.actions.onRejoinOnline();
          break;
        case 'copy-invite': {
          const code = this.lastState?.roomCode || this.lobbyEl.querySelector('.room-code')?.textContent?.trim() || '';
          if (!code) break;
          const url = `${location.origin}${location.pathname}?room=${code}`;
          this.copyTextWithFallback(url, code, '邀请链接');
          break;
        }
        case 'copy-watch': {
          const code = this.lastState?.roomCode || this.lobbyEl.querySelector('.room-code')?.textContent?.trim() || '';
          if (!code) break;
          const url = `${location.origin}${location.pathname}?watch=${code}`;
          this.copyTextWithFallback(url, code, '观战链接');
          break;
        }
        case 'leave-menu':
          this.closeHub();
          this.lastRoomKey = '';
          this.actions.onLeaveToMenu();
          break;
        case 'auto-place':
          this.actions.onAutoPlace();
          break;
        case 'confirm-place':
          this.actions.onConfirmPlace();
          break;
        case 'toggle-spin':
          this.spinExpanded = !this.spinExpanded;
          if (this.spinExpanded) this.closeHelp();
          this.nodes.spin.classList.toggle('is-expanded', this.spinExpanded);
          break;
        case 'fine-aim':
          this.actions.onToggleFineAim();
          break;
        case 'cancel-stroke':
          this.actions.onPowerCancel();
          break;
        case 'cancel-smoke-aim':
          this.actions.onCancelSmokeAim();
          break;
        case 'reset-spin':
          this.actions.onResetSpin();
          break;
        case 'el-up':
        case 'el-down':
        case 'nudge-left':
        case 'nudge-right':
          this.fireRepeatableAction(btn.dataset.act);
          break;
        case 'replay':
          this.actions.onReplayLast();
          break;
        case 'undo':
          this.actions.onUndoPractice();
          break;
        case 'rerack':
          this.actions.onRerackPractice(this.selectedDrill);
          break;
        case 'toggle-ambience':
          this.actions.onUpdateSettings({ ambience: !this.currentAmbience });
          break;
        case 'toggle-mute-emotes':
          this.actions.onUpdateSettings({ muteOpponentEmotes: !this.currentMuteOpponentEmotes });
          break;
        case 'trigger-smoke':
          this.actions.onTriggerSmoke();
          break;
        case 'trigger-chalk-dust':
          this.actions.onTriggerChalkDust();
          break;
        case 'cycle-rest':
          this.actions.onCycleRestPreference();
          break;
        case 'sight-focus':
          this.actions.onToggleSightFocus();
          break;
        case 'feather':
          this.actions.onFeather();
          break;
        case 'pause':
          this.actions.onTogglePause();
          break;
        case 'concede':
          this.actions.onConcede();
          break;
        case 'next-frame':
          this.actions.onNextFrame();
          break;
      }
    });
  }

  syncSettingsMirror(s: Settings): void {
    this.currentAmbience = s.ambience;
    this.currentMuteOpponentEmotes = s.muteOpponentEmotes;
  }
}
