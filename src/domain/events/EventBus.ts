import type { GameEventMap, GameEventType } from './GameEvents';

export type GameEventHandler<K extends GameEventType> = (payload: GameEventMap[K]) => void;

export interface IEventPublisher {
  publish<K extends GameEventType>(type: K, payload: GameEventMap[K]): void;
}

export interface IEventSubscriber {
  on<K extends GameEventType>(type: K, handler: GameEventHandler<K>): () => void;
}

interface QueuedEvent {
  type: GameEventType;
  payload: GameEventMap[GameEventType];
}

/**
 * Typed, queued event bus.
 *
 * Simulation systems `publish` during a step; listeners only run when the coordinator
 * calls `flush()` at a fixed point in the update sequence. Simulation correctness never
 * depends on listener order — events are notifications, not control flow.
 */
export class EventBus implements IEventPublisher, IEventSubscriber {
  private readonly handlers = new Map<GameEventType, Set<(payload: never) => void>>();
  private queue: QueuedEvent[] = [];
  private spare: QueuedEvent[] = [];

  on<K extends GameEventType>(type: K, handler: GameEventHandler<K>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as (payload: never) => void);
    return () => {
      set.delete(handler as (payload: never) => void);
    };
  }

  publish<K extends GameEventType>(type: K, payload: GameEventMap[K]): void {
    this.queue.push({ type, payload });
  }

  /** Delivers queued events in publication order. Events published by listeners are delivered next flush. */
  flush(): void {
    if (this.queue.length === 0) return;
    const delivering = this.queue;
    this.queue = this.spare;
    for (const event of delivering) {
      const set = this.handlers.get(event.type);
      if (!set) continue;
      for (const handler of set) (handler as (p: typeof event.payload) => void)(event.payload);
    }
    delivering.length = 0;
    this.spare = delivering;
  }

  get pendingCount(): number {
    return this.queue.length;
  }

  clear(): void {
    this.queue.length = 0;
  }
}
