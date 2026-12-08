import * as THREE from 'three';

import type { AvatarActivity, EmoteId } from '../../shared/avatar.ts';
import type { RefereePhase } from '../../shared/renderTypes.ts';
import type { AvatarFacialExpressions } from './avatarMesh.ts';
import { clamp } from './kinematicsMath.ts';

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

type GazeFixationMode = 'cueBall' | 'objectBall' | 'quietEye' | 'worldFocus';

export interface PlayerGazeInput {
  readonly dt: number;
  readonly activity: AvatarActivity;
  readonly cueBallPos: readonly [number, number, number];
  readonly objectBallPos: readonly [number, number, number];
  readonly worldFocusPos: readonly [number, number, number];
  readonly quietEyeLock: boolean;
  readonly emote: EmoteId | null;
  readonly emoteWeight: number;
}

export interface GazeAndExpressionOutput {
  readonly headTarget: THREE.Vector3;
  readonly eyeTarget: THREE.Vector3;
  readonly fixationMode: GazeFixationMode;
  readonly quietEyeActive: boolean;
  readonly saccadeCount: number;
  readonly expressions: Required<
    Pick<
      AvatarFacialExpressions,
      'blink' | 'blinkLeft' | 'blinkRight' | 'smile' | 'attentive' | 'browDown' | 'cheekSquint' | 'jawOpen'
    >
  >;
}

export interface RefereeGazeInput {
  readonly dt: number;
  readonly phase: RefereePhase;
  readonly baseGazeTarget: readonly [number, number, number];
  readonly ballFocus: readonly [number, number, number];
  readonly shooterEye: readonly [number, number, number];
  readonly reachWeight: number;
}

const SACCADE_DURATION_SEC = 0.055;
const HEAD_LAG_TAU_SEC = 0.16;
const BLINK_DURATION_SEC = 0.135;

/**
 * Drives cue-ball <-> object-ball saccadic gaze shifts during aiming, Quiet-Eye lock
 * before and during delivery, eye-before-head saccade timing, and VRM 1.0 facial blendshapes.
 */
export class SaccadicGazeController {
  private readonly seed: number;
  private initialized = false;
  private clock = 0;
  private dwellTimer = 0;
  private nextDwellSec = 0.72;
  private lookingAtObject = false;
  private saccadeElapsed = SACCADE_DURATION_SEC;
  private saccadeCount = 0;
  private blinkTimer = 1.4;
  private blinkInterval = 3.8;
  private blinkPhase = 0;

  private readonly saccadeFrom = new THREE.Vector3();
  private readonly saccadeTo = new THREE.Vector3();
  private readonly curEyeTarget = new THREE.Vector3();
  private readonly curHeadTarget = new THREE.Vector3();

  constructor(seed = 0) {
    this.seed = seed;
    this.blinkTimer = 1.1 + ((Math.abs(seed) * 0.73) % 1.9);
  }

  reset(): void {
    this.initialized = false;
    this.clock = 0;
    this.dwellTimer = 0;
    this.nextDwellSec = 0.72;
    this.lookingAtObject = false;
    this.saccadeElapsed = SACCADE_DURATION_SEC;
    this.saccadeCount = 0;
    this.blinkTimer = 1.1 + ((Math.abs(this.seed) * 0.73) % 1.9);
    this.blinkPhase = 0;
  }

  private deterministicFrac(step: number): number {
    const x = Math.sin((step + 1) * 12.9898 + (this.seed + 1) * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  private beginSaccade(nextTarget: THREE.Vector3): void {
    this.saccadeFrom.copy(this.curEyeTarget);
    this.saccadeTo.copy(nextTarget);
    this.saccadeElapsed = 0;
    this.saccadeCount++;
  }

  private stepBlink(dt: number, suppress: boolean): number {
    if (suppress) {
      this.blinkPhase = 0;
      this.blinkTimer = Math.max(this.blinkTimer, 0.35);
      return 0;
    }
    if (this.blinkPhase > 0) {
      this.blinkPhase += dt / BLINK_DURATION_SEC;
      if (this.blinkPhase >= 1) {
        this.blinkPhase = 0;
        const r = this.deterministicFrac(Math.floor(this.clock * 10) + this.saccadeCount);
        this.blinkInterval = 3.1 + r * 2.1;
        this.blinkTimer = this.blinkInterval;
        return 0;
      }
      return Math.sin(this.blinkPhase * Math.PI);
    }
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkPhase = 0.001;
      return 0.05;
    }
    return 0;
  }

  stepPlayer(input: PlayerGazeInput): GazeAndExpressionOutput {
    const safeDt = Number.isFinite(input.dt) && input.dt > 0 ? Math.min(0.1, input.dt) : 0;
    this.clock += safeDt;

    const cueVec = new THREE.Vector3(input.cueBallPos[0], input.cueBallPos[1], input.cueBallPos[2]);
    const objVec = new THREE.Vector3(input.objectBallPos[0], input.objectBallPos[1], input.objectBallPos[2]);
    const worldVec = new THREE.Vector3(input.worldFocusPos[0], input.worldFocusPos[1], input.worldFocusPos[2]);

    const isAiming = input.activity === 'aiming';
    const isFeathering = input.activity === 'feathering';
    const isStroking = input.activity === 'stroking';
    const quietEyeActive = input.quietEyeLock || isStroking;

    let fixationMode: GazeFixationMode = 'worldFocus';
    let desiredTarget = worldVec;

    if (quietEyeActive) {
      fixationMode = 'quietEye';
      desiredTarget = objVec;
      this.dwellTimer = 0;
      if (!this.lookingAtObject && this.initialized) {
        this.lookingAtObject = true;
        this.beginSaccade(objVec);
      }
    } else if (isAiming || isFeathering) {
      this.dwellTimer += safeDt;
      if (this.dwellTimer >= this.nextDwellSec) {
        this.dwellTimer = 0;
        this.lookingAtObject = !this.lookingAtObject;
        const r = this.deterministicFrac(this.saccadeCount + 3);
        const baseDwell = this.lookingAtObject ? 0.82 : 0.56;
        const featherFactor = isFeathering ? 0.78 : 1.0;
        this.nextDwellSec = (baseDwell + r * 0.42) * featherFactor;
        this.beginSaccade(this.lookingAtObject ? objVec : cueVec);
      }
      fixationMode = this.lookingAtObject ? 'objectBall' : 'cueBall';
      desiredTarget = this.lookingAtObject ? objVec : cueVec;
    } else {
      fixationMode = 'worldFocus';
      desiredTarget = worldVec;
      this.dwellTimer = 0;
    }

    if (!this.initialized) {
      this.curEyeTarget.copy(desiredTarget);
      this.curHeadTarget.copy(desiredTarget);
      this.saccadeFrom.copy(desiredTarget);
      this.saccadeTo.copy(desiredTarget);
      this.saccadeElapsed = SACCADE_DURATION_SEC;
      this.initialized = true;
    } else {
      if (this.saccadeElapsed < SACCADE_DURATION_SEC) {
        this.saccadeElapsed = Math.min(SACCADE_DURATION_SEC, this.saccadeElapsed + safeDt);
        this.saccadeTo.copy(desiredTarget);
        const u = smoothstep01(this.saccadeElapsed / SACCADE_DURATION_SEC);
        this.curEyeTarget.lerpVectors(this.saccadeFrom, this.saccadeTo, u);
      } else {
        const trackAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt / 0.024) : 1;
        this.curEyeTarget.lerp(desiredTarget, trackAlpha);
      }

      const headTau = quietEyeActive ? 0.08 : HEAD_LAG_TAU_SEC;
      const headAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt / headTau) : 1;
      this.curHeadTarget.lerp(desiredTarget, headAlpha);
    }

    const blink = this.stepBlink(safeDt, quietEyeActive);
    let browDown = 0;
    let cheekSquint = 0;
    let smile = 0;
    let attentive = 0.25;
    let jawOpen = 0;

    if (quietEyeActive) {
      browDown = 0.34;
      cheekSquint = 0.28;
      attentive = 0.72;
    } else if (isAiming || isFeathering) {
      browDown = isFeathering ? 0.28 : 0.2;
      cheekSquint = isFeathering ? 0.22 : 0.16;
      attentive = 0.58;
    } else if (input.activity === 'chalking') {
      attentive = 0.42;
      browDown = 0.08;
    } else if (input.emote && input.emoteWeight > 0.01) {
      const ew = clamp(input.emoteWeight, 0, 1);
      if (input.emote === 'applaud' || input.emote === 'apologize') {
        smile = 0.48 * ew;
        cheekSquint = 0.22 * ew;
      } else if (input.emote === 'hurry' || input.emote === 'taunt') {
        browDown = 0.38 * ew;
        attentive = 0.55 * ew;
      } else if (input.emote === 'shrug') {
        attentive = 0.65 * ew;
        jawOpen = 0.12 * ew;
      }
    }

    return {
      headTarget: this.curHeadTarget.clone(),
      eyeTarget: this.curEyeTarget.clone(),
      fixationMode,
      quietEyeActive,
      saccadeCount: this.saccadeCount,
      expressions: {
        blink,
        blinkLeft: blink,
        blinkRight: blink,
        smile,
        attentive,
        browDown,
        cheekSquint,
        jawOpen,
      },
    };
  }

  stepReferee(input: RefereeGazeInput): GazeAndExpressionOutput {
    const safeDt = Number.isFinite(input.dt) && input.dt > 0 ? Math.min(0.1, input.dt) : 0;
    this.clock += safeDt;

    const baseVec = new THREE.Vector3(input.baseGazeTarget[0], input.baseGazeTarget[1], input.baseGazeTarget[2]);
    const ballVec = new THREE.Vector3(input.ballFocus[0], input.ballFocus[1], input.ballFocus[2]);
    const shooterVec = new THREE.Vector3(input.shooterEye[0], input.shooterEye[1], input.shooterEye[2]);

    const isSpotting =
      input.phase === 'reachAndPick' || input.phase === 'reachAndPlace' || input.phase === 'rackSettle';
    const quietEyeActive = isSpotting && input.reachWeight > 0.45;
    let desiredTarget = baseVec;
    let fixationMode: GazeFixationMode = 'worldFocus';

    if (quietEyeActive) {
      fixationMode = 'quietEye';
      desiredTarget = baseVec;
    } else if (input.phase === 'standby') {
      this.dwellTimer += safeDt;
      if (this.dwellTimer >= this.nextDwellSec) {
        this.dwellTimer = 0;
        this.lookingAtObject = !this.lookingAtObject;
        const r = this.deterministicFrac(this.saccadeCount + 11);
        this.nextDwellSec = this.lookingAtObject ? 1.4 + r * 0.9 : 0.75 + r * 0.5;
        this.beginSaccade(this.lookingAtObject ? ballVec : shooterVec);
      }
      fixationMode = this.lookingAtObject ? 'objectBall' : 'worldFocus';
      desiredTarget = this.lookingAtObject ? ballVec : shooterVec;
    } else {
      desiredTarget = baseVec;
      this.dwellTimer = 0;
    }

    if (!this.initialized) {
      this.curEyeTarget.copy(desiredTarget);
      this.curHeadTarget.copy(desiredTarget);
      this.saccadeFrom.copy(desiredTarget);
      this.saccadeTo.copy(desiredTarget);
      this.saccadeElapsed = SACCADE_DURATION_SEC;
      this.initialized = true;
    } else {
      if (this.saccadeElapsed < SACCADE_DURATION_SEC) {
        this.saccadeElapsed = Math.min(SACCADE_DURATION_SEC, this.saccadeElapsed + safeDt);
        this.saccadeTo.copy(desiredTarget);
        const u = smoothstep01(this.saccadeElapsed / SACCADE_DURATION_SEC);
        this.curEyeTarget.lerpVectors(this.saccadeFrom, this.saccadeTo, u);
      } else {
        const trackAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt / 0.028) : 1;
        this.curEyeTarget.lerp(desiredTarget, trackAlpha);
      }
      const headAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt / 0.14) : 1;
      this.curHeadTarget.lerp(desiredTarget, headAlpha);
    }

    const blink = this.stepBlink(safeDt, quietEyeActive);
    const smile = input.phase === 'standby' || input.phase === 'retreat' ? 0.24 : 0.08;
    const attentive = isSpotting ? 0.85 : input.phase === 'standby' ? 0.32 : 0.6;
    const browDown = quietEyeActive ? 0.14 : 0.0;
    const cheekSquint = smile * 0.45 + (quietEyeActive ? 0.1 : 0);

    return {
      headTarget: this.curHeadTarget.clone(),
      eyeTarget: this.curEyeTarget.clone(),
      fixationMode,
      quietEyeActive,
      saccadeCount: this.saccadeCount,
      expressions: {
        blink,
        blinkLeft: blink,
        blinkRight: blink,
        smile,
        attentive,
        browDown,
        cheekSquint,
        jawOpen: 0,
      },
    };
  }
}
