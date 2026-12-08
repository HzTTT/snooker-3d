import { EMOTE_DEFS } from '../../../shared/avatar.ts';
import { canPlayCard, getCardDef } from '../../../shared/cards.ts';
import { BALL_COLOR, BLACK, YELLOW } from '../../../shared/constants.ts';
import { getExamDef, getGhostDef, getTourEvent } from '../../../shared/modes.ts';
import { MAX_PLAYERS, getVariant } from '../../../shared/variants.ts';
import type { QualityName } from '../../../shared/renderTypes.ts';
import { getHelpKeybindingRows, getKeybinding, getKeybindingTooltip } from '../../game/keybindings.ts';
import { AI_DISRUPTION_LEVELS, MODE_CAPABILITIES } from '../../game/types.ts';
import {
  AI_DISRUPTION_LABEL_ZH,
  BALL_LABEL_ZH,
  CARD_CATEGORY_LABEL,
  CARD_RARITY_LABEL,
  CHASE_KIND_ZH,
  EXAM_GRADE_BADGE,
  ICONS,
  QUALITY_LABEL_ZH,
  describeActiveModifiers,
  escapeAttr,
  escapeHtml,
  formatSigned,
  hexCss,
  renderMatchSummaryHtml,
} from './formatters.ts';
import type { HudState } from './types.ts';

export function buildHudRootShellHtml(): string {
  const c8SlotsHtml = Array.from(
    { length: 7 },
    (_, i) => `<span class="mini-ball hidden" data-c8-slot="${i}"><span></span></span>`,
  ).join('');

  const chaseCellSlotsHtml = Array.from(
    { length: MAX_PLAYERS },
    (_, i) => `
    <div class="chase-cell" data-chase-cell="${i}">
      <span class="turn-pip"></span>
      <span class="chase-name"></span>
      <span class="chase-wins"></span>
      <span class="chase-score"></span>
      <span class="chase-delta hidden"></span>
    </div>
  `,
  ).join('');

  const chaseBallSlotsHtml = Array.from(
    { length: 9 },
    (_, i) => `<span class="mini-ball hidden" data-chase-ball="${i}"><span>${i + 1}</span></span>`,
  ).join('');

  const nomBtnsHtml = Array.from({ length: BLACK - YELLOW + 1 }, (_, idx) => {
    const b = YELLOW + idx;
    return `<button class="ui-ghost" data-nom="${b}"><i class="ball-dot" style="background:${hexCss(BALL_COLOR[b])}"></i><span>${BALL_LABEL_ZH[b]}</span></button>`;
  }).join('');

  const emoteBtnsHtml = EMOTE_DEFS.map(
    (def, idx) =>
      `<button class="ui-seg emote-btn" data-emote="${def.id}" data-tip="${def.labelZh} (${idx + 5})" data-tip-pos="top">${def.shortLabelZh}</button>`,
  ).join('');

  return `
    <div class="vignette"></div>
    <div class="menu-screen interactive" data-role="menu"></div>
    <div class="modal-backdrop interactive hidden" data-role="lobby"></div>
    <div class="hud-stage hidden" data-role="hud" data-declutter="none">
      <div class="hud-scrim-top"></div>
      <div class="hud-scrim-bottom"></div>

      <div class="hud-toolbar interactive" data-role="toolbar">
        <div class="ui-seg-group stance-group">
          <button class="ui-seg" data-stance="walk" data-tip="${escapeAttr(getKeybindingTooltip('stanceWalk'))}" data-tip-pos="bottom">${ICONS.walk}<span>环视</span></button>
          <button class="ui-seg" data-role="stance-mid" data-stance="down" data-tip="${escapeAttr(getKeybindingTooltip('stancePrimary'))}" data-tip-pos="bottom">${ICONS.down}<span>瞄准</span></button>
          <button class="ui-seg" data-stance="overhead" data-tip="${escapeAttr(getKeybindingTooltip('toggleOverhead'))}" data-tip-pos="bottom">${ICONS.overhead}<span>俯视</span></button>
        </div>
        <div class="toolbar-utils hidden" data-role="toolbar-utils">
          <button class="ui-ghost hidden" data-act="replay" data-tip="${escapeAttr(getKeybindingTooltip('replayShot'))}" data-tip-pos="bottom">${ICONS.replay}<span>回放</span></button>
          <button class="ui-ghost hidden" data-act="undo" data-tip="${escapeAttr(getKeybindingTooltip('undoPractice'))}" data-tip-pos="bottom">${ICONS.undo}<span>撤销</span></button>
          <button class="ui-ghost hidden" data-act="rerack" data-tip="重新摆球" data-tip-pos="bottom">${ICONS.rerack}<span>重摆</span></button>
          <button class="ui-ghost hidden" data-act="retry-challenge" data-tip="重新开始当前挑战" data-tip-pos="bottom">${ICONS.rerack}<span>重开</span></button>
        </div>
      </div>

      <div class="scorebug" data-role="scorebug">
        <div class="sb-duel" data-role="sb-duel">
          <div class="sb-duel-core">
            <div class="sb-player" data-role="sb-p0">
              <span class="turn-pip"></span>
              <span class="sb-name" data-role="sb-p0-name"></span>
              <span class="suit-badge hidden" data-role="sb-p0-suit"></span>
            </div>
            <div class="sb-points" data-role="sb-s0">0</div>
            <div class="sb-center" data-role="sb-center"><span data-role="sb-f0">0</span><span class="sb-bo" data-role="sb-bo"> · BO3 · </span><span class="sb-center-sep" data-role="sb-center-sep">-</span><span data-role="sb-f1">0</span></div>
            <div class="sb-points" data-role="sb-s1">0</div>
            <div class="sb-player right" data-role="sb-p1">
              <span class="suit-badge hidden" data-role="sb-p1-suit"></span>
              <span class="sb-name" data-role="sb-p1-name"></span>
              <span class="turn-pip"></span>
            </div>
          </div>
          <span class="sb-divider" aria-hidden="true"></span>
          <div class="sb-tele">
            <span class="sb-tele-item">
              <i class="ball-dot" data-role="sb-target-dot"></i>
              <span class="mini-ball hidden" data-role="sb-target-ball"><span>8</span></span>
              <strong data-role="sb-target-label"></strong>
            </span>
            <span class="sb-tele-item hidden" data-role="sb-break-wrap">
              <span>杆</span><strong data-role="sb-break">0</strong>
            </span>
            <span class="sb-tele-item" data-role="sb-rem-wrap">
              <span data-role="sb-rem-prefix">余</span><strong data-role="sb-rem">0</strong>
            </span>
            <span class="ball-strip hidden" data-role="sb-c8-strip">${c8SlotsHtml}</span>
            <span class="sb-clock hidden" data-role="sb-duel-clock" title="出杆限时倒计时">
              <strong data-role="sb-duel-clock-val">25s</strong>
            </span>
            <span class="sb-spec hidden" data-role="sb-duel-spec">
              ${ICONS.spectate}
              <span data-role="sb-duel-spec-count">0</span>
            </span>
            <span class="sb-net hidden" data-role="sb-duel-net">
              <i class="dot" data-role="sb-duel-net-dot"></i>
              <span data-role="sb-duel-net-ms"></span>
            </span>
          </div>
        </div>

        <div class="sb-chase hidden" data-role="sb-chase">
          <span class="sb-chase-tag" data-role="sb-chase-tag">追分</span>
          <div class="sb-chase-cells">${chaseCellSlotsHtml}</div>
          <span class="sb-divider" aria-hidden="true"></span>
          <span class="ball-strip" data-role="sb-chase-balls">${chaseBallSlotsHtml}</span>
          <span class="sb-clock hidden" data-role="sb-chase-clock" title="出杆限时倒计时">
            <strong data-role="sb-chase-clock-val">25s</strong>
          </span>
          <span class="sb-spec hidden" data-role="sb-chase-spec">
            ${ICONS.spectate}
            <span data-role="sb-chase-spec-count">0</span>
          </span>
          <span class="sb-net hidden" data-role="sb-chase-net">
            <i class="dot" data-role="sb-chase-net-dot"></i>
            <span data-role="sb-chase-net-ms"></span>
          </span>
        </div>
      </div>

      <div class="hud-topright interactive" data-role="topright">
        <button class="ui-ghost hidden" data-act="cycle-rest" data-tip="${escapeAttr(getKeybindingTooltip('cycleRest'))}" data-tip-pos="bottom">
          ${ICONS.rest}<span class="rest-toggle-text" data-role="rest-label"></span>
        </button>
        <button class="ui-icon-btn" data-act="toggle-help" aria-label="操作与规则说明" data-tip="操作与规则" data-tip-pos="bottom">${ICONS.help}</button>
        <button class="ui-icon-btn" data-act="pause" aria-label="暂停与设置" data-tip="${escapeAttr(getKeybindingTooltip('escape'))}" data-tip-pos="bottom">${ICONS.pause}</button>
      </div>

      <div class="hud-banner-lane" data-role="banner-lane">
        <div class="event-banner" data-role="event-banner" data-tone="gold"></div>
        <div class="callout" data-role="callout" data-tone="gold">
          <div class="callout-title" data-role="callout-title"></div>
          <div class="callout-sub" data-role="callout-sub"></div>
        </div>
      </div>

      <div class="power-rail interactive hidden" data-role="power">
        <div class="power-label" data-role="power-label">拉杆</div>
        <div class="power-track" data-role="power-track">
          <div class="power-tick" style="top:25%"></div>
          <div class="power-tick" style="top:50%"></div>
          <div class="power-tick" style="top:75%"></div>
          <div class="power-fill" data-role="power-fill"></div>
          <div class="power-knob" data-role="power-knob"></div>
        </div>
        <div class="power-val" data-role="power-val">0.0</div>
      </div>

      <div class="walk-pad interactive hidden" data-role="walk-pad" aria-label="移动摇杆">
        <div class="walk-pad-ring" data-role="walk-pad-ring">
          <span class="walk-pad-arrow is-up" aria-hidden="true"></span>
          <span class="walk-pad-arrow is-down" aria-hidden="true"></span>
          <span class="walk-pad-arrow is-left" aria-hidden="true"></span>
          <span class="walk-pad-arrow is-right" aria-hidden="true"></span>
          <div class="walk-pad-knob" data-role="walk-pad-knob"></div>
        </div>
        <div class="walk-pad-label">走位</div>
      </div>

      <div class="disrupt-bar interactive hidden" data-role="disrupt-bar">
        <button class="ui-seg disrupt-smoke-btn" data-act="trigger-smoke" data-tip="${escapeAttr(getKeybindingTooltip('disruptSmoke'))}" data-tip-pos="top">
          <span class="cig-stick" aria-hidden="true">
            <span class="cig-filter" data-role="smoke-filter"></span>
            <span class="cig-band" data-role="smoke-band"></span>
            <span class="cig-paper" data-role="smoke-paper"></span>
            <span class="cig-ember" data-role="smoke-ember"></span>
          </span>
          <span class="disrupt-label" data-role="smoke-label">红塔山</span>
          <span class="disrupt-count" data-role="smoke-count">7/7</span>
          <span class="disrupt-key">${escapeHtml(getKeybinding('disruptSmoke').kbdLabel)}</span>
        </button>
        <span class="disrupt-divider" aria-hidden="true"></span>
        <button class="ui-seg disrupt-chalk-btn" data-act="trigger-chalk-dust" data-tip="${escapeAttr(getKeybindingTooltip('disruptChalkDust'))}" data-tip-pos="top">
          <span class="chalk-dust-dot" aria-hidden="true"></span>
          <span>抖蓝粉</span>
          <span class="disrupt-count" data-role="chalk-dust-pct">100%</span>
          <span class="disrupt-key">${escapeHtml(getKeybinding('disruptChalkDust').kbdLabel)}</span>
        </button>
      </div>

      <div class="emote-bar interactive hidden" data-role="emote-bar">
        ${emoteBtnsHtml}
        <span class="emote-divider" aria-hidden="true"></span>
        <button class="ui-seg emote-mute-btn" data-act="toggle-mute-emotes" data-tip="屏蔽或显示对手表情" data-tip-pos="top">屏蔽</button>
      </div>

      <div class="hud-bottom">
        <div class="nom-bar interactive hidden" data-role="nombar">
          <span class="nom-label" data-role="nom-label">指定彩球</span>
          ${nomBtnsHtml}
        </div>
        <div class="card-hud interactive hidden" data-role="card-hud">
          <div class="card-status-row" data-role="card-status"></div>
          <div class="card-hand-row" data-role="card-hand"></div>
        </div>
        <div class="action-dock interactive hidden" data-role="action-dock">
          <button class="ui-btn ui-btn--primary ui-btn--sm hidden" data-act="confirm-place">${ICONS.check}<span>确认摆球</span></button>
          <button class="ui-ghost hidden" data-act="auto-place" data-tip="${escapeAttr(getKeybindingTooltip('autoPlace'))}" data-tip-pos="top">${ICONS.spark}<span data-role="auto-place-label">标准开球位</span></button>
          <button class="ui-ghost ui-ghost--danger hidden" data-act="cancel-stroke" data-tip="取消出杆 (Esc / 右键)" data-tip-pos="top">${ICONS.close}<span>取消出杆</span></button>
          <button class="ui-ghost ui-ghost--danger hidden" data-act="cancel-smoke-aim" data-tip="取消吐烟 (Esc / 右键)" data-tip-pos="top">${ICONS.close}<span>取消吐烟</span></button>
          <button class="ui-icon-btn hidden" data-act="nudge-left" aria-label="向左微调" data-tip="向左微调" data-tip-pos="top">${ICONS.chevLeft}</button>
          <button class="ui-ghost hidden" data-act="fine-aim" data-tip="${escapeAttr(getKeybindingTooltip('fineAim'))}" data-tip-pos="top">${ICONS.fine}<span>精调</span></button>
          <button class="ui-ghost hidden" data-act="sight-focus" data-tip="${escapeAttr(getKeybindingTooltip('sightFocus'))}" data-tip-pos="top">${ICONS.focus}<span>聚焦</span></button>
          <button class="ui-ghost hidden" data-act="feather" data-tip="${escapeAttr(getKeybindingTooltip('feather'))}" data-tip-pos="top">${ICONS.feather}<span>试杆</span></button>
          <button class="ui-icon-btn hidden" data-act="nudge-right" aria-label="向右微调" data-tip="向右微调" data-tip-pos="top">${ICONS.chevRight}</button>
          <button class="ui-btn ui-btn--primary ui-btn--sm hidden" data-stance="down" data-role="enter-aim" data-tip="伏身瞄准 (${escapeAttr(getKeybinding('enterAimDown').kbdLabel)})" data-tip-pos="top">${ICONS.down}<span>伏身瞄准</span></button>
          <span class="dock-status hidden" data-role="dock-status"></span>
        </div>
      </div>

      <div class="spin-widget interactive hidden" data-role="spin">
        <button class="ui-icon-btn ui-icon-btn--round spin-fab" data-act="toggle-spin" aria-label="调整击球点与仰角" data-tip="击球点与仰角 (IJKL / QE)" data-tip-pos="left">
          <span class="spin-fab-ball">
            <span class="spin-fab-dot" data-role="spin-fab-dot" style="left:50%;top:50%"></span>
          </span>
          <span class="spin-fab-elev" data-role="spin-fab-elev">3°</span>
        </button>
        <div class="spin-popover" data-role="spin-popover">
          <div class="spin-title">
            <span>击球点 SPIN</span>
            <div class="spin-title-actions">
              <button class="ui-ghost" data-act="reset-spin" data-tip="${escapeAttr(getKeybindingTooltip('resetSpin'))}">归中</button>
              <button class="ui-icon-btn" data-act="toggle-spin" aria-label="收起">${ICONS.close}</button>
            </div>
          </div>
          <div class="spin-pad" data-role="spin-pad">
            <div class="spin-safe"></div>
            <div class="spin-cross-h"></div>
            <div class="spin-cross-v"></div>
            <div class="spin-dot" data-role="spin-dot" style="left:50%;top:50%"></div>
          </div>
          <div class="elev-row">
            <button class="ui-icon-btn" data-act="el-down" aria-label="降低仰角" data-tip="降低仰角 (E)">−</button>
            <span data-role="elev-val">仰角 3°</span>
            <button class="ui-icon-btn" data-act="el-up" aria-label="抬高仰角" data-tip="抬高仰角 (Q)">+</button>
          </div>
        </div>
      </div>
    </div>

    <div class="help-popover interactive hidden" data-role="help-popover"></div>
    <div class="modal-backdrop interactive hidden" data-role="decide"></div>
    <div class="modal-backdrop interactive hidden" data-role="over"></div>
    <div class="modal-backdrop interactive hidden" data-role="pause"></div>
    <div class="drawer-backdrop interactive hidden" data-role="hub"></div>
    <div class="modal-backdrop auth-gate-backdrop interactive hidden" data-role="auth-gate"></div>
    <div class="unlock-stack" data-role="unlock-stack"></div>
    <div class="toast" data-role="toast"></div>
  `;
}

export function renderCardHudParts(st: HudState, localSeat: number): { statusHtml: string; handHtml: string } {
  const g = st.game!;
  const cs = g.cardState!;

  const modTags = describeActiveModifiers(cs);
  const modsHtml =
    modTags.length > 0
      ? modTags.map((t) => `<span class="card-mod-pill">${escapeHtml(t)}</span>`).join('')
      : '<span class="card-mod-pill is-idle">无生效效果</span>';

  const oppSeat = cs.hands.length > 1 ? (localSeat + 1) % cs.hands.length : -1;
  let oppHtml = '';
  if (oppSeat >= 0) {
    const oppHand = cs.hands[oppSeat] ?? [];
    if (st.mode === 'practice') {
      const oppNames = oppHand.map((id) => escapeHtml(getCardDef(id)?.nameZh ?? id)).join(' / ');
      oppHtml = `<span class="card-opp-badge">对手手牌 ${oppHand.length}${oppNames ? ` (${oppNames})` : ''}</span>`;
    } else {
      oppHtml = `<span class="card-opp-badge">对手手牌 ${oppHand.length}</span>`;
    }
  }
  const statusHtml = `${modsHtml}${oppHtml}`;

  if (st.role === 'spectator') {
    return { statusHtml, handHtml: '<span class="card-spectate-note">观战视角 · 卡牌八球对局中</span>' };
  }

  const hand = cs.hands[localSeat] ?? [];
  if (hand.length === 0) {
    return { statusHtml, handHtml: '<span class="card-spectate-note">当前无手牌</span>' };
  }

  const handHtml = hand
    .map((cardId) => {
      const def = getCardDef(cardId);
      if (!def) return '';
      const playable = g.phase !== 'over' && st.phase.kind !== 'stroke' && canPlayCard(cs, localSeat, g.turn, cardId);
      return `
        <button class="card-item card-cat--${def.category} card-rar--${def.rarity}" data-play-card="${escapeAttr(cardId)}" ${playable ? '' : 'disabled'}>
          <div class="card-item-head">
            <span class="card-cat">${CARD_CATEGORY_LABEL[def.category]}</span>
            <span class="card-rar">${CARD_RARITY_LABEL[def.rarity]}</span>
          </div>
          <div class="card-item-name">${escapeHtml(def.nameZh)}</div>
          <div class="card-item-desc">${escapeHtml(def.descZh)}</div>
        </button>
      `;
    })
    .join('');

  return { statusHtml, handHtml };
}

export function renderHelpPopoverHtml(st: HudState, touchUi: boolean): string {
  const variant = st.game!.variant;
  const spec = getVariant(variant);
  const renderKeyboardRows = (role: 'player' | 'spectator'): string =>
    getHelpKeybindingRows(role)
      .map((row) => `<span class="kbd">${escapeHtml(row.kbdLabel)}</span><span>${escapeHtml(row.helpDesc)}</span>`)
      .join('');
  const controlsHtml =
    st.role === 'spectator'
      ? touchUi
        ? `
          <span class="kbd">顶部视角</span><span>切换环视 / 导播视角 / 俯视全局</span>
          <span class="kbd">左侧摇杆</span><span>环视模式下推摇杆自由走动，右手同时拖拽转视角</span>
          <span class="kbd">单指拖拽</span><span>环视模式下自由转动观赛视角</span>
          <span class="kbd">双指捏合</span><span>环视模式下快速平移缩放</span>
          <span class="kbd">回放按钮</span><span>重看上一杆精彩击球过程</span>
        `
        : renderKeyboardRows('spectator')
      : touchUi
        ? `
          <span class="kbd">左侧摇杆</span><span>环视模式下推摇杆自由走位，右手拖拽可同时转动视角</span>
          <span class="kbd">伏身瞄准</span><span>点击伏身瞄准或轻点母球，从当前视线平滑伏身入位</span>
          <span class="kbd">单指拖拽</span><span>环视转动视角；伏身精细调线；俯视点选或精调微转</span>
          <span class="kbd">双指捏合</span><span>伏身缩放镜头与侧看袋口；环视模式双指平移</span>
          <span class="kbd">左侧拉杆</span><span>下拉蓄力松开出杆，推回顶部或横向划离拉杆即可取消</span>
          <span class="kbd">右下白球</span><span>展开调整击球点加塞与球杆仰角</span>
          <span class="kbd">精调 / 聚焦</span><span>伏身与俯视均支持精调慢速微转，聚焦贴杆收窄视野</span>
          <span class="kbd">吐烟 / 抖蓝粉</span><span>回合外轻遮目标球或袋口，点台面吐烟或点「取消吐烟」退出</span>
          <span class="kbd">拖动摆球</span><span>自由球时拖动预览，点确认落位</span>
        `
        : renderKeyboardRows('player');

  let rulesHtml = '';
  if (spec.family === 'snooker') {
    rulesHtml = `
      <ul class="rules-list">
        <li>红球 (1分) 与彩球 (黄2 绿3 棕4 蓝5 粉6 黑7) 交替击打，红球清完后按黄→黑顺序清台。</li>
        <li>对手犯规造成斯诺克可获得自由球权，可指定任意彩球作红球击打。</li>
        <li>分差大于台面剩余分数时需通过斯诺克迫使对手犯规追分。</li>
      </ul>
    `;
  } else if (spec.family === 'eightBall') {
    rulesHtml = `
      <ul class="rules-list">
        <li>开球后为自由球状态，合法打进全色 (1-7) 或花色 (9-15) 后确定各自花色组。</li>
        <li>清空本组目标球后击落 8 号黑球获胜；提前落 8 或击打 8 号犯规直接判负。</li>
        <li>开球犯规由对手在开球线后摆球，其余犯规对手获全台自由球；合法跳球不判犯规，跳出球台仍算犯规。</li>
        ${variant === 'cards' ? '<li>卡牌八球：每杆出杆前双方各可打出 1 张手牌（干扰 / 解局 / 场地 / 反制）；进球后由对手补牌，手牌上限 3 张。</li>' : ''}
      </ul>
    `;
  } else {
    const cfg = spec.chase!;
    rulesHtml = `
      <ul class="rules-list">
        <li>按台面最小号球顺序击打 1–${cfg.objectCount} 号球，合法击落 ${cfg.moneyBall} 号决胜球即胜出本盘。</li>
        <li>开球须满足至少 ${cfg.breakMinRails} 颗球碰库或进球；犯规由对手获全台自由球。</li>
        <li>连续 3 次犯规直接判负本盘。</li>
      </ul>
      <div class="rules-payout">
        赔率：普胜收上家 +${cfg.winPts} · 小金接清每人 +${cfg.smallGoldPts} · 大金清台每人 +${cfg.bigGoldPts} · 犯规付下家 -${cfg.foulPts}
      </div>
    `;
  }

  return `
    <div class="help-head">
      <h3>${spec.nameZh} · 操作与规则</h3>
      <button class="ui-icon-btn" data-act="toggle-help" aria-label="关闭说明">${ICONS.close}</button>
    </div>
    <div class="help-section">
      <div class="help-section-title">${touchUi ? '触控操作' : '键鼠操作'}</div>
      <div class="controls-grid">${controlsHtml}</div>
    </div>
    <div class="help-section">
      <div class="help-section-title">当前玩法规则</div>
      ${rulesHtml}
    </div>
  `;
}

export function renderDecideModalHtml(canPutBack: boolean, missed: boolean): string {
  return `
    <div class="modal-card">
      <h2>对手犯规 · 裁判裁决</h2>
      <p class="modal-desc">
        ${missed ? '对手未击中目标球，裁判宣判犯规并空杆 (Foul and a Miss)。你可以选择自己打、让对手原地续打，或将球复位让对手重打。' : '对手犯规。你可以从当前球形继续击球，或要求对手继续击打。'}
      </p>
      <div class="modal-actions">
        <button class="ui-btn ui-btn--primary ui-btn--block" data-decide="play">自己从此处击球</button>
        ${canPutBack ? '<button class="ui-btn ui-btn--block" data-decide="putBack">让对手从此处续打 (Put Back)</button>' : ''}
        ${missed ? '<button class="ui-btn ui-btn--block" data-decide="replace">球形复位让对手重打 (Replace)</button>' : ''}
      </div>
    </div>
  `;
}

export function renderFrameOverModalHtml(st: HudState): string {
  const g = st.game!;
  if (st.phase.kind !== 'frameOver') return '';
  const spec = getVariant(g.variant);
  const matchOver = st.phase.matchWinner >= 0;
  const isSpectator = st.role === 'spectator';
  const matchSummaryHtml = matchOver && !isSpectator ? renderMatchSummaryHtml(st.lastMatchSummary) : '';

  if (st.mode === 'exam' && st.activeExam) {
    const ex = st.activeExam;
    const def = getExamDef(ex.examId);
    const badge = EXAM_GRADE_BADGE[ex.grade];
    return `
      <div class="modal-card" style="text-align:center">
        <div class="brand-eyebrow">PAT / BU EXAM · ${escapeHtml(def.title)}</div>
        <h2><span class="grade-badge lg ${badge.cls}">${badge.label}</span> 总分 ${ex.score} / 100</h2>
        <p class="modal-desc">${escapeHtml(ex.lastFeedback || def.subtitle)}</p>
        ${matchSummaryHtml}
        <div class="modal-actions">
          <button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">重新考级</button>
          <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="trophies">查看荣誉与考级</button>
          <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `;
  }

  if (st.mode === 'daily' && st.activeDaily) {
    const d = st.activeDaily;
    const badge = EXAM_GRADE_BADGE[d.grade];
    return `
      <div class="modal-card" style="text-align:center">
        <div class="brand-eyebrow">DAILY CHALLENGE · ${d.spec.dateKey}</div>
        <h2>${d.cleared ? `残局通关 · <span class="grade-badge lg ${badge.cls}">${badge.label}</span>` : '残局挑战未过关'}</h2>
        <p class="modal-desc">用杆 ${d.shotsTaken} 杆 / 标准杆 ${d.spec.parShots} 杆${d.hadFoul ? ' · 出现犯规' : ''}</p>
        ${matchSummaryHtml}
        <div class="modal-actions">
          <button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">再次挑战</button>
          <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="trophies">查看荣誉档案</button>
          <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `;
  }

  if (st.mode === 'ghost' && st.activeGhost) {
    const gh = st.activeGhost.ghost;
    const def = getGhostDef(gh.ghostId);
    const title = gh.over
      ? gh.playerWon
        ? '击败幽灵夺胜！'
        : '幽灵赢下本场对决'
      : st.phase.winner === 0
        ? '清台击败幽灵！'
        : '幽灵拿下本盘';
    return `
      <div class="modal-card" style="text-align:center">
        <div class="brand-eyebrow">PLAYING THE GHOST · ${escapeHtml(def.title)}</div>
        <h2>${title}</h2>
        <p class="modal-desc">总比分 你 ${gh.playerRacks} : ${gh.ghostRacks} 幽灵 (抢 ${gh.raceTo}) · 最高连清 ${gh.bestStreak}<br/>${escapeHtml(st.activeGhost.lastFeedback)}</p>
        ${gh.over ? matchSummaryHtml : ''}
        <div class="modal-actions">
          ${
            gh.over
              ? `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">再战幽灵 (Rematch)</button>`
              : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="next-frame">继续下一盘 (Next Rack)</button>`
          }
          ${st.canReplay ? `<button class="ui-btn ui-btn--block" data-act="replay">回放上一杆</button>` : ''}
          <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `;
  }

  if (st.mode === 'tour' && st.activeTour && matchOver) {
    const run = st.activeTour.run;
    const ev = getTourEvent(run.eventId);
    const nextRoundLabel = run.round === 1 ? '半决赛' : '冠军决赛';
    const title = run.wonTitle
      ? `🏆 夺得「${ev.title}」冠军！`
      : !run.completed
        ? `晋级${nextRoundLabel}！`
        : `止步本轮 · ${ev.title}`;
    return `
      <div class="modal-card" style="text-align:center">
        <div class="brand-eyebrow">CAREER TOUR · ${escapeHtml(ev.title)}</div>
        <h2>${escapeHtml(title)}</h2>
        <p class="modal-desc">本次巡回赛累计获得 <strong>+${run.totalPrizeEarned}</strong> 筹码 · <strong>+${run.totalMeritEarned}</strong> 奖金积分</p>
        ${matchSummaryHtml}
        <div class="modal-actions">
          ${
            !run.completed
              ? `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="advance-tour">晋级下一轮 (${nextRoundLabel})</button>`
              : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="retry-challenge">重新报名该赛事</button>`
          }
          <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="trophies">查看荣誉室</button>
          ${st.canReplay ? `<button class="ui-btn ui-btn--block" data-act="replay">回放决胜一杆</button>` : ''}
          <button class="ui-btn ui-btn--block" data-act="leave-menu">返回主菜单</button>
        </div>
      </div>
    `;
  }

  const winnerName = st.players[st.phase.winner]?.name || `Player ${st.phase.winner + 1}`;
  const matchWinnerName = matchOver
    ? st.players[st.phase.matchWinner]?.name || `Player ${st.phase.matchWinner + 1}`
    : winnerName;
  const myReady = st.mode === 'online' && st.seat !== null && Boolean(st.players[st.seat]?.ready);
  const readyCount = st.players.filter((p) => p.ready).length;
  const readyLabel = `已准备 ${readyCount}/${st.playerCount}，等待确认...`;
  if (spec.family === 'chase') {
    const kindLabel = g.lastChaseKind ? CHASE_KIND_ZH[g.lastChaseKind] : '本盘结算';
    const rows: string[] = [];
    for (let i = 0; i < g.playerCount; i++) {
      const name = st.players[i]?.name || `Player ${i + 1}`;
      const delta = g.lastDeltas[i] ?? 0;
      const total = g.scores[i] ?? 0;
      const isWin = i === st.phase.winner;
      rows.push(`
        <div class="chase-sum-row ${isWin ? 'winner' : ''}">
          <span class="chase-sum-name">${escapeHtml(name)} <small>胜${g.frames[i] ?? 0}</small></span>
          <span class="chase-sum-delta ${delta > 0 ? 'pos' : delta < 0 ? 'neg' : ''}">${formatSigned(delta)}</span>
          <span class="chase-sum-total ${total > 0 ? 'pos' : total < 0 ? 'neg' : ''}">总分 ${formatSigned(total)}</span>
        </div>
      `);
    }

    const onlineDescHtml = isSpectator
      ? `<p class="modal-desc">观战中 · 等待球手准备下一局 (${readyCount}/${st.playerCount})</p>`
      : st.mode === 'online'
        ? `<p class="modal-desc">联机准备进度：已准备 ${readyCount}/${st.playerCount}</p>`
        : '';

    return `
      <div class="modal-card" style="text-align:center">
        <div class="brand-eyebrow">${matchOver ? `MATCH COMPLETE · ${spec.nameZh}结算` : `RACK ${g.frameNo}/${st.bestOf} · ${kindLabel}`}</div>
        <h2>${escapeHtml(matchOver ? matchWinnerName : winnerName)} ${matchOver ? '总分夺冠' : `获胜 (${kindLabel})`}</h2>
        <div class="chase-summary">${rows.join('')}</div>
        ${matchSummaryHtml}
        ${onlineDescHtml}
        <div class="modal-actions">
          ${
            isSpectator
              ? ''
              : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="next-frame" ${myReady ? 'disabled' : ''}>
                   ${myReady ? readyLabel : matchOver ? '再来一场' : '开始下一盘'}
                 </button>`
          }
          ${matchOver ? '<button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="leaderboard">查看排行榜</button>' : ''}
          ${st.canReplay ? '<button class="ui-btn ui-btn--block" data-act="replay">回放决胜一杆</button>' : ''}
          <button class="ui-btn ui-btn--block" data-act="leave-menu">${isSpectator ? '退出观战' : '返回主菜单'}</button>
        </div>
      </div>
    `;
  }

  const scoreText =
    spec.family === 'eightBall'
      ? `本局进球 ${g.scores[0]} : ${g.scores[1]} · 总局分 (${g.frames[0]} : ${g.frames[1]})`
      : `本局比分 ${g.scores[0]} : ${g.scores[1]} · 总局分 (${g.frames[0]} : ${g.frames[1]})`;

  return `
    <div class="modal-card" style="text-align:center">
      <div class="brand-eyebrow">${matchOver ? 'MATCH COMPLETE · 比赛结束' : `FRAME ${g.frameNo} COMPLETE`}</div>
      <h2>${escapeHtml(matchOver ? matchWinnerName : winnerName)} 获胜</h2>
      <p class="modal-desc">${scoreText}</p>
      ${isSpectator ? `<p class="modal-desc">观战中 · 等待球手准备下一局 (${readyCount}/${st.playerCount})</p>` : ''}
      ${matchSummaryHtml}
      <div class="modal-actions">
        ${
          isSpectator
            ? ''
            : `<button class="ui-btn ui-btn--primary ui-btn--block" data-act="next-frame" ${myReady ? 'disabled' : ''}>
                 ${myReady ? readyLabel : matchOver ? '再来一场' : '开始下一局'}
               </button>`
        }
        ${matchOver ? '<button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="leaderboard">查看排行榜</button>' : ''}
        ${st.canReplay ? '<button class="ui-btn ui-btn--block" data-act="replay">回放决胜一杆</button>' : ''}
        <button class="ui-btn ui-btn--block" data-act="leave-menu">${isSpectator ? '退出观战' : '返回主菜单'}</button>
      </div>
    </div>
  `;
}

export function renderPauseModalHtml(st: HudState, touchUi: boolean): string {
  const s = st.settings;
  const isSpectator = st.role === 'spectator';
  const modeCaps = MODE_CAPABILITIES[st.mode];
  const isChallengeMode = modeCaps.isChallenge;
  const canConcede = !isSpectator && !modeCaps.isSolo && st.game?.phase !== 'over';
  const roomStripHtml =
    st.mode === 'online' && st.roomCode
      ? `<div class="pause-room-strip">
           <div class="pause-room-meta">
             <span>房间码 <strong>${escapeHtml(st.roomCode)}</strong></span>
             <span>观战 <strong>${st.spectators.length}</strong></span>
           </div>
           <button class="ui-ghost" data-act="copy-watch">${ICONS.spectate}<span>复制观战链接</span></button>
         </div>`
      : '';

  return `
    <div class="modal-card">
      <h2>暂停与设置</h2>
      ${roomStripHtml}
      <div class="setting-row">
        <span>画质预设</span>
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
      <div class="modal-actions">
        <button class="ui-btn ui-btn--primary ui-btn--block" data-act="pause">${isSpectator ? '继续观战' : '继续游戏'}</button>
        <button class="ui-btn ui-btn--block" data-act="open-hub" data-hub="armory">馆藏 / 成就 / 荣誉 / 排行</button>
        ${isChallengeMode ? '<button class="ui-btn ui-btn--block" data-act="retry-challenge">重开当前挑战</button>' : ''}
        ${canConcede ? '<button class="ui-btn ui-btn--danger ui-btn--block" data-act="concede">认输本局</button>' : ''}
        <button class="ui-btn ui-btn--block" data-act="leave-menu">${isSpectator ? '退出观战' : '返回主菜单'}</button>
      </div>
    </div>
  `;
}
