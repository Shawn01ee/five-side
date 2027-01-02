import { mannerOf } from './Manners';
import { defaultGraphicsSettings } from '../config/GraphicsConfig';
import { PitchGeometry } from '../domain/models/PitchGeometry';
import { InputManager } from '../infrastructure/InputManager';
import { JsonSlot } from '../infrastructure/JsonSlot';
import { LocalRosterRepository, browserStore } from '../infrastructure/LocalRosterRepository';
import { CONTROL_KEY, loadControl } from '../infrastructure/ControlSettings';
import { loadSound, SOUND_KEY } from '../infrastructure/SoundSettings';
import { AudioManager, SilentAudio } from '../audio/AudioManager';
import { TouchControls } from '../presentation/TouchControls';
import { GameRenderer } from '../rendering/GameRenderer';
import { DefaultAwayTeam, DefaultHomeTeam } from './DefaultRosters';
import { Game } from './Game';

/**
 * The single place where concrete browser-facing implementations are created and
 * wired together. Everything below receives its dependencies explicitly.
 */
export const bootstrap = (win: Window, doc: Document): Game => {
  const canvas = doc.getElementById('game-canvas');
  const uiRoot = doc.getElementById('ui-root');
  if (!(canvas instanceof HTMLCanvasElement) || !(uiRoot instanceof HTMLElement)) {
    throw new Error('FIVE SIDE: missing #game-canvas or #ui-root');
  }
  const teams = { home: DefaultHomeTeam, away: DefaultAwayTeam };
  const mobile = TouchControls.supported(win);
  const settings = { ...defaultGraphicsSettings(mobile), ...loadSound(new JsonSlot(browserStore(), SOUND_KEY)), ...loadControl(new JsonSlot(browserStore(), CONTROL_KEY)) };
  // Respect the OS "reduce motion" preference for camera shake.
  if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) settings.screenShake = false;
  const renderer = new GameRenderer(canvas, new PitchGeometry(), teams, settings, mannerOf);
  const input = new InputManager(win);
  const rosters = new LocalRosterRepository(browserStore(), teams);
  // Phones and tablets get on-screen controls; PCs never do.
  if (mobile) doc.documentElement.classList.add('touch-device');
  const touch = mobile ? new TouchControls(uiRoot, input) : null;
  const audio = AudioManager.supported(win) ? new AudioManager(win) : new SilentAudio();
  audio.setVolume(settings.volume);
  audio.setCrowdVolume(settings.crowdVolume);
  const game = new Game({ window: win, document: doc, uiRoot, renderer, input, rosters, settings, touch, audio });
  game.start();
  return game;
};
