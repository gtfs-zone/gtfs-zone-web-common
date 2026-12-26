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

/** Draws the shapes with the context's scale: a unit is a unit of the grid. */
export function paintShapes(c: ShapeContext, shapes: readonly Shape[]): void {
  for (const shape of shapes) {
    if ('text' in shape) {
      c.font = `700 ${shape.size}px system-ui, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.fillStyle = shape.fill;
      c.fillText(shape.text, shape.x, shape.y + 0.36 * shape.size);
      continue;
    }
    const path = new Path2D(shape.d);
    if (shape.fill) {
      c.fillStyle = shape.fill;
      c.fill(path);
    }
    if (shape.stroke) {
      c.strokeStyle = shape.stroke;
      c.lineWidth = shape.width ?? 1;
      c.lineCap = shape.dash ? 'butt' : 'round';
      c.lineJoin = 'round';
      c.setLineDash(shape.dash ?? []);
      c.stroke(path);
    }
  }
}
