// Shared pure shot command type shared by match execution and telemetry without creating a cycle.

import type { Shot } from './physics.ts';

export interface ShotCmd {
  shot: Shot;
  nominated: number;
  cue: [number, number] | null;
}
