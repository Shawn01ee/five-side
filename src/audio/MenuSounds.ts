import type { IGameAudio } from './AudioManager';
import type { SoundCue } from './SoundCues';

const PRESSED = 'button, select, summary, a, [role="button"]';
/** Two reactions to the same press this close together (ms) are one sound. */
const SAME_PRESS = 45;
/** A slider being dragged speaks at most this often (ms). */
const SLIDER = 90;

/**
 * The sound of the menus: a short blip for moving, choosing and going back. A screen with a
 * sound of its own for a press (a card, a coin, a reel) keeps it, and the blip stays quiet.
 */
export class MenuSounds {
  private last = -1e9;
  private pressedInMenu = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly audio: IGameAudio,
    private readonly inMenu: () => boolean,
    private readonly now: () => number = () => performance.now(),
  ) {
    root.addEventListener('click', this.onPress, true);
    root.addEventListener('click', this.onPressed);
    root.addEventListener('input', this.onInput);
  }

  /** A sound a screen asked for itself. */
  play(cue: SoundCue): void {
    this.last = this.now();
    this.audio.play(cue);
  }

  /** A key the open screen has just acted on. */
  key(code: string): void {
    if (code === 'Escape') this.blip('back');
    else if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') this.blip('select');
    else this.blip('move');
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onPress, true);
    this.root.removeEventListener('click', this.onPressed);
    this.root.removeEventListener('input', this.onInput);
  }

  /** Before the button acts: the press may close the menu (kick-off), and is still a menu press. */
  private readonly onPress = (): void => {
    this.pressedInMenu = this.inMenu();
  };

  private readonly onPressed = (e: Event): void => {
    const button = this.pressedInMenu && e.target instanceof Element ? e.target.closest(PRESSED) : null;
    if (button) this.blip(button.classList.contains('s-back') ? 'back' : 'select');
  };

  /** A slider is heard at the loudness it is set to; the crowd's answers with clapping hands. */
  private readonly onInput = (e: Event): void => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.type !== 'range' || this.now() - this.last < SLIDER) return;
    this.play(t.dataset.sound === 'crowd' ? { kind: 'clap', intensity: 0.8 } : { kind: t.dataset.sound === 'all' ? 'pass' : 'move', intensity: 0.6 });
  };

  private blip(kind: 'move' | 'select' | 'back'): void {
    if (this.now() - this.last < SAME_PRESS) return;
    this.play({ kind, intensity: 1 });
  }
}
