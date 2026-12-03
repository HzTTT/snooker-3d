import { BALL_COLOR, BALL_VALUE, BLACK, PHYS, YELLOW } from '../../shared/constants.ts';
import { BEST_OF } from '../../shared/protocol.ts';
import type { PlayerInfo } from '../../shared/protocol.ts';
import { pointsRemaining } from '../../shared/rules.ts';
import type { GameState } from '../../shared/rules.ts';
import type { QualityName } from '../render/engine.ts';
import type { CameraMode } from '../game/camera.ts';
import type {
  AiDifficulty, Callout, GameMode, GuideLevel, PlayPhase, PracticeDrill, ScreenState, Settings, Stance,
} from '../game/types.ts';

const BALL_LABEL_ZH: Record<number, string> = {
  16: '黄 2',
  17: '绿 3',
  18: '棕 4',
  19: '蓝 5',
  20: '粉 6',
  21: '黑 7',
};

function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export interface HudActions {
  onStartAi(name: string, bestOf: number, difficulty: AiDifficulty): void;
  onStartPractice(name: string, drill: PracticeDrill): void;
  onCreateOnline(name: string, bestOf: number): void;
  onJoinOnline(name: string, code: string): void;
  onRejoinOnline(): void;
  onLeaveToMenu(): void;
  onSetStance(stance: Stance): void;
  onAutoPlace(): void;
  onNominate(ball: number): void;
  onSetSpin(oa: number, ob: number): void;
  onAdjustElevation(deltaRad: number): void;
  onResetSpin(): void;
  onNudgeAim(deltaRad: number): void;
  onPowerPull(frac: number): void;
  onPowerRelease(frac: number): void;
  onPowerCancel(): void;
  onReplayLast(): void;
  onUndoPractice(): void;
  onRerackPractice(drill: PracticeDrill): void;
  onDecide(choice: 'play' | 'putBack' | 'replace'): void;
  onConcede(): void;
  onNextFrame(): void;
  onUpdateSettings(patch: Partial<Settings>): void;
  onTogglePause(): void;
}

export interface HudState {
  screen: ScreenState;
  mode: GameMode;
  roomCode: string;
  seat: number;
  bestOf: number;
  players: PlayerInfo[];
  game: GameState | null;
  phase: PlayPhase;
  cameraMode: CameraMode;
  aimEl: number;
  aimOa: number;
  aimOb: number;
  aimMiscue: boolean;
  nominated: number;
  power: number;
  drawing: boolean;
  canReplay: boolean;
  canUndo: boolean;
  paused: boolean;
  settings: Settings;
  connection: 'connected' | 'connecting' | 'offline';
  rttMs: number;
  savedRoomCode: string | null;
  initialJoinCode: string;
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;

  private menuTab: 'ai' | 'practice' | 'online' = 'ai';
  private selectedBestOf = 3;
  private selectedDiff: AiDifficulty = 'county';
  private selectedDrill: PracticeDrill = 'standard';
  private playerName = 'Player 1';
  private joinCode = '';

  private readonly menuEl: HTMLElement;
  private readonly lobbyEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly pauseEl: HTMLElement;
  private readonly decideEl: HTMLElement;
  private readonly overEl: HTMLElement;
  private readonly calloutEl: HTMLElement;
  private readonly toastEl: HTMLElement;

  private calloutTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private spinDragging = false;
  private powerDragging = false;
  private powerStartY = 0;
  private powerFrac = 0;
  private lastRoomKey = '';
  private lastSavedRoomCode: string | null = null;
  private readonly htmlCache = new Map<HTMLElement, string>();

  constructor(root: HTMLElement, actions: HudActions, initialJoinCode: string) {
    this.root = root;
    this.actions = actions;
    this.joinCode = initialJoinCode;
    if (initialJoinCode) this.menuTab = 'online';

    try {
      const saved = localStorage.getItem('snooker_player_name');
      if (saved) this.playerName = saved;
    } catch {
      this.playerName = 'Player 1';
    }

    this.root.innerHTML = `
      <div class="vignette"></div>
      <div class="menu-screen interactive" data-role="menu"></div>
      <div class="lobby-screen interactive hidden" data-role="lobby"></div>
      <div class="hidden" data-role="hud">
        <div class="hud-toolbar interactive" data-role="toolbar"></div>
        <div class="hud-top">
          <div class="scorebug" data-role="scorebug"></div>
          <div class="sub-strip" data-role="substrip"></div>
        </div>
        <div class="hud-topright interactive" data-role="topright"></div>
        <div class="power-gauge interactive" data-role="power">
          <div class="power-label" data-role="power-label">下拉出杆</div>
          <div class="power-track" data-role="power-track">
            <div class="power-tick" style="top:25%"></div>
            <div class="power-tick" style="top:50%"></div>
            <div class="power-tick" style="top:75%"></div>
            <div class="power-fill" data-role="power-fill"></div>
            <div class="power-knob" data-role="power-knob"></div>
          </div>
          <div class="power-val" data-role="power-val">0.0m/s</div>
        </div>
        <div class="hud-bottom">
          <div class="nom-bar interactive hidden" data-role="nombar"></div>
          <div class="hint-bar interactive" data-role="hintbar"></div>
        </div>
        <div class="spin-widget interactive" data-role="spin">
          <div class="spin-title">
            <span>击球点 SPIN</span>
            <button class="mini-btn" data-act="reset-spin" title="重置中心球 [X]">归中</button>
          </div>
          <div class="spin-pad" data-role="spin-pad">
            <div class="spin-safe"></div>
            <div class="spin-cross-h"></div>
            <div class="spin-cross-v"></div>
            <div class="spin-dot" data-role="spin-dot" style="left:50%;top:50%"></div>
          </div>
          <div class="elev-row">
            <button class="mini-btn" data-act="el-down">−</button>
            <span data-role="elev-val">仰角 3°</span>
            <button class="mini-btn" data-act="el-up">+</button>
          </div>
        </div>
      </div>
      <div class="callout" data-role="callout">
        <div class="callout-title" data-role="callout-title"></div>
        <div class="callout-sub" data-role="callout-sub"></div>
      </div>
      <div class="modal-backdrop interactive hidden" data-role="decide"></div>
      <div class="modal-backdrop interactive hidden" data-role="over"></div>
      <div class="modal-backdrop interactive hidden" data-role="pause"></div>
      <div class="toast" data-role="toast"></div>
    `;

    this.menuEl = this.q('[data-role="menu"]');
    this.lobbyEl = this.q('[data-role="lobby"]');
    this.hudEl = this.q('[data-role="hud"]');
    this.pauseEl = this.q('[data-role="pause"]');
    this.decideEl = this.q('[data-role="decide"]');
    this.overEl = this.q('[data-role="over"]');
    this.calloutEl = this.q('[data-role="callout"]');
    this.toastEl = this.q('[data-role="toast"]');

    this.bindSpinPad();
    this.bindPowerBar();
    this.bindGlobalClicks();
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

  showCallout(c: Callout, durationMs = 2400): void {
    this.q('[data-role="callout-title"]').textContent = c.title;
    this.q('[data-role="callout-sub"]').textContent = c.subtitle;
    this.calloutEl.className = `callout show ${c.tone}`;
    if (this.calloutTimer !== null) clearTimeout(this.calloutTimer);
    this.calloutTimer = setTimeout(() => {
      this.calloutEl.classList.remove('show');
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

  render(st: HudState): void {
    this.lastSavedRoomCode = st.savedRoomCode;
    this.syncSettingsMirror(st.settings);
    this.menuEl.classList.toggle('hidden', st.screen !== 'menu');
    this.lobbyEl.classList.toggle('hidden', st.screen !== 'lobby');
    this.hudEl.classList.toggle('hidden', st.screen !== 'table');

    if (st.screen === 'menu') {
      this.renderMenu(st.savedRoomCode);
      this.pauseEl.classList.add('hidden');
      this.decideEl.classList.add('hidden');
      this.overEl.classList.add('hidden');
      return;
    }

    if (st.screen === 'lobby') {
      this.renderLobby(st);
      this.pauseEl.classList.add('hidden');
      this.decideEl.classList.add('hidden');
      this.overEl.classList.add('hidden');
      return;
    }

    this.renderTableHud(st);
    this.renderDecideModal(st);
    this.renderFrameOverModal(st);
    this.renderPauseModal(st);
  }

  private renderMenu(savedRoomCode: string | null): void {
    const key = `${this.menuTab}|${this.selectedBestOf}|${this.selectedDiff}|${this.selectedDrill}|${savedRoomCode ?? ''}`;
    if (key === this.lastRoomKey && this.menuEl.children.length > 0) return;
    this.lastRoomKey = key;

    const rejoinHtml = savedRoomCode
      ? `<div class="rejoin-bar">
           <span>检测到未结束的联机房间 <strong>${savedRoomCode}</strong></span>
           <button class="btn btn-sm" data-act="rejoin">立即重连</button>
         </div>`
      : '';

    let bodyHtml = '';
    if (this.menuTab === 'ai') {
      bodyHtml = `
        <div class="field">
          <label>球手昵称</label>
          <input class="text-input" data-input="name" maxlength="16" value="${escapeAttr(this.playerName)}" placeholder="输入你的名字" />
        </div>
        <div class="field">
          <label>AI 对手水平</label>
          <div class="pill-row">
            ${(['club', 'county', 'pro'] as const)
              .map(
                (d) =>
                  `<button class="pill ${this.selectedDiff === d ? 'active' : ''}" data-diff="${d}">${
                    d === 'club' ? '俱乐部' : d === 'county' ? '郡级职业' : '克鲁斯堡大师'
                  }</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="field">
          <label>赛制 (抢局)</label>
          <div class="pill-row">
            ${BEST_OF.map(
              (n) => `<button class="pill ${this.selectedBestOf === n ? 'active' : ''}" data-bo="${n}">BO${n}</button>`,
            ).join('')}
          </div>
        </div>
        <button class="btn btn-primary" data-act="start-ai">进入克鲁斯堡球厅 · 开始对局</button>
      `;
    } else if (this.menuTab === 'practice') {
      bodyHtml = `
        <div class="field">
          <label>练习球型预设</label>
          <div class="pill-row">
            ${(
              [
                ['standard', '标准 147 开局'],
                ['lineup', '一字蛇彩练习'],
                ['colours', '六彩清台'],
              ] as const
            )
              .map(
                ([id, label]) =>
                  `<button class="pill ${this.selectedDrill === id ? 'active' : ''}" data-drill="${id}">${label}</button>`,
              )
              .join('')}
          </div>
        </div>
        <p class="modal-desc" style="margin: 8px 0 16px;">自由练球支持随时撤销上一杆 (Z)、重放击球轨迹 (R) 与切换球型预设。</p>
        <button class="btn btn-primary" data-act="start-practice">开始单人练习</button>
      `;
    } else {
      bodyHtml = `
        <div class="field">
          <label>球手昵称</label>
          <input class="text-input" data-input="name" maxlength="16" value="${escapeAttr(this.playerName)}" placeholder="输入你的名字" />
        </div>
        <div class="field">
          <label>创建双人房间 · 赛制</label>
          <div class="pill-row">
            ${BEST_OF.map(
              (n) => `<button class="pill ${this.selectedBestOf === n ? 'active' : ''}" data-bo="${n}">BO${n}</button>`,
            ).join('')}
          </div>
        </div>
        <button class="btn btn-primary" data-act="create-online">创建联机房间</button>
        <div class="divider">或加入好友房间</div>
        <div class="split-row">
          <input class="text-input code-input" data-input="code" maxlength="5" value="${escapeAttr(this.joinCode)}" placeholder="5位房间码" />
          <button class="btn" data-act="join-online">加入房间</button>
        </div>
      `;
    }

    this.menuEl.innerHTML = `
      <div class="menu-panel">
        <div class="brand-eyebrow">World Championship Table · 12FT</div>
        <h1 class="brand-title">SNOOKER · 斯诺克</h1>
        <p class="brand-sub">第一人称 3D 确定性物理引擎 · 完整斯诺克竞赛规则</p>
        ${rejoinHtml}
        <div class="mode-tabs">
          <button class="mode-tab ${this.menuTab === 'ai' ? 'active' : ''}" data-tab="ai">对战 AI</button>
          <button class="mode-tab ${this.menuTab === 'practice' ? 'active' : ''}" data-tab="practice">单人练习</button>
          <button class="mode-tab ${this.menuTab === 'online' ? 'active' : ''}" data-tab="online">双人联机</button>
        </div>
        ${bodyHtml}
        <div class="menu-footer">
          <span>左键蓄力 · Shift 精调 · Tab 俯视</span>
          <span>WPBSA Rules</span>
        </div>
      </div>
    `;
  }

  private renderLobby(st: HudState): void {
    const p0 = st.players[0];
    const p1 = st.players[1];
    this.setHtml(this.lobbyEl, `
      <div class="lobby-card">
        <div class="brand-eyebrow">等待对手加入 · BEST OF ${st.bestOf}</div>
        <div class="room-code">${st.roomCode || '-----'}</div>
        <p class="modal-desc">将房间码或邀请链接发送给好友，对方加入后立即开局。</p>
        <div class="seat-list">
          <div class="seat-row">
            <span><i class="dot ${p0?.online ? 'online' : ''}"></i>${escapeHtml(p0?.name || '房主')}</span>
            <span style="color: var(--brass-bright)">已入座</span>
          </div>
          <div class="seat-row">
            <span><i class="dot ${p1?.online ? 'online' : ''}"></i>${escapeHtml(p1?.name || '等待对手入座...')}</span>
            <span style="color: var(--muted)">${p1?.online ? '已入座' : '空位'}</span>
          </div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-primary" data-act="copy-invite">复制邀请链接</button>
          <button class="btn" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `);
  }

  private renderTableHud(st: HudState): void {
    const g = st.game;
    if (!g) return;
    const p0 = st.players[0]?.name || 'Player 1';
    const p1 = st.players[1]?.name || 'Player 2';
    const rem = pointsRemaining(g);
    const diff = Math.abs(g.scores[0] - g.scores[1]);
    const needSnookers = g.phase !== 'over' && diff > rem;

    this.setHtml(this.q('[data-role="scorebug"]'), `
      <div class="sb-player ${g.turn === 0 ? 'active' : ''}">
        <span class="turn-pip"></span><span>${escapeHtml(p0)}</span>
      </div>
      <div class="sb-points">${g.scores[0]}</div>
      <div class="sb-center">(${g.frames[0]}) · BO${st.bestOf} · (${g.frames[1]})</div>
      <div class="sb-points">${g.scores[1]}</div>
      <div class="sb-player right ${g.turn === 1 ? 'active' : ''}">
        <span>${escapeHtml(p1)}</span><span class="turn-pip"></span>
      </div>
    `);

    const targetInfo = describeTarget(g, st.nominated);
    const netTag =
      st.mode === 'online'
        ? `<span><i class="dot ${st.connection === 'connected' ? 'online' : ''}"></i>${st.rttMs}ms</span>`
        : '';
    this.setHtml(this.q('[data-role="substrip"]'), `
      <span>单杆 <strong>${g.breakPts}</strong></span>
      <span>台面剩余 <strong>${rem}</strong></span>
      <span>目标 <i class="ball-dot" style="background:${targetInfo.color}"></i><strong>${targetInfo.label}</strong></span>
      ${needSnookers ? `<span class="snooker-tag">需做斯诺克 (${diff - rem})</span>` : ''}
      ${netTag}
    `);

    const extraBtns = [
      st.canReplay ? `<button class="chip" data-act="replay">回放 [R]</button>` : '',
      st.mode === 'practice' ? `<button class="chip" data-act="undo" ${st.canUndo ? '' : 'disabled'}>撤销 [Z]</button>` : '',
      st.mode === 'practice' ? `<button class="chip" data-act="rerack">重摆</button>` : '',
    ].filter(Boolean);
    this.setHtml(this.q('[data-role="toolbar"]'), `
      <div class="hud-row">
        <button class="chip ${st.cameraMode === 'walk' ? 'active' : ''}" data-stance="walk">环视 [1]</button>
        <button class="chip ${st.cameraMode === 'down' ? 'active' : ''}" data-stance="down">瞄准 [2]</button>
        <button class="chip ${st.cameraMode === 'overhead' ? 'active' : ''}" data-stance="overhead">俯视 [Tab]</button>
      </div>
      ${extraBtns.length > 0 ? `<div class="hud-row">${extraBtns.join('')}</div>` : ''}
    `);

    const guideName = st.settings.guideLevel === 2 ? '辅助: 专业' : st.settings.guideLevel === 1 ? '辅助: 经典' : '辅助: 无';
    this.setHtml(this.q('[data-role="topright"]'), `
      <button class="chip" data-act="cycle-guide">${guideName} [G]</button>
      <button class="chip" data-act="pause">设置 [Esc]</button>
    `);

    const powerWrap = this.q('[data-role="power"]');
    const showPower = st.phase.kind === 'aim' && (st.phase.stance === 'down' || st.phase.stance === 'overhead');
    powerWrap.classList.toggle('hidden', !showPower);
    powerWrap.classList.toggle('active', st.drawing);
    const pct = st.drawing ? Math.min(100, Math.max(0, (st.power / PHYS.maxCueSpeed) * 100)) : 0;
    const cancelZone = st.drawing && this.powerDragging && this.powerFrac <= 0.06;
    powerWrap.classList.toggle('cancel', cancelZone);
    this.q('[data-role="power-label"]').textContent = cancelZone ? '松开取消' : st.drawing ? '松开出杆' : '下拉出杆';
    this.q('[data-role="power-fill"]').style.height = `${pct.toFixed(1)}%`;
    this.q('[data-role="power-knob"]').style.top = `${pct.toFixed(1)}%`;
    this.q('[data-role="power-val"]').textContent = st.drawing ? `${st.power.toFixed(1)}m/s` : '拉杆';

    const spinWrap = this.q('[data-role="spin"]');
    spinWrap.classList.toggle('hidden', st.phase.kind !== 'aim');
    const dot = this.q('[data-role="spin-dot"]');
    const sx = 50 + (st.aimOa / 1) * 42;
    const sy = 50 - (st.aimOb / 1) * 42;
    dot.style.left = `${sx.toFixed(1)}%`;
    dot.style.top = `${sy.toFixed(1)}%`;
    dot.classList.toggle('warn', st.aimMiscue);
    this.q('[data-role="elev-val"]').textContent = `仰角 ${Math.round((st.aimEl * 180) / Math.PI)}°`;

    const nomBar = this.q('[data-role="nombar"]');
    const needColourNom = st.phase.kind === 'aim' && g.phase === 'reds' && g.onColour;
    const needFreeNom = st.phase.kind === 'aim' && g.freeBall;
    if (needColourNom || needFreeNom) {
      nomBar.classList.remove('hidden');
      const balls: number[] = [];
      for (let c = YELLOW; c <= BLACK; c++) if (g.on[c]) balls.push(c);
      this.setHtml(nomBar, `
        <span class="nom-label">${needFreeNom ? '自由球指定' : '指定彩球'}</span>
        ${balls
          .map(
            (b) =>
              `<button class="nom-btn ${st.nominated === b ? 'active' : ''}" data-nom="${b}">
                <i class="ball-dot" style="background:${hexCss(BALL_COLOR[b])}"></i>${BALL_LABEL_ZH[b]}
              </button>`,
          )
          .join('')}
      `);
    } else {
      nomBar.classList.add('hidden');
    }

    const hint = this.q('[data-role="hintbar"]');
    if (st.phase.kind === 'place') {
      this.setHtml(hint, `
        <span>移动鼠标在 D 区摆放母球 · 左键确认 · <span class="kbd">Tab</span> 俯视精摆</span>
        <button class="mini-btn" data-act="auto-place">标准开球位 [Enter]</button>
      `);
    } else if (st.phase.kind === 'aim') {
      if (st.phase.stance === 'down') {
        this.setHtml(hint, st.drawing
          ? `<span>向下拉动调力度 · 松开即出杆 · 推回顶部或 <span class="kbd">右键</span> / <span class="kbd">Esc</span> 取消</span>`
          : `<button class="mini-btn" data-act="nudge-left">◂ 微调</button>
             <span>左键拖瞄准/抬视角 (<span class="kbd">Shift</span> 精调) · 右键环看 · 左侧拉杆或按住 <span class="kbd">Space</span> 出杆</span>
             <button class="mini-btn" data-act="nudge-right">微调 ▸</button>`);
      } else if (st.phase.stance === 'walk') {
        this.setHtml(hint, `<span><span class="kbd">WASD</span> 走动 · 拖拽环视 · 点击母球或按 <span class="kbd">Space</span> / <span class="kbd">2</span> 伏身瞄准</span>`);
      } else {
        this.setHtml(hint, `
          <button class="mini-btn" data-act="nudge-left">◂ 微调</button>
          <span>俯视直接点击/拖动球台瞄准 · 左侧拉杆或 <span class="kbd">Space</span> 出杆 · <span class="kbd">Tab</span> 回伏身</span>
          <button class="mini-btn" data-act="nudge-right">微调 ▸</button>
        `);
      }
    } else if (st.phase.kind === 'stroke') {
      this.setHtml(hint, st.phase.replay
        ? `<span>精彩回放中 · <span class="kbd">Tab</span> 切换俯视</span>`
        : `<span>球体运行中 · <span class="kbd">Tab</span> 切换俯视视角</span>`);
    } else if (st.phase.kind === 'wait') {
      this.setHtml(hint, st.phase.aiThinking
        ? `<span>对手正在观察球台与瞄准...</span>`
        : `<span>等待对手击球 · <span class="kbd">WASD</span> 自由观看</span>`);
    } else {
      this.setHtml(hint, '');
    }
  }

  private renderDecideModal(st: HudState): void {
    if (st.phase.kind !== 'decide') {
      this.decideEl.classList.add('hidden');
      return;
    }
    this.decideEl.classList.remove('hidden');
    const { canPutBack, missed } = st.phase;
    this.setHtml(this.decideEl, `
      <div class="modal-card">
        <h2>对手犯规 · 裁判裁决</h2>
        <p class="modal-desc">
          ${missed ? '对手未击中目标球，裁判宣判犯规并空杆 (Foul and a Miss)。你可以选择自己打、让对手原地续打，或将球复位让对手重打。' : '对手犯规。你可以从当前球形继续击球，或要求对手继续击打。'}
        </p>
        <div class="modal-actions">
          <button class="btn btn-primary" data-decide="play">自己从此处击球</button>
          ${canPutBack ? `<button class="btn" data-decide="putBack">让对手从此处续打 (Put Back)</button>` : ''}
          ${missed ? `<button class="btn" data-decide="replace">球形复位让对手重打 (Replace)</button>` : ''}
        </div>
      </div>
    `);
  }

  private renderFrameOverModal(st: HudState): void {
    if (st.phase.kind !== 'frameOver' || !st.game) {
      this.overEl.classList.add('hidden');
      return;
    }
    this.overEl.classList.remove('hidden');
    const g = st.game;
    const p0 = st.players[0]?.name || 'Player 1';
    const p1 = st.players[1]?.name || 'Player 2';
    const winnerName = st.phase.winner === 0 ? p0 : p1;
    const matchOver = st.phase.matchWinner >= 0;
    const myReady = st.mode === 'online' && Boolean(st.players[st.seat]?.ready);

    this.setHtml(this.overEl, `
      <div class="modal-card" style="text-align:center">
        <div class="brand-eyebrow">${matchOver ? 'MATCH COMPLETE · 比赛结束' : `FRAME ${g.frameNo} COMPLETE`}</div>
        <h2>${escapeHtml(winnerName)} 获胜</h2>
        <p class="modal-desc">
          本局比分 ${g.scores[0]} : ${g.scores[1]} · 总局分 (${g.frames[0]} : ${g.frames[1]})
        </p>
        <div class="modal-actions">
          <button class="btn btn-primary" data-act="next-frame" ${myReady ? 'disabled' : ''}>
            ${myReady ? '已准备，等待对手确认...' : matchOver ? '再来一场 (Rematch)' : '开始下一局 (Next Frame)'}
          </button>
          ${st.canReplay ? `<button class="btn" data-act="replay">回放决胜一杆</button>` : ''}
          <button class="btn" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `);
  }

  private renderPauseModal(st: HudState): void {
    if (!st.paused) {
      this.pauseEl.classList.add('hidden');
      return;
    }
    this.pauseEl.classList.remove('hidden');
    const s = st.settings;
    this.setHtml(this.pauseEl, `
      <div class="modal-card">
        <h2>设置与菜单</h2>
        <div class="setting-row">
          <span>画质预设</span>
          <div class="pill-row" style="width: 220px;">
            ${(['low', 'medium', 'high', 'ultra'] as QualityName[])
              .map((q) => `<button class="mini-btn ${s.quality === q ? 'btn-primary' : ''}" data-q="${q}">${q}</button>`)
              .join('')}
          </div>
        </div>
        <div class="setting-row">
          <span>瞄准辅助线</span>
          <div class="pill-row" style="width: 220px;">
            ${(
              [
                [0, '无'],
                [1, '经典'],
                [2, '专业'],
              ] as const
            )
              .map(
                ([lvl, label]) =>
                  `<button class="mini-btn ${s.guideLevel === lvl ? 'btn-primary' : ''}" data-guide="${lvl}">${label}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="setting-row">
          <span>主音量 (${Math.round(s.volume * 100)}%)</span>
          <input type="range" min="0" max="100" value="${Math.round(s.volume * 100)}" data-range="volume" />
        </div>
        <div class="setting-row">
          <span>球厅环境音</span>
          <button class="mini-btn" data-act="toggle-ambience">${s.ambience ? '已开启' : '已关闭'}</button>
        </div>
        <div class="setting-row">
          <span>鼠标灵敏度 (${s.sensitivity.toFixed(1)}x)</span>
          <input type="range" min="4" max="20" value="${Math.round(s.sensitivity * 10)}" data-range="sens" />
        </div>
        <div class="controls-grid">
          <span><span class="kbd">左键拖拽 / A D</span></span><span>水平瞄准，上下调视角高度 (按住 Shift 极细微调)</span>
          <span><span class="kbd">右键拖拽</span></span><span>围绕母球侧身观察袋角，松开回正</span>
          <span><span class="kbd">左侧拉杆 / Space</span></span><span>下拉蓄力松开出杆，推回顶部或 Esc 取消</span>
          <span><span class="kbd">俯视点击球台</span></span><span>俯视模式下直接指向目标瞄准并出杆</span>
          <span><span class="kbd">I J K L</span></span><span>调节加塞/高低杆 (X 归中)</span>
          <span><span class="kbd">Q / E</span></span><span>抬高 / 降低球杆仰角</span>
          <span><span class="kbd">1 / 2 / Tab</span></span><span>环视 / 伏身瞄准 / 俯视全局</span>
          <span><span class="kbd">R</span></span><span>回放上一杆</span>
        </div>
        <div class="modal-actions">
          <button class="btn btn-primary" data-act="pause">继续游戏</button>
          ${st.mode !== 'practice' && st.game?.phase !== 'over' ? `<button class="btn btn-danger" data-act="concede">认输本局 (Concede)</button>` : ''}
          <button class="btn" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `);
  }

  private bindSpinPad(): void {
    const pad = this.q('[data-role="spin-pad"]');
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
    pad.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      this.spinDragging = true;
      pad.setPointerCapture(ev.pointerId);
      updateFromEvent(ev);
    });
    pad.addEventListener('pointermove', (ev) => {
      if (!this.spinDragging) return;
      ev.stopPropagation();
      updateFromEvent(ev);
    });
    pad.addEventListener('pointerup', (ev) => {
      this.spinDragging = false;
      if (pad.hasPointerCapture(ev.pointerId)) pad.releasePointerCapture(ev.pointerId);
    });
    pad.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      this.actions.onResetSpin();
    });
  }

  private bindPowerBar(): void {
    const bar = this.q('[data-role="power"]');
    const track = this.q('[data-role="power-track"]');
    const calcFrac = (clientY: number): number => {
      const rect = track.getBoundingClientRect();
      const travel = Math.max(120, rect.height * 0.85);
      return Math.min(1, Math.max(0, (clientY - this.powerStartY) / travel));
    };

    bar.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (this.powerDragging) {
        this.powerDragging = false;
        this.powerFrac = 0;
        this.actions.onPowerCancel();
      }
    });

    bar.addEventListener('pointerdown', (ev) => {
      if (ev.button === 2) {
        if (this.powerDragging) {
          this.powerDragging = false;
          this.powerFrac = 0;
          this.actions.onPowerCancel();
        }
        return;
      }
      if (ev.button !== 0) return;
      ev.stopPropagation();
      this.powerDragging = true;
      this.powerStartY = ev.clientY;
      this.powerFrac = 0;
      bar.setPointerCapture(ev.pointerId);
      this.actions.onPowerPull(0);
    });

    bar.addEventListener('pointermove', (ev) => {
      if (!this.powerDragging) return;
      ev.stopPropagation();
      this.powerFrac = calcFrac(ev.clientY);
      this.actions.onPowerPull(this.powerFrac);
    });

    bar.addEventListener('pointerup', (ev) => {
      if (!this.powerDragging) return;
      ev.stopPropagation();
      if (bar.hasPointerCapture(ev.pointerId)) bar.releasePointerCapture(ev.pointerId);
      const finalFrac = this.powerFrac;
      this.powerDragging = false;
      this.powerFrac = 0;
      if (finalFrac > 0.06) this.actions.onPowerRelease(finalFrac);
      else this.actions.onPowerCancel();
    });

    bar.addEventListener('pointercancel', () => {
      if (!this.powerDragging) return;
      this.powerDragging = false;
      this.powerFrac = 0;
      this.actions.onPowerCancel();
    });
  }

  private bindGlobalClicks(): void {
    this.root.addEventListener('input', (ev) => {
      const target = ev.target as HTMLInputElement | null;
      if (!target) return;
      if (target.dataset.input === 'name') {
        this.playerName = target.value;
        try {
          localStorage.setItem('snooker_player_name', this.playerName);
        } catch {
          return;
        }
      } else if (target.dataset.input === 'code') {
        this.joinCode = target.value.toUpperCase();
        target.value = this.joinCode;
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

      if (btn.dataset.tab) {
        this.menuTab = btn.dataset.tab as 'ai' | 'practice' | 'online';
        this.lastRoomKey = '';
        this.renderMenu(this.lastSavedRoomCode);
        return;
      }
      if (btn.dataset.bo) {
        this.selectedBestOf = Number(btn.dataset.bo);
        this.lastRoomKey = '';
        this.renderMenu(this.lastSavedRoomCode);
        return;
      }
      if (btn.dataset.diff) {
        this.selectedDiff = btn.dataset.diff as AiDifficulty;
        this.lastRoomKey = '';
        this.renderMenu(this.lastSavedRoomCode);
        return;
      }
      if (btn.dataset.drill) {
        this.selectedDrill = btn.dataset.drill as PracticeDrill;
        this.lastRoomKey = '';
        this.renderMenu(this.lastSavedRoomCode);
        return;
      }
      if (btn.dataset.stance) {
        this.actions.onSetStance(btn.dataset.stance as Stance);
        return;
      }
      if (btn.dataset.nom) {
        this.actions.onNominate(Number(btn.dataset.nom));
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
      if (btn.dataset.guide !== undefined) {
        this.actions.onUpdateSettings({ guideLevel: Number(btn.dataset.guide) as GuideLevel });
        return;
      }

      switch (btn.dataset.act) {
        case 'start-ai':
          this.actions.onStartAi(this.playerName.trim() || 'Player 1', this.selectedBestOf, this.selectedDiff);
          break;
        case 'start-practice':
          this.actions.onStartPractice(this.playerName.trim() || 'Player 1', this.selectedDrill);
          break;
        case 'create-online':
          this.actions.onCreateOnline(this.playerName.trim() || 'Player 1', this.selectedBestOf);
          break;
        case 'join-online': {
          const code = this.joinCode.trim().toUpperCase();
          if (code.length !== 5) {
            this.showToast('请输入 5 位房间码');
            return;
          }
          this.actions.onJoinOnline(this.playerName.trim() || 'Player 1', code);
          break;
        }
        case 'rejoin':
          this.actions.onRejoinOnline();
          break;
        case 'copy-invite': {
          const code = this.lobbyEl.querySelector('.room-code')?.textContent?.trim() ?? '';
          const url = `${location.origin}${location.pathname}?room=${code}`;
          navigator.clipboard?.writeText(url).catch(() => {});
          this.showToast(`邀请链接已复制 (${code})`);
          break;
        }
        case 'leave-menu':
          this.lastRoomKey = '';
          this.actions.onLeaveToMenu();
          break;
        case 'auto-place':
          this.actions.onAutoPlace();
          break;
        case 'reset-spin':
          this.actions.onResetSpin();
          break;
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
        case 'replay':
          this.actions.onReplayLast();
          break;
        case 'undo':
          this.actions.onUndoPractice();
          break;
        case 'rerack':
          this.actions.onRerackPractice(this.selectedDrill);
          break;
        case 'cycle-guide':
          this.actions.onUpdateSettings({ guideLevel: ((this.currentGuide + 1) % 3) as GuideLevel });
          break;
        case 'toggle-ambience':
          this.actions.onUpdateSettings({ ambience: !this.currentAmbience });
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

  private currentGuide: GuideLevel = 2;
  private currentAmbience = true;

  syncSettingsMirror(s: Settings): void {
    this.currentGuide = s.guideLevel;
    this.currentAmbience = s.ambience;
  }
}

function describeTarget(g: GameState, nominated: number): { label: string; color: string } {
  if (g.phase === 'over') return { label: '本局结束', color: '#c9a65b' };
  if (g.freeBall) {
    if (nominated > 0) return { label: `自由球 (${BALL_LABEL_ZH[nominated] ?? '红球'})`, color: hexCss(BALL_COLOR[nominated]) };
    return { label: '自由球 (任意球)', color: '#ecd28e' };
  }
  if (g.phase === 'reds' && !g.onColour) return { label: '红球 (1)', color: hexCss(BALL_COLOR[1]) };
  if (g.phase === 'reds' && g.onColour) {
    if (nominated >= YELLOW && nominated <= BLACK) {
      return { label: `${BALL_LABEL_ZH[nominated]}`, color: hexCss(BALL_COLOR[nominated]) };
    }
    return { label: '任意彩球', color: '#ecd28e' };
  }
  const c = g.nextColour;
  return {
    label: `${BALL_LABEL_ZH[c] ?? `彩球 (${BALL_VALUE[c]})`}`,
    color: hexCss(BALL_COLOR[c] ?? 0x0b0b0d),
  };
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
  );
}

function escapeAttr(text: string): string {
  return escapeHtml(text);
}
