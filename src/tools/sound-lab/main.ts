import { CLIP_ORDER, renderWhole } from '../../audio/CrowdClips';
import type { SoundCue } from '../../audio/SoundCues';
import { SoundEngine } from '../../audio/SoundEngine';

/**
 * Sound lab: every sound of the game on a button, played by the game's own engine, so the
 * balance can be judged by ear. The bar shows the level that leaves the mixer.
 */

type Sheet = ReadonlyArray<readonly [title: string, sounds: ReadonlyArray<readonly [label: string, cues: readonly SoundCue[]]>]>;

const SHEET: Sheet = [
  ['Ball', [
    ['Shot, soft', [{ kind: 'shot', intensity: 0.2 }]],
    ['Shot', [{ kind: 'shot', intensity: 0.55 }]],
    ['Thunderbolt', [{ kind: 'shot', intensity: 1 }]],
    ['Pass', [{ kind: 'pass', intensity: 0.55 }]],
    ['Lob', [{ kind: 'lob', intensity: 0.6 }]],
    ['Header', [{ kind: 'head', intensity: 0.7 }]],
    ['Touch', [{ kind: 'touch', intensity: 0.6 }]],
    ['Control', [{ kind: 'trap', intensity: 0.6 }]],
    ['Bounce', [{ kind: 'bounce', intensity: 0.6 }]],
    ['Block', [{ kind: 'block', intensity: 0.8 }]],
    ['Post', [{ kind: 'post', intensity: 0.9 }]],
    ['Net', [{ kind: 'net', intensity: 0.9 }]],
    ['Catch', [{ kind: 'catch', intensity: 0.7 }]],
    ['Parry', [{ kind: 'parry', intensity: 0.8 }]],
  ]],
  ['Players and referee', [
    ['Steps', [0, 0.27, 0.54, 0.81].map((delay) => ({ kind: 'step', intensity: 0.9, delay }) as const)],
    ['Cut', [{ kind: 'cut', intensity: 0.8 }]],
    ['Tackle', [{ kind: 'tackle', intensity: 0.7 }]],
    ['Slide', [{ kind: 'slide', intensity: 0.9 }]],
    ['Fall', [{ kind: 'fall', intensity: 0.9 }]],
    ['Whistle', [{ kind: 'whistle', intensity: 0.9, blasts: [0.35] }]],
    ['Full time', [{ kind: 'whistle', intensity: 1, blasts: [0.35, 0.35, 0.9] }]],
    ['Heartbeat', [0, 0.95, 1.9].map((delay) => ({ kind: 'heart', intensity: 0.7, delay }) as const)],
  ]],
  ['Crowd', [
    ['Goal', [{ kind: 'roar', intensity: 1 }]],
    ['Goal against', [{ kind: 'groan', intensity: 1 }, { kind: 'roar', intensity: 0.22, delay: 0.2 }]],
    ['So close', [{ kind: 'ooh', intensity: 0.9 }]],
    ['Applause', [{ kind: 'applause', intensity: 0.9 }]],
    ['Clap along', [0, 0.46, 0.92, 1.15, 1.38].map((delay) => ({ kind: 'clap', intensity: 0.85, delay }) as const)],
  ]],
  ['Moments', [
    ['A goal, start to finish', [
      { kind: 'shot', intensity: 0.95 },
      { kind: 'net', intensity: 0.85, delay: 0.5 },
      { kind: 'roar', intensity: 1, delay: 0.52 },
      { kind: 'whistle', intensity: 0.9, blasts: [0.35], delay: 0.97 },
      { kind: 'applause', intensity: 0.8, delay: 2.9 },
    ]],
    ['Off the post', [{ kind: 'shot', intensity: 0.8 }, { kind: 'post', intensity: 0.9, delay: 0.45 }, { kind: 'ooh', intensity: 0.9, delay: 0.53 }]],
    ['Saved', [{ kind: 'shot', intensity: 0.7 }, { kind: 'parry', intensity: 0.8, delay: 0.45 }, { kind: 'applause', intensity: 0.9, delay: 0.6 }]],
  ]],
  ['Menus', (['move', 'select', 'back', 'tick', 'card', 'coin', 'lucky'] as const).map((kind) => [kind, [{ kind, intensity: 0.7 }]] as const)],
];

const lab = document.getElementById('lab')!;
const bar = document.querySelector<HTMLElement>('#level i')!;
let engine: SoundEngine | null = null;
let ctx: AudioContext | null = null;
let level = 0;
let heat = 0;

/** Browsers start audio only on a press. */
const start = (): SoundEngine => {
  void ctx?.resume();
  if (engine) return engine;
  ctx = new AudioContext();
  const made = new SoundEngine(ctx);
  for (const id of CLIP_ORDER) made.addClip(id, renderWhole(id));
  const meter = ctx.createAnalyser();
  made.output.connect(meter);
  const wave = new Float32Array(meter.fftSize);
  setInterval(() => {
    meter.getFloatTimeDomainData(wave);
    bar.style.width = `${Math.min(100, Math.max(...wave.map(Math.abs)) * 100)}%`;
    made.setCrowd({ level, heat });
  }, 110);
  engine = made;
  return made;
};

const slider = (label: string, onInput: (v: number) => void): HTMLElement => {
  const row = document.createElement('label');
  const text = document.createElement('span');
  text.textContent = label;
  const input = document.createElement('input');
  Object.assign(input, { type: 'range', min: '0', max: '1', step: '0.05', value: '0' });
  input.addEventListener('input', () => {
    start();
    onInput(Number(input.value));
  });
  row.append(text, input);
  return row;
};

for (const [title, sounds] of SHEET) {
  const h = document.createElement('h2');
  h.textContent = title;
  const row = document.createElement('div');
  row.className = 'row';
  for (const [label, cues] of sounds) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => {
      const e = start();
      for (const cue of cues) e.play(cue);
    });
    row.append(b);
  }
  lab.append(h, row);
}
const h = document.createElement('h2');
h.textContent = 'All the time';
lab.append(h, slider('Crowd', (v) => (level = v)), slider('Tension', (v) => (heat = v)), slider('Rain', (v) => start().setRain(v)));
