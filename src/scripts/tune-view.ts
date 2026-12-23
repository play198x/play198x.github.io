// The channels, the pattern and the slider: what a tune looks like while it
// plays. Knows nothing about wasm or audio; player.ts hands it moments.

import { SCOPE_POINTS, type TuneMoment } from './audio.ts';

const ROWS = 64;
const CHANNELS = 4;
/** Rows of the pattern on screen, with the one being heard in the middle. */
const SHOWN = 15;

const NOTES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];

/** A note as trackers write it. 0 is no note, and 1 is C-0. */
export function noteName(note: number): string {
  return note > 0 ? `${NOTES[(note - 1) % 12]}${Math.floor((note - 1) / 12)}` : '';
}

/** One pattern cell as trackers write it: note, sample, effect. */
export function cellText(note: number, sample: number, effect: number, value: number): string {
  const what = effect || value ? effect.toString(16) + value.toString(16).padStart(2, '0') : '...';
  return `${noteName(note) || '...'} ${sample ? String(sample).padStart(2, '0') : '..'} ${what.toUpperCase()}`;
}

export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Where to start drawing a trace so that a steady note holds still: the
 * first upward crossing of its middle, in the first half of the points. */
export function steadyStart(points: Float32Array): number {
  let low = Infinity;
  let high = -Infinity;
  for (const point of points) {
    low = Math.min(low, point);
    high = Math.max(high, point);
  }
  const middle = (low + high) / 2;
  for (let i = 1; i < points.length / 2; i += 1) {
    if (points[i - 1] < middle && points[i] >= middle) return i;
  }
  return 0;
}

export interface Tune {
  voices: readonly string[];
  /** As `modulePatterns` returns them. */
  patterns?: Uint8Array;
  sampleNames?: readonly string[];
  /** Given only when the tune can be moved through. */
  durationMs?: number;
}

export interface TuneActions {
  seek(ms: number): void;
  mute(voice: number, muted: boolean): void;
}

interface Strip {
  root: HTMLElement;
  note: HTMLElement;
  sample: HTMLElement;
  canvas: HTMLCanvasElement;
  mute: HTMLButtonElement;
  solo: HTMLButtonElement;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export class TuneView {
  muted: boolean[] = [];
  private readonly actions: TuneActions;
  private readonly strips: HTMLElement;
  private readonly pattern: HTMLElement;
  private readonly slider: HTMLInputElement;
  private readonly time: HTMLElement;
  private readonly sampleList: HTMLElement | null;
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)');
  private channels: Strip[] = [];
  private rows: HTMLElement[][] = [];
  private tune: Tune = { voices: [] };
  private dragging = false;
  private where = '';

  constructor(panel: HTMLElement, actions: TuneActions) {
    const find = <T extends HTMLElement>(id: string) => panel.querySelector<T>(`#${id}`) as T;
    this.actions = actions;
    this.strips = find('tune-strips');
    this.pattern = find('tune-pattern');
    this.slider = find<HTMLInputElement>('tune-slider');
    this.time = find('tune-time');
    this.sampleList = find('audio-sample-list');
    this.buildPattern();

    this.slider.addEventListener('input', () => {
      this.dragging = true;
      this.writeTime(this.slider.valueAsNumber);
    });
    this.slider.addEventListener('change', () => {
      this.dragging = false;
      this.actions.seek(this.slider.valueAsNumber);
    });
  }

  load(tune: Tune): void {
    this.tune = tune;
    this.muted = tune.voices.map(() => false);
    this.where = '';
    this.dragging = false;
    this.channels = tune.voices.map((name, voice) => this.buildStrip(name, voice));
    this.strips.replaceChildren(...this.channels.map((it) => it.root));
    this.strips.style.setProperty('--voices', String(tune.voices.length));
    this.strips.classList.toggle('is-tall', !tune.patterns?.length);
    this.pattern.hidden = !tune.patterns?.length;

    const seekable = (tune.durationMs ?? 0) > 0;
    this.slider.hidden = !seekable;
    this.slider.max = String(tune.durationMs ?? 0);
    this.slider.step = 'any';
    this.slider.value = '0';
    this.writeTime(0);
    this.rest();
  }

  /** Show a place in the tune with nothing sounding. */
  at(ms: number, pattern?: number, row?: number): void {
    this.slider.value = String(ms);
    this.writeTime(ms);
    this.writePattern(pattern, row);
  }

  show(moment: TuneMoment): void {
    if (!this.dragging) {
      this.slider.value = String(moment.elapsedMs);
      this.writeTime(moment.elapsedMs);
    }
    this.writePattern(moment.pattern, moment.row);
    this.channels.forEach((channel, voice) => {
      const sample = moment.samples[voice] ?? 0;
      write(channel.note, noteName(moment.notes[voice] ?? 0));
      write(channel.sample, sample ? (this.tune.sampleNames?.[sample - 1]?.trim() ?? '') : '');
      if (!this.still.matches) {
        const start = voice * SCOPE_POINTS;
        this.trace(channel.canvas, moment.scope.subarray(start, start + SCOPE_POINTS), this.muted[voice]);
      }
    });
    if (this.sampleList) {
      const sounding = new Set(moment.samples.filter((_, voice) => !this.muted[voice]));
      [...this.sampleList.children].forEach((item, index) => {
        item.classList.toggle('is-sounding', sounding.has(index + 1));
      });
    }
  }

  /** Clear the channels, as when a tune has stopped. */
  rest(): void {
    for (const channel of this.channels) {
      channel.note.textContent = '';
      channel.sample.textContent = '';
      this.trace(channel.canvas, new Float32Array(SCOPE_POINTS), false);
    }
    this.sampleList?.querySelectorAll('.is-sounding').forEach((it) => it.classList.remove('is-sounding'));
  }

  private buildStrip(name: string, voice: number): Strip {
    const root = make('li', 'strip');
    const head = make('div', 'strip-head');
    const note = make('span', 'strip-note');
    head.append(make('span', 'strip-name', name), note);
    const canvas = make('canvas', 'strip-trace');
    canvas.setAttribute('aria-hidden', 'true');
    const sample = make('p', 'strip-sample');
    const spoken = /^\d$/.test(name) || name.length === 1 ? `channel ${name}` : name.toLowerCase();
    const mute = make('button', 'strip-button', 'Mute');
    mute.type = 'button';
    mute.setAttribute('aria-label', `Mute ${spoken}`);
    const solo = make('button', 'strip-button', 'Solo');
    solo.type = 'button';
    solo.setAttribute('aria-label', `Solo ${spoken}`);
    mute.addEventListener('click', () => this.setMuted(this.muted.map((it, n) => (n === voice ? !it : it))));
    solo.addEventListener('click', () => {
      const alone = this.isAlone(voice);
      this.setMuted(this.muted.map((_, n) => !alone && n !== voice));
    });
    const buttons = make('div', 'strip-buttons');
    buttons.append(mute, solo);
    root.append(head, canvas, sample, buttons);
    const strip = { root, note, sample, canvas, mute, solo };
    mute.setAttribute('aria-pressed', 'false');
    solo.setAttribute('aria-pressed', 'false');
    return strip;
  }

  private isAlone(voice: number): boolean {
    return this.muted.length > 1 && this.muted.every((it, n) => it === (n !== voice));
  }

  private setMuted(next: boolean[]): void {
    next.forEach((muted, voice) => {
      if (muted !== this.muted[voice]) this.actions.mute(voice, muted);
    });
    this.muted = next;
    this.channels.forEach((channel, voice) => {
      channel.root.classList.toggle('is-muted', next[voice]);
      channel.mute.setAttribute('aria-pressed', String(next[voice]));
      channel.solo.setAttribute('aria-pressed', String(this.isAlone(voice)));
    });
  }

  private buildPattern(): void {
    for (let line = 0; line < SHOWN; line += 1) {
      const row = make('div', 'pattern-row');
      const cells = [make('span', 'pattern-number')];
      for (let channel = 0; channel < CHANNELS; channel += 1) cells.push(make('span', 'pattern-cell'));
      row.classList.toggle('is-heard', line === (SHOWN - 1) / 2);
      row.append(...cells);
      this.rows.push(cells);
      this.pattern.append(row);
    }
  }

  private writePattern(pattern?: number, row?: number): void {
    const cells = this.tune.patterns;
    if (!cells?.length || pattern === undefined || row === undefined) return;
    const where = `${pattern}:${row}`;
    if (where === this.where) return;
    this.where = where;
    this.rows.forEach((line, index) => {
      const number = row + index - (SHOWN - 1) / 2;
      const inside = number >= 0 && number < ROWS;
      line[0].textContent = inside ? String(number).padStart(2, '0') : '';
      line[0].parentElement?.classList.toggle('is-beat', inside && number % 4 === 0);
      for (let channel = 0; channel < CHANNELS; channel += 1) {
        const at = ((pattern * ROWS + number) * CHANNELS + channel) * 4;
        const [note, sample, effect, value] = inside ? cells.subarray(at, at + 4) : [0, 0, 0, 0];
        line[channel + 1].textContent = inside ? cellText(note, sample, effect, value) : '';
        line[channel + 1].classList.toggle('is-empty', !(note || sample || effect || value));
      }
    });
  }

  private writeTime(ms: number): void {
    const total = this.tune.durationMs ?? 0;
    const text = total > 0 ? `${clock(ms)} / ${clock(total)}` : clock(ms);
    write(this.time, text);
    this.slider.setAttribute('aria-valuetext', `${clock(ms)} of ${clock(total)}`);
  }

  private trace(canvas: HTMLCanvasElement, points: Float32Array, muted: boolean): void {
    const context = canvas.getContext('2d');
    if (!context) return;
    const width = Math.round(canvas.clientWidth * devicePixelRatio);
    const height = Math.round(canvas.clientHeight * devicePixelRatio);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    context.strokeStyle = getComputedStyle(canvas).color;
    context.globalAlpha = muted ? 0.35 : 1;
    context.lineWidth = 1.5 * devicePixelRatio;
    context.lineJoin = 'round';
    context.beginPath();
    const start = steadyStart(points);
    const length = points.length / 2;
    for (let i = 0; i < length; i += 1) {
      // Chip voices swing further than a module's channels do.
      const level = Math.max(-1, Math.min(1, points[start + i] * (this.tune.patterns ? 1 : 0.6)));
      const y = height / 2 - level * (height / 2 - context.lineWidth);
      const x = (i / (length - 1)) * width;
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }
}

function write(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
