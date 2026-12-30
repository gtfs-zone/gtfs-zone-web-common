/**
 * Holds the invariants of the stop marker layers: MapLibre accepts them for
 * every state and kind of source, a ramp that reads a feature has whole zooms
 * as its stops (between them MapLibre would draw something else than it says),
 * no stop answers a click where it is not drawn, and every picture a layer asks
 * for exists. Documented in src/map/stop-marker-style.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import {
  createPropertyExpression,
  v8,
  validateStyleMin,
  type StylePropertySpecification,
} from '@maplibre/maplibre-gl-style-spec';
import type { LayerSpecification } from 'maplibre-gl';

import { STOP_KIND } from '../src/gtfs/stop-markers';
import {
  signImageId,
  stopImageId,
  stopMarkerImage,
  stopMarkerLayers as stacks,
  type StopMarkerLayerOptions,
} from '../src/map/stop-marker-style';

const BASE: StopMarkerLayerOptions = {
  prefix: 'stops',
  source: 'stops',
  sourceLayer: 'stops',
  ground: 'light',
  accent: '#422ad5',
  fade: 'byZoom',
  dimmed: false,
  focused: null,
  filter: null,
};

const VARIANTS: StopMarkerLayerOptions[] = (
  ['byZoom', 'insides', 'never'] as const
).flatMap((fade) =>
  [false, true].flatMap((dimmed) =>
    [null, 'S'].map((focused) => ({
      ...BASE,
      ground: dimmed ? ('dark' as const) : ('light' as const),
      fade,
      dimmed,
      focused,
      filter: focused
        ? (['==', ['get', 'station_id'], 'S'] as unknown as null)
        : null,
    }))
  )
);

const stopMarkerLayers = (options: StopMarkerLayerOptions) => {
  const { markers, labels } = stacks(options);
  return [...markers, ...labels];
};

type Values = Record<string, unknown>;

function properties(
  layer: LayerSpecification
): Array<[string, string, unknown]> {
  const { paint, layout } = layer as { paint?: Values; layout?: Values };
  return [
    ...Object.entries(paint ?? {}).map(
      ([name, value]) => ['paint', name, value] as [string, string, unknown]
    ),
    ...Object.entries(layout ?? {}).map(
      ([name, value]) => ['layout', name, value] as [string, string, unknown]
    ),
  ];
}

function compile(
  layer: LayerSpecification,
  part: string,
  name: string,
  value: unknown
) {
  const specs = v8 as unknown as Record<
    string,
    Record<string, StylePropertySpecification>
  >;
  const made = createPropertyExpression(
    value,
    name,
    specs[`${part}_${layer.type}`][name]
  );
  assert.equal(made.result, 'success', `${layer.id} ${name}`);
  return made.value as {
    kind: string;
    zoomStops?: number[];
    evaluate(...args: unknown[]): unknown;
  };
}

const compiledBy = new Map<string, ReturnType<typeof compile>>();

function evaluate(
  options: StopMarkerLayerOptions,
  id: string,
  name: string,
  zoom: number,
  feature: Values,
  state: Values = {}
): unknown {
  const key = JSON.stringify([options, id, name]);
  let compiled = compiledBy.get(key);
  if (!compiled) {
    const layer = stopMarkerLayers(options).find((each) => each.id === id)!;
    const [part, , value] = properties(layer).find(
      ([, each]) => each === name
    )!;
    compiledBy.set(key, (compiled = compile(layer, part, name, value)));
  }
  return compiled.evaluate(
    { zoom },
    { type: 1, properties: feature },
    state,
    undefined,
    []
  );
}

describe('stopMarkerLayers', () => {
  it('is a valid style for every state', () => {
    for (const options of VARIANTS) {
      const errors = validateStyleMin({
        version: 8,
        sources: {
          stops: { type: 'vector', tiles: ['https://example.org/{z}/{x}/{y}'] },
        },
        layers: stopMarkerLayers(options),
      } as Parameters<typeof validateStyleMin>[0]);
      assert.deepEqual(
        errors.map(({ message }) => message),
        []
      );
    }
  });

  it('has whole zooms as the stops of every ramp that reads a feature', () => {
    for (const layer of stopMarkerLayers({ ...BASE, dimmed: true })) {
      for (const [part, name, value] of properties(layer)) {
        if (!Array.isArray(value) || typeof value[0] !== 'string') {
          continue;
        }
        if (name === 'text-variable-anchor') {
          continue;
        }
        const { kind, zoomStops } = compile(layer, part, name, value);
        if (kind === 'composite') {
          assert.ok(
            zoomStops!.every(
              (zoom) => !Number.isFinite(zoom) || zoom % 1 === 0
            ),
            `${layer.id} ${name}: ${zoomStops}`
          );
        }
      }
    }
  });

  it('has the approved sizes', () => {
    const across = (kind: number, zoom: number) =>
      2 *
      ((evaluate(BASE, 'stops-marker', 'circle-radius', zoom, {
        kind,
      }) as number) +
        (evaluate(BASE, 'stops-marker', 'circle-stroke-width', zoom, {
          kind,
        }) as number));
    for (const [zoom, diameter] of [
      [10, 7],
      [11, 9],
      [12, 11.5],
      [14, 18.5],
    ]) {
      const hub = across(STOP_KIND.interchange, zoom);
      assert.ok(Math.abs(hub - diameter) < 0.1, `z${zoom}: ${hub}`);
      const station = across(STOP_KIND.station, zoom) / hub;
      assert.ok(Math.abs(station - 0.78) < 0.01);
      assert.ok(Math.abs(across(STOP_KIND.stop, zoom) / hub - 0.56) < 0.01);
    }
  });

  it('answers a click only where the stop is drawn', () => {
    const lit = [{}, { spotlit: true }, { focused: true }, { kept: true }];
    for (const options of VARIANTS) {
      for (const kind of [0, 1, 3, 5]) {
        for (const zoom of [7, 8, 9, 11, 13, 15, 16, 17, 19]) {
          for (const state of lit) {
            const at = (id: string, name: string) =>
              evaluate(options, id, name, zoom, { kind }, state) as number;
            assert.equal(
              at('stops-clickarea', 'circle-radius') > 0,
              at('stops-marker', 'circle-opacity') > 0,
              `${options.fade} kind ${kind} z${zoom} ${JSON.stringify(state)}`
            );
          }
        }
      }
    }
  });

  it('keeps a route spotlight from scattering platforms over a far map', () => {
    const shown = (state: Values) =>
      evaluate(
        { ...BASE, dimmed: true },
        'stops-marker',
        'circle-opacity',
        12,
        { kind: STOP_KIND.platform },
        state
      );
    assert.equal(shown({ spotlit: true }), 0);
    assert.equal(shown({ kept: true }), 1);
  });

  it('asks only for pictures there are', () => {
    const kinds = Object.values(STOP_KIND);
    for (const options of VARIANTS) {
      for (const id of ['stops-rings', 'stops-glyphs', 'stops-focus']) {
        for (const kind of kinds) {
          for (const zoom of [9, 11, 14, 17]) {
            if (id === 'stops-rings' && kind !== STOP_KIND.interchange) {
              continue;
            }
            const image = String(
              evaluate(options, id, 'icon-image', zoom, {
                kind,
                ...(kind === STOP_KIND.interchange
                  ? { ring: 'DA291C-00843D' }
                  : {}),
              })
            );
            const drawn = stopMarkerImage(image, () => 10);
            assert.ok(drawn && drawn.width > 0, image);
          }
        }
      }
    }
    for (const role of ['entrance', 'boarding', 'unlocated', 'node'] as const) {
      for (const size of ['far', 'small', 'large'] as const) {
        const id = stopImageId('satellite', role, size, { fill: '#00d390' });
        assert.ok(stopMarkerImage(id, () => 10));
      }
    }
    assert.ok(stopMarkerImage(signImageId('light', 'changed'), () => 10));
    assert.ok(stopMarkerImage('stop-marker|light|room', () => 10));
    assert.ok(stopMarkerImage('stop-marker|dark|badges|A~DA291C|+2', () => 10));
    assert.equal(
      stopMarkerImage('route-label|7', () => 10),
      null
    );
    assert.equal(
      stopMarkerImage('stop-marker|dusk|room', () => 10),
      null
    );
  });
});
