import type { ScreenState } from '../game/types.ts';

export interface ChalkHudActions {
  onChalkPress(): void;
  onChalkScrub(impulse: number): void;
  onToggleAutoChalk(): void;
}

export interface ChalkHudState {
  screen: ScreenState;
  canChalk: boolean;
  chalk: number;
  safeOffset: number;
  chalkActive: boolean;
  sweetSpot: boolean;
  rhythmHit: boolean;
  autoChalk: boolean;
  paused: boolean;
  hubOpen: boolean;
  touchUi: boolean;
  chalkHex: string;
}

const SCRUB_THRESHOLD_PX = 4;
const SCRUB_NORM_PX = 55;
const SCRUB_MAX_IMPULSE = 0.25;
const CLICK_SUPPRESS_MS = 380;

const CHALK_ICON_SVG =
  '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="4" y="4" width="16" height="16" rx="2.5" data-chalk-tint="body" fill="#2f6fb8" fill-opacity="0.24"/>' +
  '<circle cx="12" cy="12" r="4.2" data-chalk-tint="well" fill="#2f6fb8" fill-opacity="0.72" stroke="currentColor" stroke-width="1.4"/>' +
  '</svg>';

export class ChalkHud {
  private readonly uiRoot: HTMLElement;
  private readonly actions: ChalkHudActions;

  private chalkBtn: HTMLButtonElement | null = null;
  private chalkLabel: HTMLSpanElement | null = null;
  private chalkTintNodes: SVGElement[] = [];
  private lastChalkHex = '';
  private lastSpinInset = '';
  private lastAutoChalk = false;
  private lastTouchUi = false;
  private disposed = false;

  private scrubPointerId: number | null = null;
  private scrubLastX = 0;
  private scrubDragged = false;
  private suppressClickUntil = 0;

  private readonly onRootClickBound: (ev: MouseEvent) => void;
  private readonly onBtnPointerDownBound: (ev: PointerEvent) => void;
  private readonly onBtnPointerMoveBound: (ev: PointerEvent) => void;
  private readonly onBtnPointerEndBound: (ev: PointerEvent) => void;
  private readonly onBtnClickBound: (ev: MouseEvent) => void;

  constructor(uiRoot: HTMLElement, actions: ChalkHudActions) {
    this.uiRoot = uiRoot;
    this.actions = actions;

    this.onRootClickBound = (ev) => this.handleRootClick(ev);
    this.onBtnPointerDownBound = (ev) => this.handleBtnPointerDown(ev);
    this.onBtnPointerMoveBound = (ev) => this.handleBtnPointerMove(ev);
    this.onBtnPointerEndBound = (ev) => this.handleBtnPointerEnd(ev);
    this.onBtnClickBound = (ev) => this.handleBtnClick(ev);

    this.uiRoot.addEventListener('click', this.onRootClickBound);
  }

  sync(st: ChalkHudState): void {
    if (this.disposed) return;
    this.lastAutoChalk = st.autoChalk;
    this.lastTouchUi = st.touchUi;

    this.syncActionButton(st);
    this.syncSpinSafeRing(st);
    this.syncAutoChalkRows(st.autoChalk, st.paused || st.hubOpen);
    this.syncHelpPopover();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.uiRoot.removeEventListener('click', this.onRootClickBound);
    this.detachButtonListeners();
    this.chalkBtn = null;
    this.chalkLabel = null;
    this.chalkTintNodes = [];
    this.scrubPointerId = null;
    this.scrubDragged = false;
    this.suppressClickUntil = 0;
  }

  private ensureChalkButton(): { btn: HTMLButtonElement | null; actionDock: HTMLElement | null } {
    const actionDock = this.uiRoot.querySelector<HTMLElement>('[data-role="action-dock"]');
    const container = actionDock ?? this.uiRoot.querySelector<HTMLElement>('[data-role="hintbar"]');
    if (!container) {
      return { btn: null, actionDock: null };
    }

    if (!this.chalkBtn) {
      const existing = this.uiRoot.querySelector<HTMLButtonElement>('button[data-act="chalk"]');
      if (existing) {
        this.chalkBtn = existing;
        this.chalkLabel = existing.querySelector<HTMLSpanElement>('span');
        this.chalkTintNodes = Array.from(existing.querySelectorAll<SVGElement>('[data-chalk-tint]'));
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ui-ghost chalk-btn hidden';
        btn.dataset.act = 'chalk';
        btn.dataset.tip = '擦巧粉 (T) · 节奏再按或划动加速';
        btn.dataset.tipPos = 'top';
        btn.innerHTML = `${CHALK_ICON_SVG}<span>巧粉</span>`;
        this.chalkBtn = btn;
        this.chalkLabel = btn.querySelector<HTMLSpanElement>('span');
        this.chalkTintNodes = Array.from(btn.querySelectorAll<SVGElement>('[data-chalk-tint]'));
      }
      this.attachButtonListeners(this.chalkBtn);
    }

    if (this.chalkBtn.parentElement !== container) {
      if (actionDock) {
        const featherBtn = actionDock.querySelector<HTMLElement>('button[data-act="feather"]');
        if (featherBtn) {
          featherBtn.insertAdjacentElement('afterend', this.chalkBtn);
        } else {
          actionDock.appendChild(this.chalkBtn);
        }
      } else {
        container.appendChild(this.chalkBtn);
      }
    }

    return { btn: this.chalkBtn, actionDock };
  }

  private attachButtonListeners(btn: HTMLButtonElement): void {
    btn.addEventListener('pointerdown', this.onBtnPointerDownBound);
    btn.addEventListener('pointermove', this.onBtnPointerMoveBound);
    btn.addEventListener('pointerup', this.onBtnPointerEndBound);
    btn.addEventListener('pointercancel', this.onBtnPointerEndBound);
    btn.addEventListener('lostpointercapture', this.onBtnPointerEndBound);
    btn.addEventListener('click', this.onBtnClickBound);
  }

  private detachButtonListeners(): void {
    const btn = this.chalkBtn;
    if (!btn) return;
    btn.removeEventListener('pointerdown', this.onBtnPointerDownBound);
    btn.removeEventListener('pointermove', this.onBtnPointerMoveBound);
    btn.removeEventListener('pointerup', this.onBtnPointerEndBound);
    btn.removeEventListener('pointercancel', this.onBtnPointerEndBound);
    btn.removeEventListener('lostpointercapture', this.onBtnPointerEndBound);
    btn.removeEventListener('click', this.onBtnClickBound);
  }

  private syncActionButton(st: ChalkHudState): void {
    const { btn, actionDock } = this.ensureChalkButton();
    if (!btn) return;

    if (st.chalkHex && st.chalkHex !== this.lastChalkHex) {
      this.lastChalkHex = st.chalkHex;
      for (const node of this.chalkTintNodes) {
        node.setAttribute('fill', st.chalkHex);
      }
    }

    const showBtn = st.screen === 'table' && (st.canChalk || st.chalkActive);
    btn.classList.toggle('hidden', !showBtn);
    if (showBtn && actionDock && actionDock.classList.contains('hidden')) {
      actionDock.classList.remove('hidden');
    }

    btn.classList.toggle('is-active', st.chalkActive);
    btn.classList.toggle('chalk-active', st.chalkActive);
    btn.classList.toggle('chalk-sweet', st.sweetSpot);
    btn.classList.toggle('chalk-boosted', st.rhythmHit);
    btn.classList.toggle('chalk-low', st.chalk < 0.45 && !st.chalkActive);

    const nextLabel = st.chalkActive ? (st.sweetSpot ? '节拍!' : '擦粉中') : '巧粉';
    if (this.chalkLabel && this.chalkLabel.textContent !== nextLabel) {
      this.chalkLabel.textContent = nextLabel;
    }
  }

  private syncSpinSafeRing(st: ChalkHudState): void {
    const spinSafe = this.uiRoot.querySelector<HTMLElement>('[data-role="spin-pad"] .spin-safe');
    if (!spinSafe) return;

    const insetPct = Math.max(8, Math.min(46, 50 - st.safeOffset * 42));
    const insetStr = `${insetPct.toFixed(1)}%`;
    if (insetStr !== this.lastSpinInset || spinSafe.style.inset !== insetStr) {
      this.lastSpinInset = insetStr;
      spinSafe.style.inset = insetStr;
    }
    spinSafe.classList.toggle('chalk-low', st.chalk < 0.45);
    spinSafe.classList.toggle('chalk-critical', st.chalk < 0.25);
  }

  private syncAutoChalkRows(autoChalk: boolean, forceInspect = false): void {
    const containers: HTMLElement[] = [];
    const pauseEl = this.uiRoot.querySelector<HTMLElement>('[data-role="pause"]');
    const hubEl = this.uiRoot.querySelector<HTMLElement>('[data-role="hub"]');
    if (pauseEl && (forceInspect || !pauseEl.classList.contains('hidden'))) {
      containers.push(pauseEl);
    }
    if (hubEl && (forceInspect || !hubEl.classList.contains('hidden'))) {
      containers.push(hubEl);
    }

    for (const container of containers) {
      const ambBtns = container.querySelectorAll<HTMLElement>('[data-act="toggle-ambience"]');
      for (const ambBtn of ambBtns) {
        const ambRow = ambBtn.closest<HTMLElement>('.setting-row');
        const parent = ambRow?.parentElement;
        if (!ambRow || !parent) continue;
        if (!parent.querySelector('[data-act="toggle-auto-chalk"]')) {
          const row = document.createElement('div');
          row.className = 'setting-row';
          const label = document.createElement('span');
          label.textContent = '自动补粉';
          const toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'ui-ghost';
          toggleBtn.dataset.act = 'toggle-auto-chalk';
          row.append(label, toggleBtn);
          ambRow.insertAdjacentElement('afterend', row);
        }
      }
    }

    const labelText = autoChalk ? '已开启' : '已关闭';
    const toggles = this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-act="toggle-auto-chalk"]');
    for (const toggleBtn of toggles) {
      toggleBtn.classList.toggle('is-active', autoChalk);
      if (toggleBtn.textContent !== labelText) {
        toggleBtn.textContent = labelText;
      }
    }
  }

  private syncHelpPopover(): void {
    const helpEl = this.uiRoot.querySelector<HTMLElement>('[data-role="help-popover"]');
    if (!helpEl || helpEl.classList.contains('hidden')) return;

    const kbdText = this.lastTouchUi ? '巧粉' : 'T';
    const descText = this.lastTouchUi
      ? '点击擦粉，节奏再点或划动按钮加速'
      : '擦巧粉（节奏再按加速，拉杆或移动即取消）';

    const existingKbd = helpEl.querySelector<HTMLElement>('[data-chalk-help]');
    if (existingKbd) {
      if (existingKbd.textContent !== kbdText) {
        existingKbd.textContent = kbdText;
      }
      const existingDesc = existingKbd.nextElementSibling;
      if (existingDesc && existingDesc.textContent !== descText) {
        existingDesc.textContent = descText;
      }
      return;
    }

    const grid = helpEl.querySelector<HTMLElement>('.controls-grid');
    if (!grid) return;

    const kbd = document.createElement('span');
    kbd.className = 'kbd';
    kbd.dataset.chalkHelp = '1';
    kbd.textContent = kbdText;

    const desc = document.createElement('span');
    desc.textContent = descText;

    grid.append(kbd, desc);
  }

  private handleBtnPointerDown(ev: PointerEvent): void {
    this.suppressClickUntil = 0;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (this.scrubPointerId !== null) return;
    ev.stopPropagation();
    this.scrubPointerId = ev.pointerId;
    this.scrubLastX = ev.clientX;
    this.scrubDragged = false;
    const btn = this.chalkBtn;
    if (btn) {
      try {
        btn.setPointerCapture(ev.pointerId);
      } catch {
      }
    }
  }

  private handleBtnPointerMove(ev: PointerEvent): void {
    if (this.scrubPointerId !== ev.pointerId) return;
    const dx = ev.clientX - this.scrubLastX;
    if (Math.abs(dx) <= SCRUB_THRESHOLD_PX) return;
    ev.stopPropagation();
    this.scrubLastX = ev.clientX;
    this.scrubDragged = true;
    const impulse = Math.min(SCRUB_MAX_IMPULSE, Math.abs(dx) / SCRUB_NORM_PX);
    this.actions.onChalkScrub(impulse);
  }

  private handleBtnPointerEnd(ev: PointerEvent): void {
    if (this.scrubPointerId !== ev.pointerId) return;
    const btn = this.chalkBtn;
    if (btn && btn.hasPointerCapture(ev.pointerId)) {
      try {
        btn.releasePointerCapture(ev.pointerId);
      } catch {
      }
    }
    if (this.scrubDragged) {
      this.suppressClickUntil = performance.now() + CLICK_SUPPRESS_MS;
    }
    this.scrubPointerId = null;
    this.scrubDragged = false;
  }

  private handleBtnClick(ev: MouseEvent): void {
    ev.stopPropagation();
    if (performance.now() < this.suppressClickUntil) {
      this.suppressClickUntil = 0;
      return;
    }
    this.actions.onChalkPress();
  }

  private handleRootClick(ev: MouseEvent): void {
    if (this.disposed) return;
    const target = ev.target as HTMLElement | null;
    const autoChalkBtn = target?.closest<HTMLElement>('[data-act="toggle-auto-chalk"]');
    if (autoChalkBtn) {
      this.actions.onToggleAutoChalk();
      return;
    }

    queueMicrotask(() => {
      if (!this.disposed) {
        this.syncAutoChalkRows(this.lastAutoChalk);
        this.syncHelpPopover();
      }
    });
  }
}
