import type { Map as MapLibreMap } from 'maplibre-gl';
import { contrastTextColor } from '../gtfs/route-colors';
import { drawMissingImages, type DrawnImage } from './missing-images';
import {
  PATHWAY_CATEGORY_STYLES,
  PATHWAY_ICON_INK,
  PATHWAY_MODE_STYLES,
} from './pathway-style';

/**
 * Pathway mode glyphs, drawn on a canvas at load time rather than shipped as
 * assets so the map needs no image pipeline and no network fetch.
 *
 * MapLibre drops every registered image on setStyle (basemap switch), so
 * ensureMapIcons must be re-run whenever pathway layers are rebuilt. It is
 * idempotent.
 */

/** The box the glyphs are drawn in. */
const SIZE = 30;
/** Pixels per unit of the box: layers show the icons larger than their size. */
const SCALE = 2;
const PIXEL_RATIO = 2.4 * SCALE;

/** Then the icon and the number of connections: `pathway-walk|12`. */
export const PATHWAY_COUNT_IMAGE_PREFIX = 'pathway-count|';
/** Then the `#rrggbb` of the badge and the number of stops: `#0f172a|12`. */
export const STACK_IMAGE_PREFIX = 'stack-count|';

const COUNT_FONT = '700 21px system-ui, sans-serif';

const STACK_FONT = '700 11px system-ui, sans-serif';
const STACK_HEIGHT = 16;
/** Transparent, so the badge is easier to hit than it is large. */
const STACK_MARGIN = 3;
const STACK_PIXEL_RATIO = 3;

type Draw = (ctx: CanvasRenderingContext2D, s: number) => void;

interface Glyph {
  draw: Draw;
  /** Color of the disc behind the glyph; null draws the glyph alone. */
  disc: string | null;
}

const PATHWAY_DRAWS: Record<string, Draw> = {
  'pathway-walk': (ctx, s) => {
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.32, s * 0.07, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.41);
    ctx.lineTo(s * 0.5, s * 0.58);
    ctx.moveTo(s * 0.5, s * 0.58);
    ctx.lineTo(s * 0.39, s * 0.74);
    ctx.moveTo(s * 0.5, s * 0.58);
    ctx.lineTo(s * 0.62, s * 0.73);
    ctx.moveTo(s * 0.5, s * 0.46);
    ctx.lineTo(s * 0.64, s * 0.4);
    ctx.stroke();
  },
  'pathway-sidewalk': (ctx, s) => {
    ctx.beginPath();
    ctx.moveTo(s * 0.24, s * 0.68);
    ctx.lineTo(s * 0.76, s * 0.68);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.28, s * 0.42);
    ctx.lineTo(s * 0.68, s * 0.42);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.76, s * 0.42);
    ctx.lineTo(s * 0.6, s * 0.32);
    ctx.lineTo(s * 0.6, s * 0.52);
    ctx.closePath();
    ctx.fill();
  },
  'pathway-stairs': (ctx, s) => {
    const x0 = s * 0.26;
    const y0 = s * 0.72;
    const step = s * 0.16;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    for (let i = 0; i < 3; i++) {
      ctx.lineTo(x0 + step * i, y0 - step * (i + 1));
      ctx.lineTo(x0 + step * (i + 1), y0 - step * (i + 1));
    }
    ctx.stroke();
  },
  'pathway-escalator': (ctx, s) => {
    ctx.beginPath();
    ctx.moveTo(s * 0.24, s * 0.72);
    ctx.lineTo(s * 0.7, s * 0.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.76, s * 0.26);
    ctx.lineTo(s * 0.56, s * 0.3);
    ctx.lineTo(s * 0.7, s * 0.46);
    ctx.closePath();
    ctx.fill();
  },
  'pathway-elevator': (ctx, s) => {
    ctx.strokeRect(s * 0.32, s * 0.26, s * 0.36, s * 0.48);
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.33);
    ctx.lineTo(s * 0.41, s * 0.44);
    ctx.lineTo(s * 0.59, s * 0.44);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(s * 0.5, s * 0.67);
    ctx.lineTo(s * 0.41, s * 0.56);
    ctx.lineTo(s * 0.59, s * 0.56);
    ctx.closePath();
    ctx.fill();
  },
  'pathway-gate': (ctx, s) => {
    ctx.beginPath();
    ctx.moveTo(s * 0.3, s * 0.24);
    ctx.lineTo(s * 0.3, s * 0.76);
    ctx.moveTo(s * 0.7, s * 0.24);
    ctx.lineTo(s * 0.7, s * 0.76);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.44, s * 0.5);
    ctx.lineTo(s * 0.58, s * 0.5);
    ctx.stroke();
  },
  'pathway-exit': (ctx, s) => {
    ctx.beginPath();
    ctx.moveTo(s * 0.28, s * 0.24);
    ctx.lineTo(s * 0.28, s * 0.76);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.42, s * 0.5);
    ctx.lineTo(s * 0.64, s * 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.74, s * 0.5);
    ctx.lineTo(s * 0.58, s * 0.4);
    ctx.lineTo(s * 0.58, s * 0.6);
    ctx.closePath();
    ctx.fill();
  },
};

/** Chevron pointing +x, which MapLibre aligns with the line's travel direction. */
const drawChevron: Draw = (ctx, s) => {
  ctx.beginPath();
  ctx.moveTo(s * 0.36, s * 0.24);
  ctx.lineTo(s * 0.66, s * 0.5);
  ctx.lineTo(s * 0.36, s * 0.76);
  ctx.stroke();
};

const GLYPHS: Record<string, Glyph> = {
  ...Object.fromEntries(
    Object.values(PATHWAY_MODE_STYLES).map(({ icon, category }) => [
      icon,
      {
        draw: PATHWAY_DRAWS[icon],
        disc: PATHWAY_CATEGORY_STYLES[category].color,
      },
    ])
  ),
  'route-arrow': {
    disc: null,
    draw: (ctx, s) => {
      // Dark outline underneath so the chevron survives a light route color.
      ctx.strokeStyle = 'rgba(15,23,42,0.55)';
      ctx.lineWidth = 5;
      drawChevron(ctx, s);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      drawChevron(ctx, s);
    },
  },
};

function canvasContext(): CanvasRenderingContext2D | null {
  return document
    .createElement('canvas')
    .getContext('2d', { willReadFrequently: true });
}

/** The glyph, on a disc that reaches to the right to hold `count` if given. */
function render({ draw, disc }: Glyph, count = ''): DrawnImage | null {
  const ctx = canvasContext();
  if (!ctx) {
    return null;
  }
  ctx.font = COUNT_FONT;
  const text = count && Math.ceil(ctx.measureText(count).width);
  const width = SIZE + (text ? text + 5 : 0);
  const { canvas } = ctx;
  canvas.width = width * SCALE;
  canvas.height = SIZE * SCALE;
  ctx.scale(SCALE, SCALE);

  if (disc) {
    ctx.fillStyle = disc;
    ctx.strokeStyle = PATHWAY_ICON_INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(1, 1, width - 2, SIZE - 2, SIZE / 2 - 1);
    ctx.fill();
    ctx.stroke();
  }

  ctx.strokeStyle = disc ? PATHWAY_ICON_INK : '#ffffff';
  ctx.fillStyle = ctx.strokeStyle;
  if (count) {
    ctx.font = COUNT_FONT;
    ctx.textBaseline = 'middle';
    ctx.fillText(count, SIZE - 4, SIZE / 2 + 1);
  }
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  draw(ctx, SIZE);

  return {
    data: ctx.getImageData(0, 0, canvas.width, canvas.height),
    pixelRatio: PIXEL_RATIO,
  };
}

function renderStack(color: string, count: string): DrawnImage | null {
  const ctx = canvasContext();
  if (!ctx) {
    return null;
  }
  ctx.font = STACK_FONT;
  const pill = Math.max(
    STACK_HEIGHT,
    Math.ceil(ctx.measureText(count).width) + 9
  );
  const { canvas } = ctx;
  canvas.width = (pill + 2 * STACK_MARGIN) * STACK_PIXEL_RATIO;
  canvas.height = (STACK_HEIGHT + 2 * STACK_MARGIN) * STACK_PIXEL_RATIO;
  ctx.scale(STACK_PIXEL_RATIO, STACK_PIXEL_RATIO);
  ctx.translate(STACK_MARGIN, STACK_MARGIN);
  ctx.beginPath();
  ctx.roundRect(0.6, 0.6, pill - 1.2, STACK_HEIGHT - 1.2, STACK_HEIGHT / 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.font = STACK_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = contrastTextColor(color);
  ctx.fillText(count, pill / 2, STACK_HEIGHT / 2 + 0.5);
  return {
    data: ctx.getImageData(0, 0, canvas.width, canvas.height),
    pixelRatio: STACK_PIXEL_RATIO,
  };
}

export function ensureMapIcons(map: MapLibreMap): void {
  drawMissingImages(map, PATHWAY_COUNT_IMAGE_PREFIX, (id) => {
    const [, icon, count] = id.split('|');
    return render(GLYPHS[icon], count);
  });
  drawMissingImages(map, STACK_IMAGE_PREFIX, (id) => {
    const [, color, count] = id.split('|');
    return renderStack(color, count);
  });
  for (const [name, glyph] of Object.entries(GLYPHS)) {
    if (map.hasImage(name)) {
      continue;
    }
    const image = render(glyph);
    if (!image) {
      console.warn(`[map/icons] Could not render ${name}`);
      continue;
    }
    map.addImage(name, image.data, { pixelRatio: image.pixelRatio });
  }
}
