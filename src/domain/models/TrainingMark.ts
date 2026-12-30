/** Something drawn on the training pitch: a gate to run through, or a lit part of the goal. */
export type Mark =
  | { readonly kind: 'gate'; readonly x: number; readonly z: number; readonly angle: number; readonly lit: boolean }
  | { readonly kind: 'zone'; readonly z: number; readonly y: number; readonly width: number; readonly height: number };
