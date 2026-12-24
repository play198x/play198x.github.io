// Moves the colours in an open picture: a Spectrum screen's FLASH, or an
// Amiga picture's colour cycling. @play198x/web's `Motion` works out what the
// picture looks like; this file only passes it the time that has gone by.
//
// Nothing here touches the DOM or wasm, so tests/motion-playback.test.mjs can
// drive it with a fake clock.

import type { Scheduler } from './animation.ts';

/** The parts of @play198x/web's `Motion` this file uses. */
export interface MotionSource {
  tick(elapsedMs: number): boolean;
  restart(): boolean;
  free(): void;
}

/** Moves one picture until disposed. Stopping puts it back as it was. */
export class MotionPlayback {
  private readonly source: MotionSource;
  private readonly draw: () => void;
  private readonly scheduler: Scheduler;
  private readonly onChange: (moving: boolean) => void;
  private handle: number | undefined;
  private last: number | undefined;
  private moving = false;
  private hidden = false;
  private disposed = false;

  constructor(source: MotionSource, draw: () => void, scheduler: Scheduler, onChange: (moving: boolean) => void) {
    this.source = source;
    this.draw = draw;
    this.scheduler = scheduler;
    this.onChange = onChange;
    this.onChange(false);
  }

  toggle(): void {
    this.setMoving(!this.moving);
  }

  setMoving(moving: boolean): void {
    if (this.disposed || moving === this.moving) {
      return;
    }
    this.moving = moving;
    if (!moving && this.source.restart()) {
      this.draw();
    }
    this.schedule();
    this.onChange(moving);
  }

  /** Time spent hidden doesn't count. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.schedule();
  }

  /** Stop for good and free the motion. Safe to call twice. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.schedule();
    this.source.free();
  }

  /** Run the clock when the picture should be moving, and stop it otherwise. */
  private schedule(): void {
    const wanted = this.moving && !this.hidden && !this.disposed;
    if (wanted && this.handle === undefined) {
      this.last = undefined;
      this.handle = this.scheduler.request((time) => this.frame(time));
    } else if (!wanted && this.handle !== undefined) {
      this.scheduler.cancel(this.handle);
      this.handle = undefined;
    }
  }

  private frame(time: number): void {
    const elapsed = this.last === undefined ? 0 : Math.max(0, time - this.last);
    this.last = time;
    this.handle = this.scheduler.request((next) => this.frame(next));
    if (this.source.tick(elapsed)) {
      this.draw();
    }
  }
}
