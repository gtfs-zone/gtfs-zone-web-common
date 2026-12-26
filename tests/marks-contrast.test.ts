/**
 * Holds the invariant that every mark holds on every ground: node, icon, sign,
 * line and name reach the WCAG 2.2 contrast they need on every area of both
 * vector basemaps, no two categories or states differ by colour alone, and the
 * layers have no colour of their own and no hit area that is too small.
 * Documented in README.md#marks.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  MARK_CONTRAST,
  TEXT_CONTRAST,
  blend,
  casingFor,
  contrastRatio,
  isHexColor,
  luminance,
  onGround,
  textOn,
} from '../src/marks/contrast';
import { MODE, SIGN, type DiffState, type NodeRole } from '../src/marks/glyphs';
import {
  badgeShapes,
  nodeShapes,
  pathwayShapes,
  signShapes,
  type Shape,
} from '../src/marks/shapes';
import { pathwayIcon, signIcon, stopIcon } from '../src/marks/svg';
import {
  CATEGORY_COLORS,
  FADED_NAME,
  GROUNDS,
  HIT_PX,
  type MapGround,
} from '../src/marks/tokens';
import { VEHICLE_SIZE } from '../src/map/vehicle-size';
import { ROUTE_HIT_WIDTH } from '../src/map/layer-specs';
import { stopMarkerLayers } from '../src/map/stop-marker-style';

const root = join(import.meta.dirname, '..');
const fixture = JSON.parse(
  readFileSync(join(root, 'fixtures/basemap-grounds.json'), 'utf-8')
) as {
  grounds: Record<'light' | 'dark', Record<string, string>>;
  accents: Record<string, string>;
};
/** Imagery is any colour, so only its reference is checked. */
const AREAS: Record<MapGround, Record<string, string>> = {
  ...fixture.grounds,
  satellite: { reference: GROUNDS.satellite.ref },
};
const ALL = Object.keys(GROUNDS) as MapGround[];
const ROLES: NodeRole[] = [
  'stop',
  'station',
  'entrance',
  'node',
  'boarding',
  'unlocated',
];
const STATES = Object.keys(SIGN) as DiffState[];
/** The daisyUI colours of the states, as the editor paints them. */
const STATE_COLORS = ['#00d390', '#fcb700', '#ff627d', '#ffffff'];

const best = (colors: readonly string[], area: string): number =>
  Math.max(...colors.map((color) => contrastRatio(color, area)));

/** The edge, the outline and the inside, which come before any glyph. */
const SURFACES = 3;
const isSurface = (shape: Shape, i: number): boolean =>
  i < SURFACES && 'd' in shape && !shape.stroke;

function assertStandsOut(
  shapes: readonly Shape[],
  ground: MapGround,
  what: string
) {
  const outer = shapes
    .slice(0, SURFACES)
    .flatMap((shape) =>
      'd' in shape && (shape.dash || !shape.stroke)
        ? [(shape.stroke ?? shape.fill)!]
        : []
    );
  for (const [name, area] of Object.entries(AREAS[ground])) {
    const ratio = best(outer, area);
    assert.ok(
      ratio >= MARK_CONTRAST,
      `${what} on ${ground} ${name}: ${ratio.toFixed(2)}`
    );
  }
}

/* Color vision, Machado et al. 2009 at full severity, on linear RGB. */
const SIGHTS = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

/** OKLab of a colour as someone with that sight sees it. */
function seen(color: string, sight: number[][]): number[] {
  const linear = [1, 3, 5].map((i) => {
    const v = parseInt(color.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = sight.map((row) =>
    Math.min(
      1,
      Math.max(
        0,
        row.reduce((sum, k, i) => sum + k * linear[i], 0)
      )
    )
  );
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const apart = (a: string, b: string): number =>
  Math.min(
    ...Object.values(SIGHTS).map((sight) => {
      const [x, y] = [seen(a, sight), seen(b, sight)];
      return 100 * Math.hypot(...x.map((v, i) => v - y[i]));
    })
  );

describe('marks', () => {
  it('knows WCAG', () => {
    assert.equal(luminance('#ffffff'), 1);
    assert.equal(contrastRatio('#000000', '#ffffff'), 21);
    assert.ok(Math.abs(contrastRatio('#777777', '#ffffff') - 4.48) < 0.01);
  });

  it('has the hardest area of each basemap as its reference', () => {
    for (const ground of ['light', 'dark'] as const) {
      const { ref, end } = GROUNDS[ground];
      for (const [name, area] of Object.entries(AREAS[ground])) {
        assert.ok(
          contrastRatio(end, area) >= contrastRatio(end, ref) - 0.01,
          `${ground} ${name}`
        );
      }
    }
  });

  it('stands out in every role and state', () => {
    for (const ground of ALL) {
      const look = GROUNDS[ground];
      for (const role of ROLES) {
        for (const fill of [undefined, ...STATE_COLORS]) {
          assertStandsOut(
            nodeShapes(role, { ...look, fill }),
            ground,
            `${role} ${fill ?? ''}`
          );
        }
      }
      for (const ring of [['#ffd100'], ['#ffffff'], ['#000000', '#ffd100']]) {
        assertStandsOut(
          nodeShapes('station', { ...look, ring }),
          ground,
          `station ${ring.join()}`
        );
      }
      for (const mode of Object.keys(MODE)) {
        const { shapes } = pathwayShapes(mode, look, 12);
        assertStandsOut(shapes, ground, `pathway ${mode}`);
      }
      for (const state of STATES) {
        assertStandsOut(signShapes(state, look), ground, state);
      }
    }
  });

  it('has glyphs and numbers that hold on what is behind them', () => {
    const { edge } = GROUNDS.light;
    const all = [
      ...ROLES.flatMap((role) =>
        [undefined, ...STATE_COLORS].map((fill) =>
          nodeShapes(role, { ...GROUNDS.light, fill })
        )
      ),
      ...Object.keys(MODE).map(
        (mode) => pathwayShapes(mode, { edge }, 12).shapes
      ),
      ...STATES.map((state) => signShapes(state, { edge })),
    ];
    for (const shapes of all) {
      let under = '';
      for (const [i, shape] of shapes.entries()) {
        if (isSurface(shape, i)) {
          under = shape.fill!;
          continue;
        }
        const drawn =
          'text' in shape ? shape.fill : (shape.stroke ?? shape.fill!);
        const least = 'text' in shape ? TEXT_CONTRAST : MARK_CONTRAST;
        assert.ok(contrastRatio(drawn, under) >= least, `${drawn} ${under}`);
      }
    }
  });

  it('has a casing for every colour a feed can have', () => {
    for (const ground of ALL) {
      for (let r = 0; r <= 255; r += 15) {
        for (let g = 0; g <= 255; g += 15) {
          for (let b = 0; b <= 255; b += 15) {
            const core = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
            const casing = casingFor(core, ground);
            assert.ok(isHexColor(casing));
            for (const area of Object.values(AREAS[ground])) {
              assert.ok(
                best([core, casing], area) >= MARK_CONTRAST,
                `${core} in ${casing} on ${area}`
              );
              assert.ok(
                best([casing, area], core) >= MARK_CONTRAST,
                `${core} against ${casing} and ${area}`
              );
            }
          }
        }
      }
    }
  });

  it('moves every accent until it holds', () => {
    for (const ground of ALL) {
      for (const [theme, accent] of Object.entries(fixture.accents)) {
        const moved = onGround(accent, ground);
        for (const area of Object.values(AREAS[ground])) {
          assert.ok(
            contrastRatio(moved, area) >= MARK_CONTRAST,
            `${theme} ${moved} on ${area}`
          );
        }
      }
    }
    assert.equal(onGround(fixture.accents.light, 'light'), '#422ad5');
  });

  it('has names and pills that can be read', () => {
    for (const { text, halo } of Object.values(GROUNDS)) {
      const faded = blend(text, halo, FADED_NAME);
      assert.ok(contrastRatio(faded, halo) >= TEXT_CONTRAST);
    }
    for (let v = 0; v < 256; v++) {
      const grey = `#${v.toString(16).padStart(2, '0').repeat(3)}`;
      assert.ok(contrastRatio(textOn(grey), grey) >= TEXT_CONTRAST, grey);
    }
  });

  it('says nothing by colour alone', () => {
    const colors = Object.values(CATEGORY_COLORS);
    colors.forEach((a, i) =>
      colors.slice(i + 1).forEach((b) => {
        assert.ok(apart(a, b) >= 12, `${a} ${b}: ${apart(a, b)}`);
      })
    );
    const distinct = (icons: string[]) =>
      assert.equal(new Set(icons).size, icons.length);
    distinct(Object.values(MODE).map(({ glyph }) => glyph));
    distinct(Object.values(SIGN));
    distinct(Object.keys(MODE).map((mode) => pathwayIcon(mode)));
    distinct(STATES.map(signIcon));
    distinct([
      ...[0, 1, 2, 3, 4].map((type) => stopIcon(type)),
      stopIcon(0, { located: false }),
    ]);
  });

  it('draws a value that GTFS does not have as the plain mark', () => {
    assert.equal(stopIcon(9), stopIcon(3));
    assert.equal(stopIcon(''), stopIcon(0));
    assert.equal(stopIcon('x'), stopIcon(3));
    assert.equal(pathwayIcon('9'), pathwayIcon(1));
    assert.equal(pathwayIcon(), pathwayIcon(1));
    const { shapes } = badgeShapes('vertical', null, GROUNDS.light, 3);
    assert.equal(shapes.length, 4);
  });

  it('is the one source of colours of the stop layers', () => {
    const accent = '#123456';
    for (const ground of ALL) {
      const { edge, dot, dotEdge, text, halo } = GROUNDS[ground];
      const known = [...[edge, dot, dotEdge, text, halo], accent, '#1b1f27'];
      const layers = stopMarkerLayers({
        prefix: 'stops',
        source: 'stops',
        ground,
        accent,
        fade: 'byZoom',
        dimmed: true,
        focused: 'S',
        filter: null,
      });
      const used = JSON.stringify(layers).match(/#[0-9a-f]{6}/gi) ?? [];
      assert.deepEqual(
        [...new Set(used)].filter(
          (color) => ![...known, '#ffffff'].includes(color)
        ),
        []
      );
    }
  });

  it('has hit areas that are large enough', () => {
    assert.ok(ROUTE_HIT_WIDTH >= HIT_PX);
    const { full, floor } = VEHICLE_SIZE.hit;
    for (const sizes of [full, floor]) {
      const radii = sizes.filter((_, i) => i % 2 === 1);
      assert.ok(Math.min(...radii) * 2 >= HIT_PX);
    }
  });

  it('has no copy of the old stop colours', () => {
    const files = readdirSync(join(root, 'src'), { recursive: true })
      .map(String)
      .filter((path) => path.endsWith('.ts'));
    for (const path of files) {
      const source = readFileSync(join(root, 'src', path), 'utf-8');
      const found = source.match(/#(f59e0b|8b5cf6|10b981)/gi) ?? [];
      // Alerts and late vehicles are amber.
      if (path !== join('gtfs', 'map-key.ts')) {
        assert.deepEqual(found, [], path);
      }
    }
  });
});
