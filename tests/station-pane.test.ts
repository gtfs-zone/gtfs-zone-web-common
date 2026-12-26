// @vitest-environment happy-dom
/**
 * The views of a station over a map (src/gtfs/station/station-pane.ts, README,
 * Station views): `view=` is absent for the map, a click in a drawing means the
 * same rows as on the map, one on empty space waits for a second one that zooms,
 * and what goes with the map alone hides with it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagramOptions } from '../src/gtfs/station/diagram-view';
import type { StationFocus } from '../src/gtfs/station/spotlight';
import { StationPane } from '../src/gtfs/station/station-pane';
import {
  targetsOfFocus,
  viewInParams,
  withViewParam,
  type ViewKind,
} from '../src/gtfs/station/station-views';

let drawing: DiagramOptions;
vi.mock('../src/gtfs/station/diagram-view', () => ({
  DiagramView: class {
    constructor(_: HTMLElement, options: DiagramOptions) {
      drawing = options;
    }
    show() {}
  },
}));

describe('view in the hash', () => {
  it('reads the views and falls back to the map', () => {
    const read = (hash: string) => viewInParams(new URLSearchParams(hash));
    expect(read('stop=A&view=layers')).toBe('layers');
    expect(read('view=graph&stop=A')).toBe('graph');
    expect(read('stop=A')).toBe('map');
    expect(read('stop=A&view=sideways')).toBe('map');
  });

  it('is absent for the map and keeps the other params', () => {
    expect(withViewParam({ diff: '1' }, 'layers')).toEqual({
      diff: '1',
      view: 'layers',
    });
    expect(withViewParam({ diff: '1', view: 'layers' }, 'map')).toEqual({
      diff: '1',
    });
  });
});

describe('what a click in a drawing means', () => {
  const keys = (focus: StationFocus, pathway_ids: string[] = []) =>
    targetsOfFocus(focus, pathway_ids, 'S').map(
      ({ table, key }) => `${table} ${key}`
    );

  it('is the stop itself', () => {
    expect(keys({ type: 'station' })).toEqual(['stops S']);
    expect(keys({ type: 'node', id: 'A' })).toEqual(['stops A']);
  });

  it('is every pathway of the line, as on the map', () => {
    expect(keys({ type: 'pathway', id: 'P1' }, ['P1'])).toEqual([
      'pathways P1',
    ]);
    expect(keys({ type: 'pathway', id: 'P2' }, ['P1', 'P2', 'P3'])).toEqual([
      'pathways P1',
      'pathways P2',
      'pathways P3',
    ]);
  });

  it('is nothing for a level or a pathway without an id', () => {
    expect(keys({ type: 'level', id: 'L' })).toEqual([]);
    expect(keys({ type: 'pathway', id: '' })).toEqual([]);
  });
});

describe('the pane', () => {
  const calls: string[] = [];
  let closes = false;
  const open = (kind: ViewKind, station_id: string | null = 'S') => {
    document.body.innerHTML = '<div id="map"></div><div id="zoom"></div>';
    const pane = new StationPane(document.getElementById('map')!, {
      mapOnly: ['zoom'],
      onPick: (picked) => calls.push(`pick ${picked}`),
      onOpen: (targets) => calls.push(`open ${targets.map((x) => x.key)}`),
      onEmpty: () => calls.push('empty'),
      onShape: (id) => calls.push(`shape ${id}`),
      isDismissal: () => closes,
    });
    const show = (next: ViewKind) =>
      pane.show({
        station_id,
        kind: next,
        rows: null,
        focus: { type: 'station' },
      });
    show(kind);
    return { pane, show };
  };
  const click = (focus: StationFocus | null, pathway_ids: string[] = []) => {
    document
      .getElementById('station-diagram')!
      .dispatchEvent(new Event('pointerdown'));
    drawing.onSelect(focus, pathway_ids);
  };
  const isHidden = (id: string) =>
    document.getElementById(id)!.classList.contains('hidden');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    calls.length = 0;
    closes = false;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('covers the map and hides what goes with it, and says when it is back', () => {
    const { show } = open('map');
    const map = document.getElementById('map')!;
    expect(isHidden('zoom')).toBe(false);
    expect(show('layers')).toBe(false);
    expect(map.classList.contains('invisible')).toBe(true);
    expect(isHidden('zoom')).toBe(true);
    expect(show('map')).toBe(true);
    expect(isHidden('zoom')).toBe(false);
  });

  it('has the switch only for an open station', () => {
    const tabs = () => document.querySelector('[role="group"]')!.classList;
    open('map', null);
    expect(tabs().contains('hidden')).toBe(true);
    open('map');
    expect(tabs().contains('hidden')).toBe(false);
    document.querySelector<HTMLElement>('[data-view-kind="graph"]')!.click();
    expect(calls).toEqual(['pick graph']);
  });

  it('opens what is clicked', () => {
    open('layers');
    click({ type: 'station' });
    click({ type: 'pathway', id: 'P1' }, ['P1', 'P2']);
    click({ type: 'shape', id: 'way/1' });
    vi.runAllTimers();
    expect(calls).toEqual(['open S', 'open P1,P2', 'shape way/1']);
  });

  it('goes up on one click on empty space, and not on two', () => {
    open('layers');
    click(null);
    expect(calls).toEqual([]);
    vi.runAllTimers();
    expect(calls).toEqual(['empty']);
    click(null);
    click(null);
    vi.runAllTimers();
    expect(calls).toEqual(['empty']);
  });

  it('ignores a click that closes something', () => {
    open('layers');
    closes = true;
    click({ type: 'node', id: 'A' });
    click(null);
    vi.runAllTimers();
    expect(calls).toEqual([]);
  });
});
