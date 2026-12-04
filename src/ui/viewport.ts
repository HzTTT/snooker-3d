export type LayoutTier = 'desktop' | 'tablet' | 'phone-portrait' | 'phone-landscape';

export interface ViewportProfile {
  width: number;
  height: number;
  aspect: number;
  coarsePointer: boolean;
  touchCapable: boolean;
  tier: LayoutTier;
  compactHud: boolean;
}

export function computeViewportProfile(
  width: number,
  height: number,
  coarsePointer: boolean,
  maxTouchPoints: number,
): ViewportProfile {
  const w = Math.max(1, Math.round(Number.isFinite(width) ? width : 1));
  const h = Math.max(1, Math.round(Number.isFinite(height) ? height : 1));
  const aspect = w / h;
  const touchCapable = coarsePointer || maxTouchPoints > 0;

  let tier: LayoutTier;
  if (h <= 520 && w > h) {
    tier = 'phone-landscape';
  } else if (w <= 680 && h >= w) {
    tier = 'phone-portrait';
  } else if (w <= 1024 || h <= 640) {
    tier = 'tablet';
  } else {
    tier = 'desktop';
  }

  return {
    width: w,
    height: h,
    aspect,
    coarsePointer,
    touchCapable,
    tier,
    compactHud: tier !== 'desktop',
  };
}

export function readViewportProfile(): ViewportProfile {
  if (typeof window === 'undefined') {
    return computeViewportProfile(1280, 720, false, 0);
  }
  const width = window.visualViewport?.width ?? window.innerWidth;
  const height = window.visualViewport?.height ?? window.innerHeight;
  const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const maxTouchPoints = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints ?? 0) : 0;
  return computeViewportProfile(width, height, coarsePointer, maxTouchPoints);
}
