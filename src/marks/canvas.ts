/** The marks on a 2D canvas, for the images of a map. */

import type { Shape } from './shapes';

/** The parts of a 2D context the marks are drawn with. */
export type ShapeContext = Pick<
  CanvasRenderingContext2D,
  | 'fill'
  | 'stroke'
  | 'fillText'
  | 'setLineDash'
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'lineCap'
  | 'lineJoin'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
>;

/** The font of a `TextShape`. */
export const markFont = (size: number): string =>
  `700 ${size}px system-ui, sans-serif`;

/** Draws the shapes with the context's scale: a unit is a unit of the grid. */
export function paintShapes(c: ShapeContext, shapes: readonly Shape[]): void {
  for (const shape of shapes) {
    if ('text' in shape) {
      c.font = markFont(shape.size);
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.fillStyle = shape.fill;
      c.fillText(shape.text, shape.x, shape.y + 0.36 * shape.size);
      continue;
    }
    const { x = 0, y = 0, scale = 1 } = shape.at ?? {};
    let path = new Path2D(shape.d);
    if (shape.at) {
      const own = path;
      path = new Path2D();
      path.addPath(own, { a: scale, d: scale, e: x, f: y });
    }
    if (shape.fill) {
      c.fillStyle = shape.fill;
      c.fill(path);
    }
    if (shape.stroke) {
      c.strokeStyle = shape.stroke;
      c.lineWidth = (shape.width ?? 1) * scale;
      c.lineCap = shape.dash ? 'butt' : 'round';
      c.lineJoin = 'round';
      c.setLineDash(shape.dash ?? []);
      c.stroke(path);
    }
  }
}
