/**
 * Draws the layers on a canvas, in pixels of the pane: lines, areas, names and
 * the marks of `marks/shapes.ts`, the same ones as on the map.
 */

import { paintShapes } from '../../marks/canvas';
import type { Shape } from '../../marks/shapes';
import { CASING_PX, GRID } from '../../marks/tokens';
import type { Point } from './diagram-layout';
import type { Palette } from './diagram-svg';

export interface Inks extends Palette {
  /** Which colours the marks have. */
  theme: 'light' | 'dark';
  font: string;
}

export interface LineStyle {
  color: string;
  width: number;
  alpha?: number;
  dash?: number[];
  cap?: CanvasLineCap;
}

export interface AreaStyle {
  color: string;
  alpha?: number;
  rule?: CanvasFillRule;
}

export interface NameStyle {
  size: number;
  weight: number;
  /** From one baseline to the next. */
  step: number;
  color: string;
  alpha?: number;
  halo?: { color: string; width: number; alpha?: number };
  isCentred?: boolean;
}

/** A mark of `marks/shapes.ts`. */
export interface Mark {
  /** Tells it from others in the same inks. */
  key: string;
  shapes: (inks: Inks) => readonly Shape[];
  /** In pixels; the middle of the mark is where it is drawn. */
  height: number;
  /** What its shapes are drawn on, where that is not the square grid. */
  gridWidth?: number;
  gridHeight?: number;
}

export interface Pen {
  readonly inks: Inks;
  /** A line that ends where it starts is closed. */
  line(lines: ReadonlyArray<readonly Point[]>, style: LineStyle): void;
  area(rings: ReadonlyArray<readonly Point[]>, style: AreaStyle): void;
  /** A line in its casing, which fades as one. */
  cased(
    line: readonly Point[],
    style: { color: string; casing: string; width: number; alpha: number }
  ): void;
  /** @param turn in radians */
  mark(mark: Mark, at: Point, alpha?: number, turn?: number): void;
  /** Lines of text from the baseline of the first. */
  name(lines: readonly string[], at: Point, style: NameStyle): void;
  /** Draws only within the rings. */
  within(rings: ReadonlyArray<readonly Point[]>, draw: () => void): void;
  /** What is drawn fades as one. */
  faded(alpha: number, draw: (pen: Pen) => void): void;
}

/** Pixels of an image of a mark for one of the screen, which keeps it sharp
 * wherever it is between two pixels. */
const OVERSAMPLED = 2;

/** The line beside another, `by` pixels to the right of its way. */
const beside = (line: readonly Point[], by: number): Point[] =>
  line.map(({ x, y }, i) => {
    const [a, b] = [line[Math.max(0, i - 1)], line[i + 1] ?? line[i]];
    const long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return {
      x: x - ((b.y - a.y) / long) * by,
      y: y + ((b.x - a.x) / long) * by,
    };
  });

export class CanvasPen implements Pen {
  private readonly images = new Map<string, HTMLCanvasElement>();
  private layer: CanvasPen | null = null;

  private constructor(
    private readonly c: CanvasRenderingContext2D,
    readonly inks: Inks
  ) {}

  /** Null where there is no canvas to draw on. */
  static on(canvas: HTMLCanvasElement, inks: Inks): CanvasPen | null {
    const context = canvas.getContext('2d');
    return context && new CanvasPen(context, inks);
  }

  /** Starts a new drawing of so many CSS pixels. */
  start(width: number, height: number, ratio: number): void {
    const { c } = this;
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (c.canvas.width !== w || c.canvas.height !== h) {
      [c.canvas.width, c.canvas.height] = [w, h];
      this.images.clear();
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, w, h);
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.lineJoin = 'round';
  }

  private trace(lines: ReadonlyArray<readonly Point[]>): void {
    const { c } = this;
    c.beginPath();
    for (const line of lines) {
      line.forEach(({ x, y }, i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      const [first, last] = [line[0], line[line.length - 1]];
      if (line.length > 2 && first.x === last.x && first.y === last.y) {
        c.closePath();
      }
    }
  }

  line(
    lines: ReadonlyArray<readonly Point[]>,
    { color, width, alpha = 1, dash, cap = 'butt' }: LineStyle
  ): void {
    const { c } = this;
    this.trace(lines);
    c.globalAlpha = alpha;
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = cap;
    if (dash) {
      c.setLineDash(dash);
    }
    c.stroke();
    if (dash) {
      c.setLineDash([]);
    }
  }

  area(
    rings: ReadonlyArray<readonly Point[]>,
    { color, alpha = 1, rule = 'nonzero' }: AreaStyle
  ): void {
    this.trace(rings);
    this.c.globalAlpha = alpha;
    this.c.fillStyle = color;
    this.c.fill(rule);
  }

  cased(
    line: readonly Point[],
    {
      color,
      casing,
      width,
      alpha,
    }: { color: string; casing: string; width: number; alpha: number }
  ): void {
    if (alpha === 1) {
      this.line([line], { color: casing, width: width + CASING_PX });
    } else {
      // Beside the core and not under it, where it would show through.
      const rim = CASING_PX / 2;
      const away = (width + rim) / 2;
      this.line([beside(line, away), beside(line, -away)], {
        color: casing,
        width: rim,
        alpha,
      });
    }
    this.line([line], { color, width, alpha });
  }

  private imageOf({
    key,
    shapes,
    height,
    gridWidth = GRID,
    gridHeight = GRID,
  }: Mark) {
    let image = this.images.get(key);
    if (!image) {
      const { c } = this;
      const scale = (height / gridHeight) * c.getTransform().a * OVERSAMPLED;
      image = document.createElement('canvas');
      image.width = Math.ceil(gridWidth * scale);
      image.height = Math.ceil(gridHeight * scale);
      const context = image.getContext('2d')!;
      context.scale(image.width / gridWidth, image.height / gridHeight);
      paintShapes(context, shapes(this.inks));
      this.images.set(key, image);
    }
    return image;
  }

  mark(mark: Mark, { x, y }: Point, alpha = 1, turn = 0): void {
    const { c } = this;
    const { height: h, gridWidth = GRID, gridHeight = GRID } = mark;
    const w = (gridWidth * h) / gridHeight;
    const image = this.imageOf(mark);
    c.globalAlpha = alpha;
    if (turn) {
      c.save();
      c.translate(x, y);
      c.rotate(turn);
      c.drawImage(image, -w / 2, -h / 2, w, h);
      c.restore();
    } else {
      c.drawImage(image, x - w / 2, y - h / 2, w, h);
    }
  }

  name(
    lines: readonly string[],
    { x, y }: Point,
    { size, weight, step, color, alpha = 1, halo, isCentred }: NameStyle
  ): void {
    const { c } = this;
    c.font = `${weight} ${size}px ${this.inks.font}`;
    c.textAlign = isCentred ? 'center' : 'left';
    if (halo) {
      c.globalAlpha = halo.alpha ?? 1;
      c.strokeStyle = halo.color;
      c.lineWidth = halo.width;
      lines.forEach((line, i) => c.strokeText(line, x, y + i * step));
    }
    c.globalAlpha = alpha;
    c.fillStyle = color;
    lines.forEach((line, i) => c.fillText(line, x, y + i * step));
  }

  within(rings: ReadonlyArray<readonly Point[]>, draw: () => void): void {
    this.c.save();
    this.trace(rings);
    this.c.clip();
    draw();
    this.c.restore();
  }

  faded(alpha: number, draw: (pen: Pen) => void): void {
    if (alpha === 1) {
      draw(this);
      return;
    }
    const { c } = this;
    const { canvas } = c;
    const ratio = c.getTransform().a;
    const [w, h] = [canvas.width / ratio, canvas.height / ratio];
    this.layer ??= CanvasPen.on(document.createElement('canvas'), this.inks)!;
    this.layer.start(w, h, ratio);
    draw(this.layer);
    c.globalAlpha = alpha;
    c.drawImage(this.layer.c.canvas, 0, 0, w, h);
  }
}
