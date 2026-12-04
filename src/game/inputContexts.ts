import type { CameraMode } from './camera.ts';
import type { PlayPhase, ScreenState } from './types.ts';

export type InputContextKind = 'menu' | 'place' | 'walk' | 'aimDown' | 'overhead' | 'watch';

export function resolveInputContext(params: {
  readonly screen: ScreenState;
  readonly phaseKind: PlayPhase['kind'];
  readonly cameraMode: CameraMode;
}): InputContextKind {
  const { screen, phaseKind, cameraMode } = params;
  if (screen !== 'table' || phaseKind === 'frameOver' || phaseKind === 'decide') {
    return 'menu';
  }
  if (phaseKind === 'place') {
    return cameraMode === 'overhead' ? 'overhead' : 'place';
  }
  if (cameraMode === 'walk') {
    return 'walk';
  }
  if (phaseKind === 'aim') {
    if (cameraMode === 'down') return 'aimDown';
    if (cameraMode === 'overhead') return 'overhead';
    return 'walk';
  }
  if (cameraMode === 'overhead') {
    return 'overhead';
  }
  return 'watch';
}

export function canEnterAimDown(phaseKind: PlayPhase['kind'], cameraMode: CameraMode): boolean {
  return phaseKind === 'aim' && cameraMode === 'walk';
}

export function canStandUpFromAim(phaseKind: PlayPhase['kind'], cameraMode: CameraMode): boolean {
  return phaseKind === 'aim' && cameraMode === 'down';
}
