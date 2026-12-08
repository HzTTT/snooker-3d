import './ui/styles.css';
import './ui/chalk.css';
import type { EmoteId } from '../shared/avatar.ts';
import { SnookerApp } from './game/app.ts';
import type { TableStance } from './game/types.ts';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;
const app = new SnookerApp(canvas, uiRoot);

const snookerHandle = {
  app,
  stage: app.stage,
  world: app.world,
  engine: app.engine,
  frames: () => app.getDiagnostics().frames,
  diag: () => app.getDiagnostics(),
  get desyncCount(): number {
    return app.getDesyncCount();
  },
  lastDesync: () => app.getLastDesync(),
  desyncReports: () => app.getDesyncReports(),
  fire: (speed?: number) => app.fireCurrentAim(speed),
  chalk: () => app.triggerChalk(),
  emote: (id: EmoteId) => app.triggerEmote(id),
  triggerSeatEmote: (seat: number, id: EmoteId) => app.debugTriggerSeatEmote(seat, id),
  setStance: (stance: TableStance) => app.setTableStance(stance),
  triggerRefereeDemo: (kind: 'respot' | 'replace' | 'rerack') => app.debugTriggerRefereeDemo(kind),
  cancelReferee: () => app.debugCancelReferee(),
};

Object.assign(window, { __snooker: snookerHandle });
