// Temporary entry point used while the render layer is being brought up.

import { CUE } from '../shared/constants.ts';
import { World } from '../shared/physics.ts';
import { defaultCuePlacement, newFrame } from '../shared/rules.ts';
import { Engine, QUALITY } from './render/engine.ts';
import type { QualityName } from './render/engine.ts';
import { Stage } from './render/stage.ts';

const canvas = document.getElementById('view') as HTMLCanvasElement;
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block';
const engine = new Engine(canvas);
const params = new URLSearchParams(location.search);
engine.quality = QUALITY[(params.get('q') as QualityName) ?? 'high'] ?? QUALITY.high;
const stage = new Stage(engine);
const world = new World();
const frame = newFrame(5, 0, [0, 0], 1);
[frame.xz[0], frame.xz[1]] = defaultCuePlacement(frame);
frame.on[CUE] = true;
world.setLayout(frame.xz, frame.on);
const view = (params.get('cam') ?? '-3.1,0.84,0.9,0.2,0,0').split(',').map(Number);
stage.camera.position.set(view[0], view[1], view[2]);
stage.camera.lookAt(view[3], view[4], view[5]);
stage.cue.address({ x: frame.xz[0], z: frame.xz[1], dx: 0.995, dz: -0.1, el: 0.05, oa: 0, ob: 0, pull: 0.02 });
addEventListener('resize', () => engine.resize());
document.getElementById('boot')?.classList.add('done');
let frames = 0;
const loop = (): void => {
  stage.balls.sync(world, 1 / 60);
  engine.render();
  frames++;
  requestAnimationFrame(loop);
};
loop();
Object.assign(window, { __snooker: { stage, world, engine, frames: () => frames } });
