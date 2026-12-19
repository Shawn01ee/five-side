import { defaultGraphicsSettings } from '../config/GraphicsConfig';
import { PitchGeometry } from '../domain/models/PitchGeometry';
import { InputManager } from '../infrastructure/InputManager';
import { LocalRosterRepository, browserStore } from '../infrastructure/LocalRosterRepository';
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
  const settings = defaultGraphicsSettings();
  const renderer = new GameRenderer(canvas, new PitchGeometry(), teams, settings);
  const input = new InputManager(win);
  const rosters = new LocalRosterRepository(browserStore(), teams);
  const game = new Game({ window: win, document: doc, uiRoot, renderer, input, rosters, settings });
  game.start();
  return game;
};
