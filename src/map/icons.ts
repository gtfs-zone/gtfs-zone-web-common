import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { markFont, paintShapes } from '../marks/canvas';
import { MODE } from '../marks/glyphs';
import {
  arrowShapes,
  badgeShapes,
  frameShapes,
  pathwayShapes,
  stackBadge,
  type Shape,
} from '../marks/shapes';
import {
  ARROW_AWAY,
  CATEGORY_COLORS,
  GRID,
  GROUNDS,
  HIT_PX,
  INK,
  PAPER,
  PATHWAY_ICON_PX,
  type MapGround,
  type PathwayCategory,
} from '../marks/tokens';
import { mapGround } from './basemap-control';
import {
  clearDrawnImages,
  drawMissingImages,
  type DrawnImage,
} from './missing-images';
import { PATHWAY_MODE_STYLES, pathwayCasing } from './pathway-style';

/**
 * The icons of pathways and routes, drawn on a canvas at load time rather than
 * shipped as assets so the map needs no image pipeline and no network fetch.
 *
 * Their edge follows the basemap, and a basemap switch may keep or drop the
 * registered images, so ensureMapIcons must be re-run whenever pathway layers
 * are rebuilt. It is idempotent.
 */

/** Size in px of a pathway's icon at icon-size 1. */
const ICON_PX = 12.5;
const LARGEST_PX = Math.max(...PATHWAY_ICON_PX.map(([, px]) => px));

/**
 * Then the icon, or a category for a badge without a glyph, and the number of
 * connections: `pathway-walk|12`, `vertical|12`.
 */
export const PATHWAY_COUNT_IMAGE_PREFIX = 'pathway-count|';
/**
 * Under an icon in its place: then a colour, the number in the icon and how far
 * it reaches past it on the grid, `#1b1f27|1|4`.
 */
export const PATHWAY_FRAME_IMAGE_PREFIX = 'pathway-frame|';
/** Then the `#rrggbb` of the badge and the number of stops: `#1b1f27|12`. */
export const STACK_IMAGE_PREFIX = 'stack-count|';
/** Then a category and the ground of the map: `vertical|light`. */
export const PATHWAY_ARROW_IMAGE_PREFIX = 'pathway-arrow|';
const ROUTE_ARROW = 'route-arrow';

/** Some badges are shown larger than their size. */
const STACK_DENSITY = 1.5;

/** The `icon-size` of a pathway's icon by zoom. */
export const pathwayIconSize = (): ExpressionSpecification =>
  [
    'interpolate',
    ['linear'],
    ['zoom'],
    ...PATHWAY_ICON_PX.flatMap(([zoom, px]) => [zoom, px / ICON_PX]),
  ] as unknown as ExpressionSpecification;

/** The `icon-offset` that puts a pathway's arrow next to its icon. */
export const pathwayArrowOffset = (): ExpressionSpecification => {
  return [
    'case',
    ['>', ['get', 'count'], 1],
    ['literal', [pathwayIconUnits(ARROW_AWAY.icon + ARROW_AWAY.number), 0]],
    ['literal', [pathwayIconUnits(ARROW_AWAY.icon), 0]],
  ] as unknown as ExpressionSpecification;
};

/** An offset on the grid of a pathway's icon, in units of its `icon-size`. */
export const pathwayIconUnits = (units: number): number =>
  (units * ICON_PX) / GRID;

/** Chevron pointing +x, which MapLibre aligns with the line's travel direction. */
const CHEVRON = 'M8.6 5.8 15.8 12 8.6 18.2';
const ARROW: Shape[] = [
  { d: CHEVRON, stroke: INK, width: 4.8 },
  { d: CHEVRON, stroke: PAPER, width: 2.4 },
];

const screenRatio = (): number =>
  Math.max(1, Math.round(window.devicePixelRatio || 1));

function canvasContext(): CanvasRenderingContext2D | null {
  return document
    .createElement('canvas')
    .getContext('2d', { willReadFrequently: true });
}

/**
 * Shapes `width` units wide as an image `px` high at icon-size 1, with as many
 * pixels as it takes `largest` px high: MapLibre skips pixels where it shows an
 * image at less than half its size.
 */
function render(
  shapes: readonly Shape[],
  width: number,
  px: number,
  largest: number,
  height = GRID
): DrawnImage | null {
  const ctx = canvasContext();
  if (!ctx) {
    return null;
  }
  const { canvas } = ctx;
  canvas.height = Math.round(largest * screenRatio());
  const scale = canvas.height / height;
  canvas.width = Math.round(width * scale);
  ctx.scale(canvas.width / width, scale);
  paintShapes(ctx, shapes);
  return {
    data: ctx.getImageData(0, 0, canvas.width, canvas.height),
    pixelRatio: canvas.height / px,
  };
}

/** `name` is an icon of `PATHWAY_MODE_STYLES` or a category. */
function renderPathway(
  name: string,
  ground: MapGround,
  count?: number
): DrawnImage | null {
  const mode = Object.keys(MODE).find(
    (each) => PATHWAY_MODE_STYLES[Number(each)].icon === name
  );
  const { shapes, width } =
    name in CATEGORY_COLORS
      ? badgeShapes(name as PathwayCategory, null, GROUNDS[ground], count)
      : pathwayShapes(mode, GROUNDS[ground], count);
  return render(shapes, width, ICON_PX, LARGEST_PX);
}

function renderStack(
  color: string,
  count: string,
  edge: string
): DrawnImage | null {
  const ctx = canvasContext();
  if (!ctx) {
    return null;
  }
  const { width, height, shapes } = stackBadge(
    count,
    { fill: color, edge },
    (text, size) => {
      ctx.font = markFont(size);
      return ctx.measureText(text).width;
    }
  );
  // Transparent, so the badge is easier to hit than it is large.
  const margin = (HIT_PX - height) / 2;
  const { canvas } = ctx;
  const ratio = STACK_DENSITY * screenRatio();
  canvas.width = (width + 2 * margin) * ratio;
  canvas.height = (height + 2 * margin) * ratio;
  ctx.scale(ratio, ratio);
  ctx.translate(margin, margin);
  paintShapes(ctx, shapes);
  return {
    data: ctx.getImageData(0, 0, canvas.width, canvas.height),
    pixelRatio: ratio,
  };
}

/** The ground the images of each map were drawn for. */
const drawnFor = new WeakMap<MapLibreMap, MapGround>();

export function ensureMapIcons(map: MapLibreMap): void {
  const ground = mapGround(map);
  const before = drawnFor.get(map);
  if (before && before !== ground) {
    clearDrawnImages(map, [
      PATHWAY_COUNT_IMAGE_PREFIX,
      STACK_IMAGE_PREFIX,
      ...Object.values(PATHWAY_MODE_STYLES).map(({ icon }) => icon),
    ]);
  }
  drawnFor.set(map, ground);
  drawMissingImages(map, PATHWAY_COUNT_IMAGE_PREFIX, (id) => {
    const [, icon, count] = id.split('|');
    return renderPathway(icon, ground, Number(count));
  });
  drawMissingImages(map, PATHWAY_FRAME_IMAGE_PREFIX, (id) => {
    const [, color, count, more] = id.split('|');
    const { shapes, width, height } = frameShapes(
      color,
      Number(count),
      Number(more)
    );
    const share = height / GRID;
    return render(shapes, width, ICON_PX * share, LARGEST_PX * share, height);
  });
  drawMissingImages(map, PATHWAY_ARROW_IMAGE_PREFIX, (id) => {
    const [, name, on] = id.split('|');
    const category = name as PathwayCategory;
    const casing = pathwayCasing(category, on as MapGround);
    return render(
      arrowShapes(CATEGORY_COLORS[category], casing),
      GRID,
      ICON_PX,
      LARGEST_PX
    );
  });
  drawMissingImages(map, STACK_IMAGE_PREFIX, (id) => {
    const [, color, count] = id.split('|');
    return renderStack(color, count, GROUNDS[ground].edge);
  });
  const icons: Array<[string, () => DrawnImage | null]> = [
    ...Object.values(PATHWAY_MODE_STYLES).map(
      ({ icon }): [string, () => DrawnImage | null] => [
        icon,
        () => renderPathway(icon, ground),
      ]
    ),
    [ROUTE_ARROW, () => render(ARROW, GRID, ICON_PX, ICON_PX)],
  ];
  for (const [name, draw] of icons) {
    if (map.hasImage(name)) {
      continue;
    }
    const image = draw();
    if (!image) {
      console.warn(`[map/icons] Could not render ${name}`);
      continue;
    }
    map.addImage(name, image.data, { pixelRatio: image.pixelRatio });
  }
}
