// Plays an opened Amiga ANIM: decides when to tick it, when to draw, when to
// loop, and what to tell the visitor. It never decodes anything — @play198x/
// web's `Animation` does that, and owns frame timing too: this file only
// passes it the milliseconds that have gone by.
//
// Nothing here touches the DOM or wasm directly. The animation, the drawing
// and the clock all arrive through the small interfaces below, so the
// scheduling is tested with a fake clock in tests/animation-playback.test.mjs
// rather than by watching a real page play.

/** The parts of @play198x/web's `Animation` this file uses. */
export interface AnimationSource {
  tick(elapsedMs: number): boolean;
  restart(): void;
  setPlaying(playing: boolean): void;
  setForcedJiffies(jiffies?: number): void;
  readonly playing: boolean;
  readonly atEnd: boolean;
  readonly frameIndex: number;
  readonly frameCount: number;
  readonly frameJiffies: number;
  free(): void;
}

/** A frame scheduler: `requestAnimationFrame` and its cancel, in a page. */
export interface Scheduler {
  request(callback: (time: number) => void): number;
  cancel(handle: number): void;
}

/** What the transport shows. */
export interface PlaybackState {
  /** 1-based, for display. */
  frame: number;
  frames: number;
  /** `playing` while frames advance, `paused` when stopped mid-way,
   * `finished` on the last frame with looping off. */
  mode: 'playing' | 'paused' | 'finished';
}

const MS_PER_JIFFY = 1000 / 60;

/**
 * Plays one animation until disposed. Draws once at construction, so the
 * first frame shows before anything plays.
 *
 * Elapsed time comes from the scheduler's own timestamps, so a slow or
 * skipped callback never loses time: `tick` shows every frame that fell due.
 * The first callback after starting only records a timestamp, so time spent
 * paused or hidden is never counted as playback.
 */
export class AnimationPlayback {
  private readonly source: AnimationSource;
  private readonly draw: () => void;
  private readonly scheduler: Scheduler;
  private readonly onState: (state: PlaybackState) => void;
  private handle: number | undefined;
  private last: number | undefined;
  /** Milliseconds the frame on screen has been held; counts down a loop. */
  private held = 0;
  private loop = true;
  /** Whether a loop is waiting out the last frame's time. */
  private wantsLoop = false;
  private hidden = false;
  private disposed = false;

  constructor(
    source: AnimationSource,
    draw: () => void,
    scheduler: Scheduler,
    onState: (state: PlaybackState) => void,
  ) {
    this.source = source;
    this.draw = draw;
    this.scheduler = scheduler;
    this.onState = onState;
    this.draw();
    this.report();
  }

  get state(): PlaybackState {
    const source = this.source;
    let mode: PlaybackState['mode'] = 'paused';
    if (source.playing || (this.loop && source.atEnd && this.wantsLoop)) {
      mode = 'playing';
    } else if (source.atEnd) {
      mode = 'finished';
    }
    return { frame: source.frameIndex + 1, frames: source.frameCount, mode };
  }

  /** Start playing. Does nothing for a single frame, which has nothing to
   * animate. */
  play(): void {
    if (this.disposed || this.source.frameCount <= 1) {
      return;
    }
    if (this.source.atEnd && !this.loop) {
      this.source.restart();
      this.draw();
    }
    this.source.setPlaying(true);
    this.wantsLoop = this.loop;
    this.held = 0;
    this.schedule();
    this.report();
  }

  pause(): void {
    if (this.disposed) {
      return;
    }
    this.source.setPlaying(false);
    this.wantsLoop = false;
    this.stop();
    this.report();
  }

  toggle(): void {
    if (this.state.mode === 'playing') {
      this.pause();
    } else {
      this.play();
    }
  }

  /** Back to the first frame, playing or paused as before. */
  restart(): void {
    if (this.disposed) {
      return;
    }
    const wasPlaying = this.state.mode === 'playing';
    this.source.restart();
    this.held = 0;
    this.draw();
    if (wasPlaying) {
      this.play();
    } else {
      this.report();
    }
  }

  setLoop(loop: boolean): void {
    this.loop = loop;
    if (!loop) {
      this.wantsLoop = false;
    } else if (this.source.playing || this.wantsLoop) {
      this.wantsLoop = true;
    }
    this.report();
  }

  /** Hold every frame for `jiffies` sixtieths of a second; 0 for the file's
   * own timing. */
  setSpeed(jiffies: number): void {
    this.source.setForcedJiffies(jiffies > 0 ? jiffies : undefined);
  }

  /** Stop the clock while the page is hidden, and restart it, without
   * counting the hidden time, when it shows again. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (hidden) {
      this.stop();
    } else if (this.state.mode === 'playing') {
      this.schedule();
    }
  }

  /** Stop for good and free the animation. Safe to call twice; a callback
   * already queued does nothing when it arrives. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stop();
    this.source.free();
  }

  private schedule(): void {
    if (this.disposed || this.hidden || this.handle !== undefined) {
      return;
    }
    this.last = undefined;
    this.handle = this.scheduler.request((time) => this.frame(time));
  }

  private stop(): void {
    if (this.handle !== undefined) {
      this.scheduler.cancel(this.handle);
      this.handle = undefined;
    }
    this.last = undefined;
  }

  private frame(time: number): void {
    this.handle = undefined;
    if (this.disposed || this.hidden) {
      return;
    }
    const elapsed = this.last === undefined ? 0 : Math.max(0, time - this.last);
    this.last = time;

    const before = this.source.frameIndex;
    if (this.source.tick(elapsed)) {
      this.held = 0;
      this.draw();
    } else {
      this.held += elapsed;
    }

    if (this.source.atEnd && !this.source.playing) {
      if (this.wantsLoop && this.held >= this.source.frameJiffies * MS_PER_JIFFY) {
        this.source.restart();
        this.source.setPlaying(true);
        this.held = 0;
        this.draw();
      } else if (!this.wantsLoop) {
        this.report();
        return;
      }
    }

    if (this.source.frameIndex !== before) {
      this.report();
    }
    this.handle = this.scheduler.request((next) => this.frame(next));
  }

  private report(): void {
    this.onState(this.state);
  }
}
