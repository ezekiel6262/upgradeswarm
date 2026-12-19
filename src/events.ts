import { appendFileSync } from 'node:fs';

export interface SwarmEvent {
  t: number;
  type: string;
  [key: string]: unknown;
}

type Listener = (e: SwarmEvent) => void;

/** In-memory event log that is also persisted as JSONL, so any run can be replayed in the dashboard. */
export class Bus {
  readonly history: SwarmEvent[] = [];
  private listeners = new Set<Listener>();

  constructor(private file?: string) {}

  setFile(file: string) {
    this.file = file;
    for (const e of this.history) appendFileSync(file, JSON.stringify(e) + '\n');
  }

  emit(type: string, data: Record<string, unknown> = {}): SwarmEvent {
    const e: SwarmEvent = { t: Date.now(), type, ...data };
    this.push(e);
    return e;
  }

  /** Re-emit a recorded event (used by replay). */
  push(e: SwarmEvent) {
    this.history.push(e);
    if (this.file) appendFileSync(this.file, JSON.stringify(e) + '\n');
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* a broken listener must not break the run */
      }
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
