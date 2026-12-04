import { isHonorBadgeVisible } from '../../shared/etiquette.ts';
import type { SportsmanshipState } from '../../shared/etiquette.ts';
import type { FlukePromptView } from '../game/flukeApology.ts';

export interface FlukeBannerController {
  update(view: FlukePromptView | null): void;
}

export function mountFlukeBanner(stageEl: HTMLElement, onApologize: () => void): FlukeBannerController {
  const el = document.createElement('div');
  el.className = 'fluke-prompt interactive hidden';
  el.setAttribute('data-role', 'fluke-prompt');
  el.innerHTML = `
    <div class="fluke-prompt-main">
      <span class="fluke-prompt-reason" data-role="fluke-reason"></span>
      <button type="button" class="ui-btn ui-btn--sm ui-btn--primary fluke-prompt-btn" data-act="fluke-apologize">
        摆手致歉 <kbd>9</kbd>
      </button>
    </div>
    <div class="fluke-prompt-track">
      <div class="fluke-prompt-fill" data-role="fluke-fill"></div>
    </div>
  `;
  stageEl.appendChild(el);

  const reasonEl = el.querySelector<HTMLElement>('[data-role="fluke-reason"]')!;
  const fillEl = el.querySelector<HTMLElement>('[data-role="fluke-fill"]')!;
  const btnEl = el.querySelector<HTMLButtonElement>('[data-act="fluke-apologize"]')!;
  btnEl.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onApologize();
  });

  let lastReasonText = '';
  let lastPct = '';
  let lastVisible = false;

  return {
    update(view: FlukePromptView | null): void {
      const visible = Boolean(view?.activeForLocal);
      if (visible !== lastVisible) {
        el.classList.toggle('hidden', !visible);
        lastVisible = visible;
      }
      if (!view || !visible) return;
      const secs = (view.remainingMs / 1000).toFixed(1);
      const reasonText = `${view.reasonLabelZh} · ${secs}s`;
      if (reasonText !== lastReasonText) {
        reasonEl.textContent = reasonText;
        lastReasonText = reasonText;
      }
      const pct = `${Math.max(0, Math.min(100, (view.remainingMs / view.totalMs) * 100)).toFixed(1)}%`;
      if (pct !== lastPct) {
        fillEl.style.width = pct;
        lastPct = pct;
      }
    },
  };
}

export function formatSportsmanshipBadgeHtml(sr: SportsmanshipState): string {
  const honor = isHonorBadgeVisible(sr) ? '<span class="sr-honor-badge">风度徽章</span>' : '';
  return `<span class="sr-pill sr-tier-${sr.tier.toLowerCase()}" title="体育精神评分 ${sr.rating}/100">SR ${sr.tier} ${sr.rating}</span>${honor}`;
}
