import './ui/styles.css';
import './ui/chalk.css';
import { SnookerApp } from './game/app.ts';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;
const app = new SnookerApp(canvas, uiRoot);

Object.assign(window, {
  __snooker: {
    app,
    stage: app.stage,
    world: app.world,
    engine: app.engine,
    frames: () => app.getDiagnostics().frames,
    diag: () => app.getDiagnostics(),
    fire: (speed?: number) => app.fireCurrentAim(speed),
    chalk: () => app.triggerChalk(),
  },
});
