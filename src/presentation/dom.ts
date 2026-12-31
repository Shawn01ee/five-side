import type { TeamSetup } from '../domain/models/TeamSetup';

/**
 * Tiny DOM helpers. All user-provided strings (team and player names) go through
 * `textContent`, never innerHTML, so names are always rendered as plain text.
 */
export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const button = (label: string, onClick: () => void, className = 'menu'): HTMLButtonElement => {
  const b = el('button', className, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};

export const hex = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/** A team's three colours. */
export const kit = (team: TeamSetup): HTMLElement => {
  const k = el('span', 'kit');
  for (const c of [team.kit.primary, team.kit.secondary, team.kit.shorts]) {
    const i = el('i');
    i.style.background = hex(c);
    k.append(i);
  }
  return k;
};

/** WCAG relative luminance of an sRGB colour (0 black, 1 white). */
const relativeLuminance = (r: number, g: number, b: number): number => {
  const lin = (v: number): number => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

/**
 * A kit colour as text colour on the dark panels (about #0e1b20): a navy or black kit would vanish,
 * so a dark colour is lightened (mixed with white) until its contrast with the panel is about 3:1,
 * the least for large bold text. Colours that already read are returned unchanged.
 */
export const readableHex = (color: number, minLuminance = 0.125): string => {
  let r = (color >> 16) & 255;
  let g = (color >> 8) & 255;
  let b = color & 255;
  for (let i = 0; i < 20 && relativeLuminance(r, g, b) < minLuminance; i++) {
    r += (255 - r) * 0.1;
    g += (255 - g) * 0.1;
    b += (255 - b) * 0.1;
  }
  return hex((Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b));
};
