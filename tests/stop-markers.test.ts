/**
 * Holds the invariants of the stop markers' data: a station shows the lines of
 * everything inside it, one rule names the interchanges, and the badges stay
 * few without losing a line's colour. Documented in src/gtfs/stop-markers.ts.
 */
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';

import {
  STOP_KIND,
  stopLine,
  stopMarkers,
  stopNames,
  stopTileProperties,
  type StopLine,
} from '../src/gtfs/stop-markers';
import { streamGtfsZip } from '../src/gtfs/store/csv-stream';
import { FeedStore } from '../src/gtfs/store/feed-store';
import { MapTiles } from '../src/gtfs/store/map-tiles';

type Lines = Array<[string, StopLine]>;

function line(
  id: string,
  color: string,
  type: number,
  order = '',
  textColor = '#ffffff'
): [string, StopLine] {
  return [
    id,
    stopLine({
      id,
      short_name: id,
      color,
      text_color: textColor,
      type,
      sort_order: order,
    }),
  ];
}

const RED = '#da291c';
const GREEN = '#00843d';
const LINES: Lines = [
  line('Bus', '#ffc72c', 3, '1', '#000000'),
  line('B', GREEN, 0, '3'),
  line('C', GREEN, 0, '4'),
  line('D', GREEN, 0, '5'),
  line('E', GREEN, 0, '6'),
  line('Red', RED, 1, '2'),
];

/** [id, location_type, parent, lines] per stop. */
type Stop = [string, number, string, string[]?];

function markers(stops: Stop[], lines: Lines = LINES) {
  const served = new Map(stops.map(([id, , , at]) => [id, at]));
  const out = stopMarkers(
    {
      ids: stops.map(([id]) => id),
      types: stops.map(([, type]) => type),
      parents: stops.map(([, , parent]) => parent),
    },
    lines,
    (id) => served.get(id)
  );
  return new Map(stops.map(([id], i) => [id, out[i]]));
}

describe('stopMarkers', () => {
  it('gives a station the lines of its platforms and boarding areas', () => {
    const all = markers([
      ['S', 1, ''],
      ['P1', 0, 'S', ['Red']],
      ['P2', 0, 'S'],
      ['Area', 4, 'P2', ['B']],
      ['Exit', 2, 'S'],
      ['Node', 3, 'S'],
    ]);
    assert.deepEqual(all.get('S'), {
      kind: STOP_KIND.interchange,
      ring: 'DA291C-00843D',
      badges: 'Red~DA291C|B~00843D',
    });
    assert.deepEqual(all.get('P1'), { kind: STOP_KIND.platform });
    assert.deepEqual(all.get('Area'), { kind: STOP_KIND.boardingArea });
    assert.deepEqual(all.get('Exit'), { kind: STOP_KIND.entrance });
    assert.deepEqual(all.get('Node'), { kind: STOP_KIND.node });
  });

  it('calls a station an interchange only where colours differ', () => {
    const all = markers([
      ['Same', 1, '', ['B', 'C']],
      ['Two', 1, '', ['B', 'Red']],
      ['Curb', 0, '', ['B', 'Red']],
      ['None', 1, ''],
    ]);
    assert.equal(all.get('Same')?.kind, STOP_KIND.station);
    assert.equal(all.get('Two')?.kind, STOP_KIND.interchange);
    assert.equal(all.get('Curb')?.kind, STOP_KIND.stop);
    assert.deepEqual(all.get('None'), { kind: STOP_KIND.station });
  });

  it('shows four badges, rapid transit first and buses last', () => {
    const all = markers([['S', 1, '', ['Bus', 'E', 'D', 'C', 'B', 'Red']]]);
    assert.equal(
      all.get('S')?.badges,
      'Red~DA291C|B~00843D|C~00843D|D~00843D|+2'
    );
  });

  it('gives buses a colour in the ring only where nothing else calls', () => {
    for (const type of [3, 11, 200, 299, 700, 799, 800, 899]) {
      const bus = line('9', '#ffc72c', type, '', '#000000');
      const all = markers(
        [
          ['Rail', 1, '', ['9', 'Red']],
          ['Buses', 1, '', ['9']],
        ],
        [...LINES, bus]
      );
      assert.deepEqual(all.get('Rail'), {
        kind: STOP_KIND.station,
        ring: 'DA291C',
        badges: 'Red~DA291C|9~FFC72C',
      });
      assert.equal(all.get('Buses')?.ring, 'FFC72C');
    }
  });

  it('gives every other colour a badge before a second of one', () => {
    const lines = [...LINES, line('Ferry', '#008eaa', 4)];
    const at = ['Bus', 'E', 'D', 'C', 'B', 'Red', 'Ferry'];
    assert.equal(
      markers([['S', 1, '', at]], lines).get('S')?.badges,
      'Red~DA291C|B~00843D|C~00843D|Ferry~008EAA~FFFFFF|+3'
    );
  });

  it('keeps to four colours and counts a repeated name once', () => {
    const lines = ['1', '2', '3', '4', '5'].map((id, i) =>
      line(id, `#00000${i}`, 3)
    );
    lines.push(['1-back', lines[0][1]]);
    const all = markers([['S', 1, '', lines.map(([id]) => id)]], lines);
    assert.equal(all.get('S')?.ring?.split('-').length, 4);
    assert.match(all.get('S')?.badges ?? '', /\|\+1$/);
  });

  it('keeps a line without a colour neutral and out of the ring', () => {
    const plain = (id: string): [string, StopLine] => [
      id,
      stopLine({ id, type: 900 }),
    ];
    const lines = [plain('12'), plain('M5'), line('U5', '#7e5330', 400)];
    const all = markers(
      [
        ['Mixed', 1, '', ['12', 'M5', 'U5']],
        ['Plain', 1, '', ['12', 'M5']],
      ],
      lines
    );
    assert.deepEqual(all.get('Mixed'), {
      kind: STOP_KIND.station,
      ring: '7E5330',
      badges: 'U5~7E5330|12|M5',
    });
    assert.deepEqual(all.get('Plain'), {
      kind: STOP_KIND.station,
      badges: '12|M5',
    });
  });

  it('goes by mode where the feed gives no order', () => {
    const lines = [
      line('100', '#a5027d', 700),
      line('RE1', '#e2001a', 106),
      line('S3', '#0066ad', 109),
      line('12', '#d10019', 900),
      line('U5', '#7e5330', 400),
    ];
    const all = markers([['S', 1, '', lines.map(([id]) => id)]], lines);
    assert.equal(
      all.get('S')?.badges,
      'U5~7E5330|12~D10019|S3~0066AD|RE1~E2001A|+1'
    );
  });

  it('keeps separators out of a label and an unusual text colour in', () => {
    const lines = [line('A|B~C', '#ffffff', 3, '', '#ff0000')];
    const all = markers([['S', 0, '', ['A|B~C']]], lines);
    assert.equal(all.get('S')?.badges, 'A/B-C~FFFFFF~FF0000');
  });

  it('survives a parent that is missing, itself, or in a circle', () => {
    const all = markers([
      ['Lost', 0, 'Nowhere', ['Red']],
      ['Self', 0, 'Self', ['Red']],
      ['X', 0, 'Y', ['Red']],
      ['Y', 0, 'X', ['Red']],
    ]);
    for (const marker of all.values()) {
      assert.deepEqual(marker, { kind: STOP_KIND.platform });
    }
  });
});

describe('stopNames', () => {
  it('leaves out a name inside a station that is the name of the station', () => {
    const stops = {
      ids: ['S', 'Same', 'Own', 'Alone', 'Unnamed'],
      types: [1, 2, 2, 0, 2],
      parents: ['', 'S', 'S', '', 'S'],
    };
    assert.deepEqual(stopNames(stops, ['Alex', 'Alex ', 'North', 'Alex', '']), [
      'Alex',
      undefined,
      'North',
      'Alex',
      undefined,
    ]);
  });
});

describe('stopLabel', () => {
  it('has the code of a platform, and only of one inside a station', () => {
    const stops = {
      ids: ['S', 'P1', 'P2', 'Alone', 'Exit'],
      types: [1, 0, 0, 0, 2],
      parents: ['', 'S', 'S', '', 'S'],
    };
    const names = ['Alex', 'Alex', 'Track two', 'Bus stop', 'North'];
    assert.deepEqual(stopNames(stops, names, ['', '3 ', '', 'B', '9']), [
      'Alex',
      '3',
      'Track two',
      'Bus stop',
      'North',
    ]);
  });
});

describe('stopTileProperties', () => {
  const station = {
    stop_id: 'S',
    kind: STOP_KIND.station,
    name: 'One',
    ring: 'DA291C',
    badges: 'Red~DA291C',
  };
  it('leaves names and badges out until they are drawn', () => {
    const keys = (z: number) => Object.keys(stopTileProperties(station, z, 16));
    assert.deepEqual(keys(11), ['stop_id', 'kind', 'ring']);
    assert.deepEqual(keys(12), ['stop_id', 'kind', 'ring', 'name']);
    assert.deepEqual(keys(14), ['stop_id', 'kind', 'ring', 'badges', 'name']);
  });
  it('has everything in the deepest tile, which is stretched past its zoom', () => {
    const exit = { stop_id: 'E', kind: STOP_KIND.entrance, name: 'North' };
    assert.equal(stopTileProperties(exit, 15, 16).name, undefined);
    assert.equal(stopTileProperties(exit, 16, 16).name, 'North');
  });
});

describe('MapTiles.buildStops', () => {
  it('marks a station with the routes of the trips at its platforms', async () => {
    const zip = zipSync(
      Object.fromEntries(
        Object.entries({
          'stops.txt':
            'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\nS,Central,0.01,0.01,1,\nP,Platform,,,0,S\n',
          'routes.txt': 'route_id,route_type\nRed,1\n',
          'trips.txt': 'route_id,service_id,trip_id\nRed,WK,T\n',
          'stop_times.txt':
            'trip_id,arrival_time,departure_time,stop_id,stop_sequence\nT,08:00:00,08:00:00,P,1\n',
        }).map(([name, text]) => [name, strToU8(text)])
      )
    );
    const store = new FeedStore();
    await streamGtfsZip(new Blob([zip]).stream(), store.sinkFor);
    store.finish();
    const tiles = new MapTiles();
    const built = tiles.buildStops(store, Object.fromEntries(LINES));
    assert.equal(built.stops, 2);
    const text = new TextDecoder('latin1').decode(
      tiles.tile('stops', 14, 8192, 8191)!
    );
    for (const part of ['Central', 'DA291C', 'Red~DA291C', 'unlocated']) {
      assert.ok(text.includes(part), part);
    }
    assert.ok(!text.includes('Platform'));
  });
});
