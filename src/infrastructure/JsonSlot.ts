import type { KeyValueStore } from './LocalRosterRepository';

/** One JSON value in LocalStorage. Never throws; whoever reads it checks what came back. */
export class JsonSlot {
  constructor(
    private readonly store: KeyValueStore | null,
    private readonly key: string,
  ) {}

  read(): unknown {
    try {
      const text = this.store?.getItem(this.key) ?? null;
      return text === null ? null : JSON.parse(text);
    } catch {
      return null;
    }
  }

  /** False if the browser refused to store it. */
  write(value: unknown): boolean {
    try {
      this.store?.setItem(this.key, JSON.stringify(value));
      return this.store !== null;
    } catch {
      return false;
    }
  }
}
