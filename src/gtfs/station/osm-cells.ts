/**
 * Reads what OpenStreetMap has around some places from the static files that
 * gtfs-zone-stations publishes: one per cell of a fixed grid and region, cut
 * without any feed. The files are described by `schema/osm-cell.schema.json` and
 * `schema/osm-cells-list.schema.json` there, the reasons by its ADR 0008.
 *
 * No DOM, and no station: it takes places.
 */

import { metresPerDegree } from './shape-relations';
import { loadPublished, type StationLicense } from './station-catalog';
import type { Place } from './station-rows';
import type { OsmShape } from './station-shapes';

/** How far from a place a shape can be and still belong to it. */
export const SHAPE_METRES = 30;

/** Cells of 0.02 degrees. */
const CELLS_PER_DEGREE = 50;

interface CreditedFile {
  license: StationLicense;
  /** The text to show wherever a shape is shown. */
  attribution: string;
}

interface CellsList extends CreditedFile {
  /** The cells that have a file, by region. */
  regions: Record<string, string[]>;
}

/** What is in the cells around some places, each element once. */
export interface OsmFeatures extends CreditedFile {
  features: OsmShape[];
}

const FOLDER = 'osm-cells/';
const LIST = 'index.json';

/** The names of the cells that anything within `SHAPE_METRES` of a place is in. */
export function cellsAround(places: readonly Place[]): Set<string> {
  const cells = new Set<string>();
  const cellOf = (degrees: number) => Math.floor(degrees * CELLS_PER_DEGREE);
  for (const { lon, lat } of places) {
    const { east, north } = metresPerDegree(lat);
    const [x, y] = [SHAPE_METRES / east, SHAPE_METRES / north];
    for (let column = cellOf(lon - x); column <= cellOf(lon + x); column++) {
      for (let row = cellOf(lat - y); row <= cellOf(lat + y); row++) {
        cells.add(`${column}_${row}`);
      }
    }
  }
  return cells;
}

export class OsmCells {
  private readonly base: string;
  /** What is loaded or on its way; what failed is not in it. */
  private readonly files = new Map<string, Promise<unknown>>();

  /** @param base URL of the folder that holds osm-cells/ */
  constructor(
    base: string,
    private readonly fetcher: typeof fetch = (...args) => fetch(...args)
  ) {
    this.base = (base.endsWith('/') ? base : `${base}/`) + FOLDER;
  }

  /**
   * Everything in the cells around the places. No features means that no covered
   * region has any there, or that no region covers the place: the files do not tell
   * the two apart. Rejects when a file does not load, and the next call asks for
   * that file again.
   *
   * @param signal rejects once it is aborted. A file on its way still arrives,
   * since another station can be waiting for the same one.
   */
  async load(
    places: readonly Place[],
    signal?: AbortSignal
  ): Promise<OsmFeatures> {
    signal?.throwIfAborted();
    const list = await this.file<CellsList>(LIST);
    signal?.throwIfAborted();
    const { license, attribution, regions } = list;
    const around = cellsAround(places);
    const paths = Object.entries(regions).flatMap(([region, cells]) =>
      cells
        .filter((cell) => around.has(cell))
        .map((cell) => `${region}/${cell}.json`)
    );
    const files = await Promise.all(
      paths.map((path) => this.file<OsmFeatures>(path))
    ).catch((error: unknown) => {
      // The list may be of an earlier run, and name a file that is gone.
      this.files.delete(LIST);
      throw error;
    });
    signal?.throwIfAborted();
    const byId = new Map(
      files.flatMap(({ features }) =>
        features.map((feature) => [feature.id, feature])
      )
    );
    return { license, attribution, features: [...byId.values()] };
  }

  private file<T>(path: string): Promise<T> {
    let file = this.files.get(path);
    if (!file) {
      file = loadPublished(this.fetcher, this.base + path);
      this.files.set(path, file);
      file.catch(() => this.files.delete(path));
    }
    return file as Promise<T>;
  }
}
