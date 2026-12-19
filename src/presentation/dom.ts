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
