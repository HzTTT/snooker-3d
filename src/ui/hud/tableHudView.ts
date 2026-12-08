import { EMOTE_DEFS } from '../../../shared/avatar.ts';
import type { EmoteId } from '../../../shared/avatar.ts';
import { CIGARETTE_BRANDS } from '../../../shared/cigarettes.ts';
import { BLACK, YELLOW } from '../../../shared/constants.ts';
import { getExamDef, getTourEvent } from '../../../shared/modes.ts';
import { ballsOn, pointsRemaining } from '../../../shared/rules.ts';
import type { Suit } from '../../../shared/rules.ts';
import { MAX_PLAYERS, getVariant } from '../../../shared/variants.ts';
import type { VariantSpec } from '../../../shared/variants.ts';
import { getBridgePostureMeta } from '../../../shared/bridge.ts';
import { MODE_CAPABILITIES } from '../../game/types.ts';
import { ICONS, describeTarget, formatSigned, hexCss } from './formatters.ts';
import type { HudState } from './types.ts';

interface MiniBallSlot {
  readonly el: HTMLElement;
  readonly num: HTMLElement;
}

interface ChaseCellSlot {
  readonly root: HTMLElement;
  readonly name: HTMLElement;
  readonly wins: HTMLElement;
  readonly score: HTMLElement;
  readonly delta: HTMLElement;
}

export interface HudNodes {
  readonly bannerLane: HTMLElement;
  readonly eventBanner: HTMLElement;
  readonly callout: HTMLElement;
  readonly calloutTitle: HTMLElement;
  readonly calloutSub: HTMLElement;
  readonly scorebug: HTMLElement;
  readonly sbDuel: HTMLElement;
  readonly sbP0: HTMLElement;
  readonly sbP0Name: HTMLElement;
  readonly sbP0Suit: HTMLElement;
  readonly sbS0: HTMLElement;
  readonly sbF0: HTMLElement;
  readonly sbBo: HTMLElement;
  readonly sbCenterSep: HTMLElement;
  readonly sbF1: HTMLElement;
  readonly sbS1: HTMLElement;
  readonly sbP1: HTMLElement;
  readonly sbP1Name: HTMLElement;
  readonly sbP1Suit: HTMLElement;
  readonly sbTargetDot: HTMLElement;
  readonly sbTargetBall: HTMLElement;
  readonly sbTargetBallNum: HTMLElement;
  readonly sbTargetLabel: HTMLElement;
  readonly sbBreakWrap: HTMLElement;
  readonly sbBreak: HTMLElement;
  readonly sbRemWrap: HTMLElement;
  readonly sbRemPrefix: HTMLElement;
  readonly sbRem: HTMLElement;
  readonly sbC8Strip: HTMLElement;
  readonly sbC8Balls: readonly MiniBallSlot[];
  readonly sbDuelSpec: HTMLElement;
  readonly sbDuelSpecCount: HTMLElement;
  readonly sbDuelClock: HTMLElement;
  readonly sbDuelClockVal: HTMLElement;
  readonly sbDuelNet: HTMLElement;
  readonly sbDuelNetDot: HTMLElement;
  readonly sbDuelNetMs: HTMLElement;
  readonly sbChase: HTMLElement;
  readonly sbChaseTag: HTMLElement;
  readonly sbChaseCells: readonly ChaseCellSlot[];
  readonly sbChaseBalls: readonly MiniBallSlot[];
  readonly sbChaseSpec: HTMLElement;
  readonly sbChaseSpecCount: HTMLElement;
  readonly sbChaseClock: HTMLElement;
  readonly sbChaseClockVal: HTMLElement;
  readonly sbChaseNet: HTMLElement;
  readonly sbChaseNetDot: HTMLElement;
  readonly sbChaseNetMs: HTMLElement;
  readonly stanceWalk: HTMLButtonElement;
  readonly stanceMid: HTMLButtonElement;
  readonly stanceOverhead: HTMLButtonElement;
  readonly toolbarUtils: HTMLElement;
  readonly btnReplay: HTMLButtonElement;
  readonly btnUndo: HTMLButtonElement;
  readonly btnRerack: HTMLButtonElement;
  readonly btnRetryChallenge: HTMLButtonElement;
  readonly btnRest: HTMLButtonElement;
  readonly restLabel: HTMLElement;
  readonly btnHelp: HTMLButtonElement;
  readonly emoteBar: HTMLElement;
  readonly emoteBtns: ReadonlyMap<EmoteId, HTMLButtonElement>;
  readonly btnMuteEmotes: HTMLButtonElement;
  readonly disruptBar: HTMLElement;
  readonly btnSmokeDisrupt: HTMLButtonElement;
  readonly smokeStickPaper: HTMLElement;
  readonly smokeStickEmber: HTMLElement;
  readonly smokeStickFilter: HTMLElement;
  readonly smokeStickBand: HTMLElement;
  readonly smokeLabel: HTMLElement;
  readonly smokeCount: HTMLElement;
  readonly btnChalkDust: HTMLButtonElement;
  readonly chalkDustPct: HTMLElement;
  readonly power: HTMLElement;
  readonly powerTrack: HTMLElement;
  readonly powerLabel: HTMLElement;
  readonly powerFill: HTMLElement;
  readonly powerKnob: HTMLElement;
  readonly powerVal: HTMLElement;
  readonly walkPad: HTMLElement;
  readonly walkPadRing: HTMLElement;
  readonly walkPadKnob: HTMLElement;
  readonly spin: HTMLElement;
  readonly spinPad: HTMLElement;
  readonly spinDot: HTMLElement;
  readonly spinFabDot: HTMLElement;
  readonly elevVal: HTMLElement;
  readonly spinFabElev: HTMLElement;
  readonly nomBar: HTMLElement;
  readonly nomLabel: HTMLElement;
  readonly nomBtns: ReadonlyMap<number, HTMLButtonElement>;
  readonly actionDock: HTMLElement;
  readonly btnConfirmPlace: HTMLButtonElement;
  readonly btnAutoPlace: HTMLButtonElement;
  readonly autoPlaceLabel: HTMLElement;
  readonly btnCancelStroke: HTMLButtonElement;
  readonly btnCancelSmokeAim: HTMLButtonElement;
  readonly btnNudgeLeft: HTMLButtonElement;
  readonly btnFineAim: HTMLButtonElement;
  readonly btnSightFocus: HTMLButtonElement;
  readonly btnFeather: HTMLButtonElement;
  readonly btnNudgeRight: HTMLButtonElement;
  readonly btnEnterAim: HTMLButtonElement;
  readonly dockStatus: HTMLElement;
  readonly cardHud: HTMLElement;
  readonly cardStatus: HTMLElement;
  readonly cardHand: HTMLElement;
}

function updateSuitBadge(el: HTMLElement, suit: Suit | null): void {
  if (suit === null) {
    el.classList.add('hidden');
    return;
  }
  el.classList.remove('hidden', 'solid', 'stripe', 'open');
  if (suit === 'solids') {
    el.classList.add('solid');
    el.textContent = '全色';
  } else if (suit === 'stripes') {
    el.classList.add('stripe');
    el.textContent = '花色';
  } else {
    el.classList.add('open');
    el.textContent = '自由';
  }
}

function updateMiniBall(
  slot: MiniBallSlot,
  spec: VariantSpec,
  ballNum: number,
  flags: { potted?: boolean; target?: boolean; money?: boolean } = {},
): void {
  const b = spec.balls[ballNum];
  if (!b) {
    slot.el.classList.add('hidden');
    return;
  }
  slot.el.classList.remove('hidden');
  slot.el.classList.toggle('stripe', b.pattern === 'stripe');
  slot.el.classList.toggle('solid', b.pattern !== 'stripe');
  slot.el.classList.toggle('is-potted', Boolean(flags.potted));
  slot.el.classList.toggle('is-target', Boolean(flags.target));
  slot.el.classList.toggle('is-money', Boolean(flags.money));
  slot.el.style.setProperty('--ball-c', hexCss(b.color));
  slot.num.textContent = String(b.number);
}

export function queryHudNodes(root: HTMLElement): HudNodes {
  const q = (sel: string): HTMLElement => {
    const el = root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing HUD node: ${sel}`);
    return el;
  };
  const qb = (sel: string): HTMLButtonElement => {
    const el = root.querySelector<HTMLButtonElement>(sel);
    if (!el) throw new Error(`Missing HUD button: ${sel}`);
    return el;
  };

  const sbC8Balls: MiniBallSlot[] = [];
  for (let i = 0; i < 7; i++) {
    const el = q(`[data-c8-slot="${i}"]`);
    const num = el.querySelector<HTMLElement>('span');
    if (!num) throw new Error(`Missing c8 ball span ${i}`);
    sbC8Balls.push({ el, num });
  }

  const sbChaseCells: ChaseCellSlot[] = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const rootEl = q(`[data-chase-cell="${i}"]`);
    const name = rootEl.querySelector<HTMLElement>('.chase-name');
    const wins = rootEl.querySelector<HTMLElement>('.chase-wins');
    const score = rootEl.querySelector<HTMLElement>('.chase-score');
    const delta = rootEl.querySelector<HTMLElement>('.chase-delta');
    if (!name || !wins || !score || !delta) throw new Error(`Missing chase cell slot ${i}`);
    sbChaseCells.push({ root: rootEl, name, wins, score, delta });
  }

  const sbChaseBalls: MiniBallSlot[] = [];
  for (let i = 0; i < 9; i++) {
    const el = q(`[data-chase-ball="${i}"]`);
    const num = el.querySelector<HTMLElement>('span');
    if (!num) throw new Error(`Missing chase ball span ${i}`);
    sbChaseBalls.push({ el, num });
  }

  const nomBtns = new Map<number, HTMLButtonElement>();
  for (let c = YELLOW; c <= BLACK; c++) {
    nomBtns.set(c, qb(`[data-role="nombar"] button[data-nom="${c}"]`));
  }

  const emoteBtns = new Map<EmoteId, HTMLButtonElement>();
  for (const def of EMOTE_DEFS) {
    emoteBtns.set(def.id, qb(`[data-role="emote-bar"] button[data-emote="${def.id}"]`));
  }

  const targetBall = q('[data-role="sb-target-ball"]');
  const targetBallNum = targetBall.querySelector<HTMLElement>('span');
  if (!targetBallNum) throw new Error('Missing target ball num span');

  return {
    bannerLane: q('[data-role="banner-lane"]'),
    eventBanner: q('[data-role="event-banner"]'),
    callout: q('[data-role="callout"]'),
    calloutTitle: q('[data-role="callout-title"]'),
    calloutSub: q('[data-role="callout-sub"]'),
    scorebug: q('[data-role="scorebug"]'),
    sbDuel: q('[data-role="sb-duel"]'),
    sbP0: q('[data-role="sb-p0"]'),
    sbP0Name: q('[data-role="sb-p0-name"]'),
    sbP0Suit: q('[data-role="sb-p0-suit"]'),
    sbS0: q('[data-role="sb-s0"]'),
    sbF0: q('[data-role="sb-f0"]'),
    sbBo: q('[data-role="sb-bo"]'),
    sbCenterSep: q('[data-role="sb-center-sep"]'),
    sbF1: q('[data-role="sb-f1"]'),
    sbS1: q('[data-role="sb-s1"]'),
    sbP1: q('[data-role="sb-p1"]'),
    sbP1Name: q('[data-role="sb-p1-name"]'),
    sbP1Suit: q('[data-role="sb-p1-suit"]'),
    sbTargetDot: q('[data-role="sb-target-dot"]'),
    sbTargetBall: targetBall,
    sbTargetBallNum: targetBallNum,
    sbTargetLabel: q('[data-role="sb-target-label"]'),
    sbBreakWrap: q('[data-role="sb-break-wrap"]'),
    sbBreak: q('[data-role="sb-break"]'),
    sbRemWrap: q('[data-role="sb-rem-wrap"]'),
    sbRemPrefix: q('[data-role="sb-rem-prefix"]'),
    sbRem: q('[data-role="sb-rem"]'),
    sbC8Strip: q('[data-role="sb-c8-strip"]'),
    sbC8Balls,
    sbDuelSpec: q('[data-role="sb-duel-spec"]'),
    sbDuelSpecCount: q('[data-role="sb-duel-spec-count"]'),
    sbDuelClock: q('[data-role="sb-duel-clock"]'),
    sbDuelClockVal: q('[data-role="sb-duel-clock-val"]'),
    sbDuelNet: q('[data-role="sb-duel-net"]'),
    sbDuelNetDot: q('[data-role="sb-duel-net-dot"]'),
    sbDuelNetMs: q('[data-role="sb-duel-net-ms"]'),
    sbChase: q('[data-role="sb-chase"]'),
    sbChaseTag: q('[data-role="sb-chase-tag"]'),
    sbChaseCells,
    sbChaseBalls,
    sbChaseSpec: q('[data-role="sb-chase-spec"]'),
    sbChaseSpecCount: q('[data-role="sb-chase-spec-count"]'),
    sbChaseClock: q('[data-role="sb-chase-clock"]'),
    sbChaseClockVal: q('[data-role="sb-chase-clock-val"]'),
    sbChaseNet: q('[data-role="sb-chase-net"]'),
    sbChaseNetDot: q('[data-role="sb-chase-net-dot"]'),
    sbChaseNetMs: q('[data-role="sb-chase-net-ms"]'),
    stanceWalk: qb('[data-role="toolbar"] button[data-stance="walk"]'),
    stanceMid: qb('[data-role="toolbar"] button[data-role="stance-mid"]'),
    stanceOverhead: qb('[data-role="toolbar"] button[data-stance="overhead"]'),
    toolbarUtils: q('[data-role="toolbar-utils"]'),
    btnReplay: qb('[data-role="toolbar"] button[data-act="replay"]'),
    btnUndo: qb('[data-role="toolbar"] button[data-act="undo"]'),
    btnRerack: qb('[data-role="toolbar"] button[data-act="rerack"]'),
    btnRetryChallenge: qb('[data-role="toolbar"] button[data-act="retry-challenge"]'),
    btnRest: qb('[data-role="topright"] button[data-act="cycle-rest"]'),
    restLabel: q('[data-role="rest-label"]'),
    btnHelp: qb('[data-role="topright"] button[data-act="toggle-help"]'),
    emoteBar: q('[data-role="emote-bar"]'),
    emoteBtns,
    btnMuteEmotes: qb('[data-role="emote-bar"] button[data-act="toggle-mute-emotes"]'),
    disruptBar: q('[data-role="disrupt-bar"]'),
    btnSmokeDisrupt: qb('[data-role="disrupt-bar"] button[data-act="trigger-smoke"]'),
    smokeStickPaper: q('[data-role="smoke-paper"]'),
    smokeStickEmber: q('[data-role="smoke-ember"]'),
    smokeStickFilter: q('[data-role="smoke-filter"]'),
    smokeStickBand: q('[data-role="smoke-band"]'),
    smokeLabel: q('[data-role="smoke-label"]'),
    smokeCount: q('[data-role="smoke-count"]'),
    btnChalkDust: qb('[data-role="disrupt-bar"] button[data-act="trigger-chalk-dust"]'),
    chalkDustPct: q('[data-role="chalk-dust-pct"]'),
    power: q('[data-role="power"]'),
    powerTrack: q('[data-role="power-track"]'),
    powerLabel: q('[data-role="power-label"]'),
    powerFill: q('[data-role="power-fill"]'),
    powerKnob: q('[data-role="power-knob"]'),
    powerVal: q('[data-role="power-val"]'),
    walkPad: q('[data-role="walk-pad"]'),
    walkPadRing: q('[data-role="walk-pad-ring"]'),
    walkPadKnob: q('[data-role="walk-pad-knob"]'),
    spin: q('[data-role="spin"]'),
    spinPad: q('[data-role="spin-pad"]'),
    spinDot: q('[data-role="spin-dot"]'),
    spinFabDot: q('[data-role="spin-fab-dot"]'),
    elevVal: q('[data-role="elev-val"]'),
    spinFabElev: q('[data-role="spin-fab-elev"]'),
    nomBar: q('[data-role="nombar"]'),
    nomLabel: q('[data-role="nom-label"]'),
    nomBtns,
    actionDock: q('[data-role="action-dock"]'),
    btnConfirmPlace: qb('[data-role="action-dock"] button[data-act="confirm-place"]'),
    btnAutoPlace: qb('[data-role="action-dock"] button[data-act="auto-place"]'),
    autoPlaceLabel: q('[data-role="auto-place-label"]'),
    btnCancelStroke: qb('[data-role="action-dock"] button[data-act="cancel-stroke"]'),
    btnCancelSmokeAim: qb('[data-role="action-dock"] button[data-act="cancel-smoke-aim"]'),
    btnNudgeLeft: qb('[data-role="action-dock"] button[data-act="nudge-left"]'),
    btnFineAim: qb('[data-role="action-dock"] button[data-act="fine-aim"]'),
    btnSightFocus: qb('[data-role="action-dock"] button[data-act="sight-focus"]'),
    btnFeather: qb('[data-role="action-dock"] button[data-act="feather"]'),
    btnNudgeRight: qb('[data-role="action-dock"] button[data-act="nudge-right"]'),
    btnEnterAim: qb('[data-role="action-dock"] button[data-role="enter-aim"]'),
    dockStatus: q('[data-role="dock-status"]'),
    cardHud: q('[data-role="card-hud"]'),
    cardStatus: q('[data-role="card-status"]'),
    cardHand: q('[data-role="card-hand"]'),
  };
}

export interface TableHudSyncContext {
  readonly hudEl: HTMLElement;
  readonly nodes: HudNodes;
  readonly helpOpen: boolean;
  readonly spinExpanded: boolean;
  readonly powerDragging: boolean;
  readonly powerFrac: number;
  readonly powerCancelZone: boolean;
  readonly stanceMidMode: 'down' | 'broadcast';
  readonly setStanceMidMode: (mode: 'down' | 'broadcast') => void;
  readonly isHubOpen: () => boolean;
  readonly syncFlukePrompt: (view: HudState['flukePrompt']) => void;
}

export function renderTableHudNodes(st: HudState, ctx: TableHudSyncContext): void {
  const g = st.game;
  if (!g) return;
  const spec = getVariant(g.variant);
  const touchUi = st.viewport.touchCapable || st.viewport.compactHud;
  const n = ctx.nodes;

  ctx.hudEl.dataset.declutter = st.drawing ? 'drawing' : st.sightFocus ? 'focus' : 'none';

  const modeCaps = MODE_CAPABILITIES[st.mode];
  const isChallengeMode = modeCaps.isChallenge;
  const isChase = spec.family === 'chase' && modeCaps.usesChasePayoutStrip;
  n.sbDuel.classList.toggle('hidden', isChase);
  n.sbChase.classList.toggle('hidden', !isChase);

  const onlineMode = st.mode === 'online';
  const isSpectator = st.role === 'spectator';
  const isConnected = st.connection === 'connected';
  const rttLabel = `${st.rttMs}ms`;
  const showSpecPill = onlineMode && (st.spectators.length > 0 || isSpectator);
  const specTooltip =
    st.spectators.length > 0
      ? `观战 (${st.spectators.length}): ${st.spectators.map((s) => s.name).join('、')}`
      : '观战中';

  let bannerText = '';
  let bannerTone: 'gold' | 'warn' | 'foul' = 'gold';

  if (!isChase) {
    n.sbDuelSpec.classList.toggle('hidden', !showSpecPill);
    if (showSpecPill) {
      n.sbDuelSpec.classList.toggle('is-spectating', isSpectator);
      n.sbDuelSpecCount.textContent = String(st.spectators.length);
      n.sbDuelSpec.title = specTooltip;
    }

    n.sbDuelNet.classList.toggle('hidden', !onlineMode);
    if (onlineMode) {
      n.sbDuelNetDot.classList.toggle('online', isConnected);
      n.sbDuelNetMs.textContent = rttLabel;
    }

    if (st.mode === 'exam' && st.activeExam) {
      const ex = st.activeExam;
      const def = getExamDef(ex.examId);
      n.sbP0.classList.toggle('is-active', !ex.finished);
      n.sbP1.classList.remove('is-active');
      n.sbP0Name.textContent = st.players[0]?.name || '考生';
      n.sbP1Name.textContent = def.shortLabel;
      n.sbS0.textContent = String(ex.score);
      n.sbS1.textContent = '100';
      n.sbF0.textContent = '';
      n.sbCenterSep.classList.add('hidden');
      n.sbBo.textContent = `考级 ${ex.stepIndex + 1}/${ex.totalSteps}`;
      n.sbF1.textContent = '';
      updateSuitBadge(n.sbP0Suit, null);
      updateSuitBadge(n.sbP1Suit, null);
      bannerText = ex.step.goalText;
      bannerTone = 'gold';

      if (spec.family === 'snooker') {
        const targetInfo = describeTarget(g, st.nominated);
        n.sbTargetDot.classList.remove('hidden');
        n.sbTargetDot.style.background = targetInfo.color;
        n.sbTargetBall.classList.add('hidden');
        n.sbTargetLabel.textContent = targetInfo.label;
        n.sbBreakWrap.classList.toggle('hidden', g.breakPts <= 0);
        if (g.breakPts > 0) n.sbBreak.textContent = String(g.breakPts);
        n.sbRemWrap.classList.remove('hidden');
        n.sbRemPrefix.textContent = '余';
        n.sbRem.textContent = String(pointsRemaining(g));
        n.sbC8Strip.classList.add('hidden');
      } else {
        const targets = ballsOn(g);
        const lowest = targets[0] ?? -1;
        n.sbTargetDot.classList.add('hidden');
        n.sbBreakWrap.classList.add('hidden');
        n.sbRemWrap.classList.add('hidden');
        if (lowest > 0) {
          updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, lowest, { target: true });
          n.sbTargetLabel.textContent = `${lowest}号`;
        } else {
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = '完成';
        }
        n.sbC8Strip.classList.toggle('hidden', targets.length <= 1);
        for (let i = 0; i < 7; i++) {
          const slot = n.sbC8Balls[i];
          if (i < targets.length) {
            updateMiniBall(slot, spec, targets[i], { target: targets[i] === lowest });
          } else {
            slot.el.classList.add('hidden');
          }
        }
      }
    } else if (st.mode === 'daily' && st.activeDaily) {
      const d = st.activeDaily;
      n.sbP0.classList.toggle('is-active', !d.finished);
      n.sbP1.classList.remove('is-active');
      n.sbP0Name.textContent = st.players[0]?.name || '挑战者';
      n.sbP1Name.textContent = '标准杆';
      n.sbS0.textContent = String(d.shotsTaken);
      n.sbS1.textContent = String(d.spec.parShots);
      n.sbF0.textContent = '';
      n.sbCenterSep.classList.add('hidden');
      n.sbBo.textContent = `每日残局 · PAR ${d.spec.parShots}`;
      n.sbF1.textContent = '';
      updateSuitBadge(n.sbP0Suit, null);
      updateSuitBadge(n.sbP1Suit, null);
      bannerText = `每日残局 · 第 ${d.shotsTaken} 杆 / Par ${d.spec.parShots}`;
      bannerTone = 'gold';

      if (spec.family === 'snooker') {
        const targetInfo = describeTarget(g, st.nominated);
        n.sbTargetDot.classList.remove('hidden');
        n.sbTargetDot.style.background = targetInfo.color;
        n.sbTargetBall.classList.add('hidden');
        n.sbTargetLabel.textContent = targetInfo.label;
        n.sbBreakWrap.classList.add('hidden');
        n.sbRemWrap.classList.remove('hidden');
        n.sbRemPrefix.textContent = '余';
        n.sbRem.textContent = String(pointsRemaining(g));
        n.sbC8Strip.classList.add('hidden');
      } else {
        const targets = ballsOn(g);
        const lowest = targets[0] ?? -1;
        n.sbTargetDot.classList.add('hidden');
        n.sbBreakWrap.classList.add('hidden');
        n.sbRemWrap.classList.add('hidden');
        if (lowest > 0) {
          updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, lowest, { target: true });
          n.sbTargetLabel.textContent = `${lowest}号`;
        } else {
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = '清台';
        }
        n.sbC8Strip.classList.toggle('hidden', targets.length <= 1);
        for (let i = 0; i < 7; i++) {
          const slot = n.sbC8Balls[i];
          if (i < targets.length) {
            updateMiniBall(slot, spec, targets[i], { target: targets[i] === lowest });
          } else {
            slot.el.classList.add('hidden');
          }
        }
      }
    } else if (st.mode === 'ghost' && st.activeGhost) {
      const gh = st.activeGhost.ghost;
      n.sbP0.classList.toggle('is-active', !gh.over);
      n.sbP1.classList.remove('is-active');
      n.sbP0Name.textContent = st.players[0]?.name || '挑战者';
      n.sbP1Name.textContent = '幽灵 (Ghost)';
      n.sbS0.textContent = String(gh.playerRacks);
      n.sbS1.textContent = String(gh.ghostRacks);
      n.sbF0.textContent = '';
      n.sbCenterSep.classList.add('hidden');
      n.sbBo.textContent = `GHOST · 抢${gh.raceTo}`;
      n.sbF1.textContent = '';
      updateSuitBadge(n.sbP0Suit, null);
      updateSuitBadge(n.sbP1Suit, null);
      if (gh.currentStreak > 0) {
        bannerText = `打幽灵 · 当前连清 ${gh.currentStreak} 盘`;
        bannerTone = 'gold';
      }
      const targets = ballsOn(g);
      const lowest = targets[0] ?? -1;
      n.sbTargetDot.classList.add('hidden');
      n.sbBreakWrap.classList.add('hidden');
      n.sbRemWrap.classList.add('hidden');
      if (lowest > 0) {
        updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, lowest, { target: true });
        n.sbTargetLabel.textContent = `${lowest}号`;
      } else {
        n.sbTargetBall.classList.add('hidden');
        n.sbTargetLabel.textContent = '本盘结束';
      }
      n.sbC8Strip.classList.toggle('hidden', targets.length <= 1);
      for (let i = 0; i < 7; i++) {
        const slot = n.sbC8Balls[i];
        if (i < targets.length) {
          updateMiniBall(slot, spec, targets[i], { target: targets[i] === lowest });
        } else {
          slot.el.classList.add('hidden');
        }
      }
    } else {
      const p0 = st.players[0]?.name || 'Player 1';
      const p1 = st.players[1]?.name || 'Player 2';
      n.sbP0.classList.toggle('is-active', g.turn === 0 && g.phase !== 'over');
      n.sbP1.classList.toggle('is-active', g.turn === 1 && g.phase !== 'over');
      n.sbP0Name.textContent = p0;
      n.sbP1Name.textContent = p1;
      n.sbS0.textContent = String(g.scores[0]);
      n.sbS1.textContent = String(g.scores[1]);
      n.sbF0.textContent = String(g.frames[0]);
      n.sbCenterSep.classList.remove('hidden');
      n.sbBo.textContent = ` · BO${st.bestOf} · `;
      n.sbF1.textContent = String(g.frames[1]);

      if (spec.family === 'snooker') {
        updateSuitBadge(n.sbP0Suit, null);
        updateSuitBadge(n.sbP1Suit, null);

        const targetInfo = describeTarget(g, st.nominated);
        n.sbTargetDot.classList.remove('hidden');
        n.sbTargetDot.style.background = targetInfo.color;
        n.sbTargetBall.classList.add('hidden');
        n.sbTargetLabel.textContent = targetInfo.label;

        n.sbBreakWrap.classList.toggle('hidden', g.breakPts <= 0);
        if (g.breakPts > 0) n.sbBreak.textContent = String(g.breakPts);

        const rem = pointsRemaining(g);
        n.sbRemWrap.classList.remove('hidden');
        n.sbRemPrefix.textContent = '余';
        n.sbRem.textContent = String(rem);
        n.sbC8Strip.classList.add('hidden');

        const diff = Math.abs(g.scores[0] - g.scores[1]);
        if (g.phase !== 'over' && g.freeBall) {
          bannerText = '自由球权 · 可指定任意彩球';
          bannerTone = 'gold';
        } else if (g.phase !== 'over' && diff > rem) {
          bannerText = `需做斯诺克 · 差 ${diff - rem} 分`;
          bannerTone = 'warn';
        }
      } else {
        updateSuitBadge(n.sbP0Suit, g.suits[0] ?? 'open');
        updateSuitBadge(n.sbP1Suit, g.suits[1] ?? 'open');
        n.sbBreakWrap.classList.add('hidden');
        n.sbTargetDot.classList.add('hidden');

        const activeSuit = g.suits[g.turn] ?? 'open';
        if (g.phase === 'over') {
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = '本局结束';
          n.sbRemWrap.classList.add('hidden');
          n.sbC8Strip.classList.add('hidden');
        } else if (activeSuit === 'open') {
          n.sbTargetBall.classList.add('hidden');
          n.sbTargetLabel.textContent = '自由球';
          n.sbRemWrap.classList.remove('hidden');
          n.sbRemPrefix.textContent = '余';
          n.sbRem.textContent = `${pointsRemaining(g)}球`;
          n.sbC8Strip.classList.add('hidden');
        } else {
          const rangeStart = activeSuit === 'solids' ? 1 : 9;
          const rangeEnd = activeSuit === 'solids' ? 7 : 15;
          const left: number[] = [];
          for (let b = rangeStart; b <= rangeEnd; b++) {
            if (g.on[b]) left.push(b);
          }
          if (left.length === 0) {
            updateMiniBall({ el: n.sbTargetBall, num: n.sbTargetBallNum }, spec, 8, { target: true });
            n.sbTargetLabel.textContent = '黑8';
            n.sbRemWrap.classList.add('hidden');
            n.sbC8Strip.classList.add('hidden');
          } else {
            n.sbTargetBall.classList.add('hidden');
            n.sbTargetLabel.textContent = activeSuit === 'solids' ? '全色' : '花色';
            n.sbRemWrap.classList.add('hidden');
            n.sbC8Strip.classList.remove('hidden');
            for (let i = 0; i < 7; i++) {
              const slot = n.sbC8Balls[i];
              if (i < left.length) {
                updateMiniBall(slot, spec, left[i]);
              } else {
                slot.el.classList.add('hidden');
              }
            }
          }
        }
      }
    }
  } else {
    const cfg = spec.chase!;
    n.sbChase.dataset.players = String(g.playerCount);
    n.sbChaseTag.textContent = `追分 R${g.frameNo}/${st.bestOf}`;

    for (let i = 0; i < MAX_PLAYERS; i++) {
      const cell = n.sbChaseCells[i];
      if (i >= g.playerCount) {
        cell.root.classList.add('hidden');
        continue;
      }
      cell.root.classList.remove('hidden');
      cell.root.classList.toggle('is-active', g.turn === i && g.phase !== 'over');
      cell.name.textContent = st.players[i]?.name || `Player ${i + 1}`;
      const wins = g.frames[i] ?? 0;
      cell.wins.classList.toggle('hidden', wins <= 0);
      if (wins > 0) cell.wins.textContent = `胜${wins}`;
      const score = g.scores[i] ?? 0;
      cell.score.textContent = formatSigned(score);
      cell.score.classList.toggle('pos', score > 0);
      cell.score.classList.toggle('neg', score < 0);

      const delta = g.lastDeltas[i] ?? 0;
      cell.delta.classList.toggle('hidden', delta === 0);
      if (delta !== 0) {
        cell.delta.textContent = formatSigned(delta);
        cell.delta.classList.toggle('pos', delta > 0);
        cell.delta.classList.toggle('neg', delta < 0);
      }
    }

    const lowest = ballsOn(g)[0] ?? -1;
    for (let i = 0; i < 9; i++) {
      const b = i + 1;
      const slot = n.sbChaseBalls[i];
      if (b > cfg.objectCount) {
        slot.el.classList.add('hidden');
        continue;
      }
      updateMiniBall(slot, spec, b, {
        potted: !g.on[b],
        target: b === lowest,
        money: b === cfg.moneyBall,
      });
    }

    n.sbChaseSpec.classList.toggle('hidden', !showSpecPill);
    if (showSpecPill) {
      n.sbChaseSpec.classList.toggle('is-spectating', isSpectator);
      n.sbChaseSpecCount.textContent = String(st.spectators.length);
      n.sbChaseSpec.title = specTooltip;
    }

    n.sbChaseNet.classList.toggle('hidden', !onlineMode);
    if (onlineMode) {
      n.sbChaseNetDot.classList.toggle('online', isConnected);
      n.sbChaseNetMs.textContent = rttLabel;
    }

    const consec = g.consecFouls[g.turn] ?? 0;
    if (g.phase !== 'over' && consec > 0) {
      bannerText = `连犯 ${consec}/3 · 三连犯判负`;
      bannerTone = 'foul';
    }
  }

  if (!bannerText && st.mode === 'tour' && st.activeTour && g.phase !== 'over') {
    const ev = getTourEvent(st.activeTour.run.eventId);
    const roundLabel =
      st.activeTour.run.round === 0 ? '1/4 决赛' : st.activeTour.run.round === 1 ? '半决赛' : '冠军决赛';
    bannerText = `${ev.title} · ${roundLabel}`;
    bannerTone = 'gold';
  }

  if (st.phase.kind === 'place') {
    const zone = g.inHandZone ?? (spec.table.marking === 'baulkD' ? 'd' : 'kitchen');
    bannerText = zone === 'd' ? 'D区摆球' : zone === 'kitchen' ? '开球线后摆球' : '全台自由球';
    bannerTone = 'gold';
  }

  n.eventBanner.textContent = bannerText;
  n.eventBanner.dataset.tone = bannerTone;
  n.eventBanner.classList.toggle('is-visible', bannerText.length > 0);

  const useBroadcastStance =
    isSpectator ||
    st.phase.kind === 'wait' ||
    (st.phase.kind === 'stroke' && st.phase.seat !== st.seat && !st.phase.replay);
  const nextMidMode: 'down' | 'broadcast' = useBroadcastStance ? 'broadcast' : 'down';
  if (ctx.stanceMidMode !== nextMidMode) {
    ctx.setStanceMidMode(nextMidMode);
    n.stanceMid.dataset.stance = nextMidMode;
    n.stanceMid.dataset.tip = nextMidMode === 'broadcast' ? '导播视角 (2)' : '伏身瞄准 (2 切换)';
    n.stanceMid.innerHTML =
      nextMidMode === 'broadcast' ? `${ICONS.broadcast}<span>导播</span>` : `${ICONS.down}<span>瞄准</span>`;
  }
  n.stanceWalk.classList.toggle('is-active', st.cameraMode === 'walk');
  n.stanceMid.classList.toggle(
    'is-active',
    nextMidMode === 'broadcast'
      ? st.cameraMode === 'broadcast' || st.cameraMode === 'follow'
      : st.cameraMode === 'down',
  );
  n.stanceOverhead.classList.toggle('is-active', st.cameraMode === 'overhead');

  const isSoloMode = modeCaps.isSolo;
  const showEmoteBar =
    !isSoloMode && !isSpectator && st.phase.kind !== 'frameOver' && st.phase.kind !== 'decide' && !st.sightFocus;
  n.emoteBar.classList.toggle('hidden', !showEmoteBar);
  if (showEmoteBar) {
    const onCooldown = performance.now() < st.emoteCooldownUntil;
    const flukePending = Boolean(st.flukePrompt?.activeForLocal);
    for (const [id, btn] of n.emoteBtns.entries()) {
      const isApolPending = id === 'apologize' && flukePending;
      btn.disabled = onCooldown && !isApolPending;
      btn.classList.toggle('is-active', isApolPending);
    }
    const muted = st.settings.muteOpponentEmotes;
    n.btnMuteEmotes.classList.toggle('is-active', muted);
    n.btnMuteEmotes.textContent = muted ? '已屏蔽' : '屏蔽';
  }
  ctx.syncFlukePrompt(st.paused || ctx.isHubOpen() ? null : st.flukePrompt);

  const d = st.disruption;
  const showDisruptBar = d.visible && !st.sightFocus;
  n.disruptBar.classList.toggle('hidden', !showDisruptBar);
  n.disruptBar.classList.toggle('with-emote', showEmoteBar);
  if (showDisruptBar) {
    const brand = CIGARETTE_BRANDS.find((b) => b.id === d.cigaretteId) ?? CIGARETTE_BRANDS[0];
    const frac = d.puffsTotal > 0 ? Math.max(0.08, d.puffsRemaining / d.puffsTotal) : 0.08;
    n.smokeStickFilter.style.background = `#${brand.filterColor.toString(16).padStart(6, '0')}`;
    n.smokeStickBand.style.background = `#${brand.bandColor.toString(16).padStart(6, '0')}`;
    n.smokeStickPaper.style.background = `#${brand.paperColor.toString(16).padStart(6, '0')}`;
    n.smokeStickPaper.style.width = d.stubbedOut ? '2px' : `${Math.round(frac * 24)}px`;
    n.smokeStickEmber.classList.toggle('is-out', d.stubbedOut);
    n.btnSmokeDisrupt.classList.toggle('is-stubbed', d.stubbedOut);
    n.btnSmokeDisrupt.classList.toggle('is-active', Boolean(d.smokeAiming));
    n.btnSmokeDisrupt.disabled = !d.canSmoke && !d.smokeAiming;
    n.smokeLabel.textContent = d.smokeAiming
      ? '点击确认吐烟'
      : d.stubbedOut
        ? `${d.brandShortLabel}·已掐灭`
        : d.brandShortLabel;
    n.smokeCount.textContent = d.smokeAiming
      ? touchUi
        ? '点台面吐烟'
        : 'Esc取消'
      : `${d.puffsRemaining}/${d.puffsTotal}`;

    const stockPct = Math.round(d.chalkStock * 100);
    n.btnChalkDust.disabled = !d.canDustChalk;
    n.btnChalkDust.classList.toggle('is-empty', stockPct <= 0);
    n.chalkDustPct.textContent = stockPct <= 0 ? '已磕光' : `${stockPct}%`;
  }

  const showPracticeUtils = st.mode === 'practice';
  const hasAnyUtil = st.canReplay || showPracticeUtils || isChallengeMode;
  n.toolbarUtils.classList.toggle('hidden', !hasAnyUtil);
  n.btnReplay.classList.toggle('hidden', !st.canReplay);
  n.btnUndo.classList.toggle('hidden', !showPracticeUtils);
  n.btnUndo.disabled = !st.canUndo;
  n.btnRerack.classList.toggle('hidden', !showPracticeUtils);
  n.btnRetryChallenge.classList.toggle('hidden', !isChallengeMode);

  const showAimControls = st.phase.kind === 'aim' && (st.phase.stance === 'down' || st.phase.stance === 'overhead');
  n.btnRest.classList.toggle('hidden', !showAimControls);
  if (showAimControls) {
    const postureMeta = getBridgePostureMeta(st.bridgePosture);
    const lockSuffix = st.restPreference === 'auto' ? '' : st.restPreference === 'rest' ? ' · 架杆' : ' · 徒手';
    n.restLabel.textContent = `${postureMeta.label}${lockSuffix}`;
    n.btnRest.classList.toggle('is-active', st.usingRest);
  }
  n.btnHelp.classList.toggle('is-active', ctx.helpOpen);

  const showPower = showAimControls;
  n.power.classList.toggle('hidden', !showPower);
  const showWalkPad =
    touchUi &&
    !showPower &&
    st.cameraMode === 'walk' &&
    !st.drawing &&
    !st.sightFocus &&
    st.phase.kind !== 'frameOver' &&
    st.phase.kind !== 'decide' &&
    st.phase.kind !== 'place';
  n.walkPad.classList.toggle('hidden', !showWalkPad);
  n.power.classList.toggle('is-active', st.drawing);
  const maxCueSpeed = st.maxCueSpeed || spec.table.maxCueSpeed;
  const pct = st.drawing ? Math.min(100, Math.max(0, (st.power / maxCueSpeed) * 100)) : 0;
  const railCancelZone = st.drawing && ctx.powerDragging && (ctx.powerCancelZone || ctx.powerFrac <= 0.06);
  const shiftCancelZone = st.drawing && st.shiftPullActive && st.shiftPullCancelZone && st.shiftPullCharged;
  const shiftArming = st.drawing && st.shiftPullActive && !st.shiftPullCharged && st.shiftPullCancelZone;
  const cancelZone = railCancelZone || shiftCancelZone;
  n.power.classList.toggle('is-cancel', cancelZone);
  n.powerLabel.textContent = cancelZone ? '取消' : shiftArming ? '后拉' : st.drawing ? '松手' : '拉杆';
  n.powerFill.style.height = `${pct.toFixed(1)}%`;
  n.powerKnob.style.top = `${pct.toFixed(1)}%`;
  n.powerVal.textContent = st.drawing ? `${st.power.toFixed(1)}m/s` : '0.0';

  n.spin.classList.toggle('hidden', !showAimControls);
  n.spin.classList.toggle('is-expanded', ctx.spinExpanded);
  const sx = `${(50 + (st.aimOa / 1) * 42).toFixed(1)}%`;
  const sy = `${(50 - (st.aimOb / 1) * 42).toFixed(1)}%`;
  n.spinDot.style.left = sx;
  n.spinDot.style.top = sy;
  n.spinDot.classList.toggle('warn', st.aimMiscue);
  n.spinFabDot.style.left = sx;
  n.spinFabDot.style.top = sy;
  n.spinFabDot.classList.toggle('warn', st.aimMiscue);
  const deg = Math.round((st.aimEl * 180) / Math.PI);
  n.elevVal.textContent = `仰角 ${deg}°`;
  n.spinFabElev.textContent = `${deg}°`;

  const isSnooker = g.variant === 'snooker';
  const needColourNom = isSnooker && st.phase.kind === 'aim' && g.phase === 'reds' && g.onColour;
  const needFreeNom = isSnooker && st.phase.kind === 'aim' && g.freeBall;
  const showNom = needColourNom || needFreeNom;
  n.nomBar.classList.toggle('hidden', !showNom);
  if (showNom) {
    n.nomLabel.textContent = needFreeNom ? '自由球指定' : '指定彩球';
    for (let c = YELLOW; c <= BLACK; c++) {
      const btn = n.nomBtns.get(c);
      if (!btn) continue;
      btn.classList.toggle('hidden', !g.on[c]);
      btn.classList.toggle('is-active', st.nominated === c);
    }
  }

  const phase = st.phase;
  const isPlace = phase.kind === 'place';
  const isAim = phase.kind === 'aim';
  const isAimDrawing = isAim && st.drawing;
  const isAimDown = isAim && !st.drawing && phase.stance === 'down';
  const isAimOver = isAim && !st.drawing && phase.stance === 'overhead';
  const isAimWalk = isAim && !st.drawing && phase.stance === 'walk';

  n.btnConfirmPlace.classList.toggle('hidden', !(isPlace && touchUi));
  if (isPlace) {
    n.btnConfirmPlace.disabled = !phase.valid;
    const zone = g.inHandZone ?? (spec.table.marking === 'baulkD' ? 'd' : 'kitchen');
    n.autoPlaceLabel.textContent =
      g.shotNo === 0 && zone !== 'anywhere' ? '标准开球位' : zone === 'kitchen' ? '线后摆球' : '智能摆球';
  }
  n.btnAutoPlace.classList.toggle('hidden', !isPlace);

  const isSmokeAiming = Boolean(d.smokeAiming);
  n.btnCancelStroke.classList.toggle('hidden', !isAimDrawing);
  n.btnCancelSmokeAim.classList.toggle('hidden', !isSmokeAiming);
  n.btnNudgeLeft.classList.toggle('hidden', !(isAimDown || isAimOver));
  n.btnFineAim.classList.toggle('hidden', !(isAimDown || isAimOver));
  n.btnFineAim.classList.toggle('is-active', st.fineAim);
  n.btnSightFocus.classList.toggle('hidden', !isAimDown);
  n.btnSightFocus.classList.toggle('is-active', st.sightFocus);
  n.btnFeather.classList.toggle('hidden', !isAimDown);
  n.btnNudgeRight.classList.toggle('hidden', !(isAimDown || isAimOver));
  n.btnEnterAim.classList.toggle('hidden', !isAimWalk);

  let statusText = '';
  if (phase.kind === 'stroke' && phase.replay) {
    statusText = '回放中';
  } else if (isSpectator) {
    if (phase.kind === 'stroke') {
      const strikerName = st.players[phase.seat]?.name || `Player ${phase.seat + 1}`;
      statusText = `观战中 · ${strikerName} 出杆`;
    } else if (phase.kind === 'spectate') {
      const activeName = st.players[g.turn]?.name || `Player ${g.turn + 1}`;
      statusText = g.inHand ? `观战中 · ${activeName} 摆球中` : `观战中 · 轮到 ${activeName} 击球`;
    }
  } else if (phase.kind === 'wait' && phase.aiThinking) {
    statusText = '对手思考中…';
  }
  n.dockStatus.classList.toggle('hidden', statusText.length === 0);
  if (statusText) n.dockStatus.textContent = statusText;

  const dockVisible = isPlace || isAim || isSmokeAiming || statusText.length > 0;
  n.actionDock.classList.toggle('hidden', !dockVisible);
}
