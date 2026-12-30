/**
 * Where to draw the stops of a station that have no coordinates: by stress
 * majorization (Gansner, Koren and North, 2004) with the located stops held
 * still, so that the distance between any two stops follows the number of
 * pathways between them. The way to a lone exit is laid out again by itself, to
 * fill the distance to it. Stops are then kept apart, since they must not look
 * like stops that are at one place. The one calculation for the map and for the
 * station diagram. The same whatever order the stops come in.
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
const SETTLE_STEPS = 160;
/** Metres that stops are pushed apart to: enough to tell them apart, no more. */
const ROOM = 3;

const LAYOUT_STEPS = 100;
/**
 * Length of a pathway, as a share of the one that fits the located stops best.
 * At 1, routes with stops to spare curl out of the station.
 */
const TIGHTNESS = 0.75;
/** How far routes to one exit bow apart, as a share of the way to it. */
const MOST_BOW = 0.12;
/** Metres, where no two located stops are joined to measure by. */
const DEFAULT_STEP = 8;

const around = (i: number, radius: number) => ({
  x: radius * Math.cos(i * GOLDEN_ANGLE),
  y: radius * Math.sin(i * GOLDEN_ANGLE),
});

export function placeLoose(
  places: readonly LoosePlace[],
  edges: ReadonlyArray<readonly [string, string]>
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

  /** Pathways from each stop to each other one, by the fewest. */
  const hops = all.map((_, start) => {
    const count = new Float64Array(all.length).fill(Infinity);
    count[start] = 0;
    const queue = [start];
    for (const i of queue) {
      for (const j of near[i]) {
        if (count[j] === Infinity) {
          count[j] = count[i] + 1;
          queue.push(j);
        }
      }
    }
    return count;
  });
  let [across, along] = [0, 0];
  for (const a of fixed) {
    for (const b of fixed) {
      const count = hops[at.get(a.id)!][at.get(b.id)!];
      if (a !== b && count < Infinity) {
        across += Math.hypot(a.x - b.x, a.y - b.y) * count;
        along += count * count;
      }
    }
  }
  const step = Math.max(
    ROOM,
    across ? (across / along) * TIGHTNESS : DEFAULT_STEP
  );

  const mean = (of: readonly LoosePlace[], key: 'x' | 'y') =>
    of.reduce((sum, place) => sum + place[key], 0) / of.length;
  const middle = fixed.length
    ? { x: mean(fixed, 'x'), y: mean(fixed, 'y') }
    : { x: 0, y: 0 };
  const placed = new Set(fixed);
  const joined: number[] = [];
  // Starts at the located stops, the near ones counting most, and never at one
  // point, which has no direction to move apart in.
  all.forEach((place, i) => {
    if (!place.isLoose) {
      return;
    }
    let [x, y, sum] = [0, 0, 0];
    for (const other of fixed) {
      const weight = 1 / hops[i][at.get(other.id)!] ** 2;
      x += other.x * weight;
      y += other.y * weight;
      sum += weight;
    }
    if (sum) {
      const off = around(i, 2);
      [place.x, place.y] = [x / sum + off.x, y / sum + off.y];
      joined.push(i);
      placed.add(place);
    }
  });
  const layOut = (
    moved: readonly number[],
    among: readonly number[],
    length: number
  ) => {
    for (let round = 0; round < LAYOUT_STEPS; round++) {
      for (const i of moved) {
        const place = all[i];
        let [x, y, sum] = [0, 0, 0];
        for (const j of among) {
          const count = hops[i][j];
          if (j === i || count === Infinity) {
            continue;
          }
          const weight = 1 / (count * count);
          const dx = place.x - all[j].x;
          const dy = place.y - all[j].y;
          const pull = (count * length) / (Math.sqrt(dx * dx + dy * dy) || 1);
          x += weight * (all[j].x + dx * pull);
          y += weight * (all[j].y + dy * pull);
          sum += weight;
        }
        [place.x, place.y] = [x / sum, y / sum];
      }
    }
  };
  layOut(joined, [...all.keys()], step);

  /**
   * What `exit` still reaches without `gate`, or none if that is no way to it
   * alone: another located stop is on it, or half of the station.
   */
  const armOf = (exit: number, gate: number): number[] => {
    const seen = new Set([exit]);
    for (const i of seen) {
      for (const j of near[i]) {
        if (j === gate || seen.has(j)) {
          continue;
        }
        if (!all[j].isLoose || seen.size + 1 >= all.length / 2) {
          return [];
        }
        seen.add(j);
      }
    }
    return [...seen];
  };
  // One length for a whole station leaves the way to a far exit bunched at its
  // inner end, since the many stops there outweigh the one exit.
  for (const exit of fixed) {
    const end = at.get(exit.id)!;
    let arm: number[] = [];
    let gate = -1;
    for (const i of joined) {
      const part = hops[end][i] < Infinity ? armOf(end, i) : [];
      if (part.length > arm.length) {
        [arm, gate] = [part, i];
      }
    }
    const inner = arm.filter((i) => i !== end);
    const { x, y } = all[Math.max(gate, 0)];
    const [dx, dy] = [exit.x - x, exit.y - y];
    const way = Math.hypot(dx, dy);
    if (!inner.length || way < ROOM) {
      continue;
    }
    const length = way / hops[end][gate];
    const shares = inner.map(
      (i) => hops[gate][i] / (hops[gate][i] + hops[end][i])
    );
    inner.forEach((i, k) => {
      const off = around(i, length / 4);
      all[i].x = x + dx * shares[k] + off.x;
      all[i].y = y + dy * shares[k] + off.y;
    });
    layOut(inner, [gate, ...arm], length);
    // Only the side is kept: a route with more stops than another would
    // otherwise go a long way round.
    const sides = inner.map(
      (i) => ((all[i].y - y) * dx - (all[i].x - x) * dy) / way
    );
    const widest = Math.max(...sides.map(Math.abs));
    const narrow = Math.min(1, (way * MOST_BOW) / (widest || 1)) / way;
    inner.forEach((i, k) => {
      const side = sides[k] * narrow;
      all[i].x = x + dx * shares[k] - dy * side;
      all[i].y = y + dy * shares[k] + dx * side;
    });
  }
  loose.forEach((place, i) => {
    if (!placed.has(place)) {
      const off = around(i, 2 * Math.sqrt(i + 1));
      [place.x, place.y] = [middle.x + off.x, middle.y + off.y];
    }
  });

  /** @returns whether any two were closer */
  const push = (): boolean => {
    let isMoved = false;
    // Loose ones first, so that a pair of them is only seen once.
    const others = [...loose, ...fixed];
    loose.forEach((a, i) => {
      for (let j = i + 1; j < others.length; j++) {
        const b = others[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const square = dx * dx + dy * dy;
        if (square >= ROOM * ROOM) {
          continue;
        }
        isMoved = true;
        let apart = Math.sqrt(square);
        if (apart < 1e-6) {
          [dx, dy, apart] = [Math.cos(i + j), Math.sin(i + j), 1];
        }
        const by = ((ROOM - apart) * 0.6) / (b.isLoose ? 2 : 1) / apart;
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
  let rest = SETTLE_STEPS;
  while (rest > 0 && push()) {
    rest--;
  }
}
