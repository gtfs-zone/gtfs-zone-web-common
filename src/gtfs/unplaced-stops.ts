/**
 * Where to draw the stops of a station that have no coordinates: between what
 * their pathways join them to, and apart from each other, since a guess must not
 * look like stops that are at one place. The one calculation for the map and for
 * the station diagram. The same whatever order the stops come in.
 */

/** In metres, east and north of anywhere. */
export interface LoosePlace {
  id: string;
  x: number;
  y: number;
  /** Moved to where it is drawn; its own `x` and `y` are not read. */
  isLoose: boolean;
}

/** Radians between one stop and the next, so that none line up. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const MEAN_STEPS = 60;
const SPREAD_STEPS = 80;
/** How far a stop goes back to between its neighbours after each push. */
const PULL = 0.12;
/** Metres that stops are pushed apart to: at most, and at the end at least. */
const [MOST_ROOM, LEAST_ROOM] = [15, 3];
/** From the icon of a marked edge to a stop and to another such icon. */
const ICON_ROOM = 8;
/** Of what a pathway lacks of that, how much it gets at a time. */
const CLEAR = 0.25;
/** Without two located stops, how large the station is taken for. */
const LEAST_SPAN = 40;

const around = (i: number, radius: number) => ({
  x: radius * Math.cos(i * GOLDEN_ANGLE),
  y: radius * Math.sin(i * GOLDEN_ANGLE),
});

/**
 * @param marked those of the edges whose icons are kept clear: few enough to have
 *   room, which walkways are not
 */
export function placeLoose(
  places: readonly LoosePlace[],
  edges: ReadonlyArray<readonly [string, string]>,
  marked: ReadonlyArray<readonly [string, string]> = []
): void {
  const all = [...places].sort((a, b) => (a.id < b.id ? -1 : 1));
  const loose = all.filter(({ isLoose }) => isLoose);
  const fixed = all.filter(({ isLoose }) => !isLoose);
  if (!loose.length) {
    return;
  }
  const at = new Map(all.map((place, i) => [place.id, i]));
  const near = all.map(() => new Set<number>());
  for (const [from, to] of edges) {
    const [a, b] = [at.get(from), at.get(to)];
    if (a !== undefined && b !== undefined && a !== b) {
      near[a].add(b);
      near[b].add(a);
    }
  }
  const neighbours = new Map(
    all.map((place, i) => [
      place,
      [...near[i]].sort((a, b) => a - b).map((other) => all[other]),
    ])
  );

  const mean = (of: readonly LoosePlace[], key: 'x' | 'y') =>
    of.reduce((sum, place) => sum + place[key], 0) / of.length;
  const middle = fixed.length
    ? { x: mean(fixed, 'x'), y: mean(fixed, 'y') }
    : { x: 0, y: 0 };
  // Breadth first, so that each one starts at a neighbour already placed.
  const known = new Set(fixed);
  for (const place of known) {
    for (const next of neighbours.get(place)!) {
      if (!known.has(next)) {
        known.add(next);
        [next.x, next.y] = [place.x, place.y];
      }
    }
  }
  loose.forEach((place, i) => {
    const isKnown = known.has(place);
    const off = around(i, isKnown ? 0.1 : 2 * Math.sqrt(i + 1));
    const from = isKnown ? place : middle;
    [place.x, place.y] = [from.x + off.x, from.y + off.y];
  });

  const held = loose
    .map((place) => ({ place, others: neighbours.get(place)! }))
    .filter(({ others }) => others.length);
  const pull = (share: number) => {
    for (const { place, others } of held) {
      let [x, y] = [0, 0];
      for (const other of others) {
        x += other.x;
        y += other.y;
      }
      place.x += (x / others.length - place.x) * share;
      place.y += (y / others.length - place.y) * share;
    }
  };
  /** Ends of which at least one is loose, each two stops once. */
  const ways = [
    ...new Map(
      marked.flatMap((edge) => {
        const [a, b] = edge.map((id) => all[at.get(id) ?? -1]);
        return a && b && a !== b && (a.isLoose || b.isLoose)
          ? [[[...edge].sort().join('\u0000'), [a, b] as const] as const]
          : [];
      })
    ),
  ]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, ends]) => ends);
  const shift = (ends: readonly LoosePlace[], dx: number, dy: number) => {
    for (const end of ends) {
      if (end.isLoose) {
        end.x += dx;
        end.y += dy;
      }
    }
  };
  /** Moves pathways whose icon a stop or another icon would cover. */
  const clear = () => {
    ways.forEach((way, i) => {
      const [a, b] = way;
      const from = (x: number, y: number, other: readonly LoosePlace[]) => {
        const dx = (a.x + b.x) / 2 - x;
        const dy = (a.y + b.y) / 2 - y;
        const square = dx * dx + dy * dy;
        if (square < ICON_ROOM ** 2) {
          const by =
            CLEAR * (ICON_ROOM / Math.max(1e-3, Math.sqrt(square)) - 1);
          shift(way, dx * by, dy * by);
          shift(other, -dx * by, -dy * by);
        }
      };
      for (const stop of all) {
        if (stop !== a && stop !== b) {
          from(stop.x, stop.y, [stop]);
        }
      }
      for (const other of ways.slice(i + 1)) {
        const [c, d] = other;
        from((c.x + d.x) / 2, (c.y + d.y) / 2, other);
      }
    });
  };
  /** @returns whether any two were closer */
  const push = (room: number): boolean => {
    let isMoved = false;
    // Loose ones first, so that a pair of them is only seen once.
    const others = [...loose, ...fixed];
    loose.forEach((a, i) => {
      for (let j = i + 1; j < others.length; j++) {
        const b = others[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const square = dx * dx + dy * dy;
        if (square >= room * room) {
          continue;
        }
        isMoved = true;
        let apart = Math.sqrt(square);
        if (apart < 1e-6) {
          [dx, dy, apart] = [Math.cos(i + j), Math.sin(i + j), 1];
        }
        const by = ((room - apart) * 0.6) / (b.isLoose ? 2 : 1) / apart;
        a.x -= dx * by;
        a.y -= dy * by;
        if (b.isLoose) {
          b.x += dx * by;
          b.y += dy * by;
        }
      }
    });
    return isMoved;
  };
  const sizeIn = (key: 'x' | 'y') =>
    fixed.reduce((most, place) => Math.max(most, place[key]), -Infinity) -
    fixed.reduce((least, place) => Math.min(least, place[key]), Infinity);
  const span = fixed.length ? Math.hypot(sizeIn('x'), sizeIn('y')) : 0;
  const room = Math.min(
    MOST_ROOM,
    (0.8 * Math.max(span, LEAST_SPAN)) / Math.sqrt(all.length)
  );
  for (let step = 0; step < MEAN_STEPS; step++) {
    pull(1);
  }
  for (let step = 0; step < SPREAD_STEPS; step++) {
    pull(PULL);
    clear();
    push(room);
  }
  for (let step = 0; step < SPREAD_STEPS; step++) {
    clear();
    push(LEAST_ROOM);
  }
  let rest = SPREAD_STEPS;
  while (push(LEAST_ROOM) && rest > 0) {
    rest--;
  }
}
