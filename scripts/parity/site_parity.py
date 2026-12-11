"""Route data and what timetable-sites' Python makes of it, for
tests/site-parity.test.ts: timetables over a window from a given today, day
types over the whole service, rail strips and route colors.

Runs in timetable-sites' environment:

    uv run --project ../gtfs-zone-timetable-sites python -I \
        scripts/parity/site_parity.py --out DIR FEED...

A FEED is a GTFS zip or a directory of GTFS files. Each feed gives
`DIR/<name>.jsonl`: a header line, then one line per route group with its
route data (the `RouteData` fields timetables read) and the expected output.
Dates are days since 1970-01-01.
"""

import argparse
import io
import json
import zipfile
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path

from gtfs_zone_timetable_sites.build import merge_map, merge_routes, route_order
from gtfs_zone_timetable_sites.colors import route_color
from gtfs_zone_timetable_sites.gtfs.reader import Feed, read_feed
from gtfs_zone_timetable_sites.gtfs.service import (
    EPOCH,
    DayType,
    Services,
    day_types,
    horizon_start,
    route_windows,
    service_rule,
)
from gtfs_zone_timetable_sites.pages import text_color
from gtfs_zone_timetable_sites.strip import (
    endpoint_threshold,
    is_endpoint,
    route_graph,
    row_paths,
    stop_stats,
)
from gtfs_zone_timetable_sites.timetable import (
    Blocks,
    Cell,
    Timetable,
    route_timetables,
)

HORIZON_DAYS = 28


def day(value: date) -> int:
    return (value - EPOCH).days


def source(path: Path) -> bytes | Path:
    """A zip as is, a directory as a zip of its GTFS files."""
    if path.is_file():
        return path
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for file in sorted(path.iterdir()):
            if file.suffix in (".txt", ".geojson"):
                archive.writestr(file.name, file.read_text())
    return buffer.getvalue()


def columns(rows: list[dict], keys: list[str], always: tuple[str, ...]) -> dict:
    """Column by column; a column of only empty values is left out (0 is
    empty but for indexes, `parent`)."""
    out = {}
    for key in keys:
        column = [row.get(key) for row in rows]
        empty = (None, "") if key == "parent" else (None, "", 0)
        if key in always or any(v not in empty for v in column):
            out[key] = column
    return out


def route_data(feed: Feed, rids: list[str], trip_ids: list[str]) -> dict:
    """The group's route data, trips in trips.txt order."""
    stop_index: dict[str, int] = {}
    stop_rows: list[dict] = []

    def add_stop(sid: str) -> int:
        if sid in stop_index:
            return stop_index[sid]
        stop = feed.stops.get(sid)
        parent = None
        if stop is not None and stop.parent_station in feed.stops:
            parent = add_stop(stop.parent_station)
        stop_index[sid] = len(stop_rows)
        if stop is None:
            stop_rows.append({"id": sid})
        else:
            stop_rows.append(
                {
                    "id": sid,
                    "name": stop.name,
                    "code": stop.code,
                    "parent": parent,
                    "platform": stop.platform,
                    "wheelchair": stop.wheelchair_boarding,
                    "tz": stop.timezone,
                }
            )
        return stop_index[sid]

    patterns: dict[tuple, int] = {}
    pattern_list: list[dict] = []
    profiles: dict[int, dict[tuple, int]] = defaultdict(dict)
    service_index: dict[str, int] = {}
    trip_rows = []
    frequencies = {}
    for i, tid in enumerate(trip_ids):
        trip = feed.trips[tid]
        times = feed.stop_times.get(tid, ())
        key = tuple(
            (
                st.place_id,
                st.pickup_type,
                st.drop_off_type,
                st.timepoint,
                (
                    st.flex.start_window,
                    st.flex.end_window,
                    st.flex.pickup_booking_rule_id,
                    st.flex.drop_off_booking_rule_id,
                )
                if st.flex
                else None,
            )
            for st in times
        )
        if key not in patterns:
            patterns[key] = len(pattern_list)
            pattern = {"stops": [add_stop(k[0]) for k in key]}
            if any(k[1] for k in key):
                pattern["pickup"] = [k[1] for k in key]
            if any(k[2] for k in key):
                pattern["dropOff"] = [k[2] for k in key]
            if any(k[3] is not None for k in key):
                pattern["timepoint"] = [k[3] for k in key]
            if any(k[4] for k in key):
                pattern["flex"] = [list(k[4]) if k[4] else None for k in key]
            pattern_list.append(pattern)
        index = patterns[key]
        start = next((st.time for st in times if st.time is not None), None)
        deps, arrs = [], []
        previous = start
        for j, st in enumerate(times):
            if st.time is None:
                deps.append(None)
                continue
            deps.append(st.time - previous)
            previous = st.time
            if (
                st.arrival is not None
                and st.departure is not None
                and st.arrival != st.departure
            ):
                arrs.append((j, st.departure - st.arrival))
        profile = profiles[index]
        profile.setdefault((tuple(deps), tuple(arrs)), len(profile))
        service_index.setdefault(trip.service_id, len(service_index))
        trip_rows.append(
            {
                "id": tid,
                "pattern": index,
                "profile": profile[(tuple(deps), tuple(arrs))],
                "start": start,
                "service": service_index[trip.service_id],
                "direction": trip.direction_id,
                "headsign": trip.headsign,
                "shortName": trip.short_name,
                "block": trip.block_id,
                "wheelchair": trip.wheelchair_accessible,
                "bikes": trip.bikes_allowed,
            }
        )
        if rows := feed.frequencies.get(tid):
            frequencies[str(i)] = [
                [f.start, f.end, f.headway_secs, int(f.exact_times)] for f in rows
            ]
    for index, profile in profiles.items():
        pattern_list[index]["profiles"] = [
            {"dep": list(deps), **({"arr": [list(a) for a in arrs]} if arrs else {})}
            for deps, arrs in profile
        ]
    trips = columns(
        trip_rows,
        [
            "id",
            "pattern",
            "profile",
            "start",
            "service",
            "direction",
            "headsign",
            "shortName",
            "block",
            "wheelchair",
            "bikes",
        ],
        ("id", "pattern", "profile", "start", "service", "direction"),
    )
    places = set(stop_index)
    flex = {}
    locations = {
        p: feed.flex.locations[p].name for p in places if p in feed.flex.locations
    }
    groups = {p: feed.flex.groups[p].name for p in places if p in feed.flex.groups}
    if locations:
        flex["locations"] = {p: {"name": n} for p, n in sorted(locations.items())}
    if groups:
        flex["groups"] = {p: {"name": n} for p, n in sorted(groups.items())}
    return {
        "routes": [{"id": rid} for rid in rids],
        "services": [service_rule(feed, sid) for sid in service_index],
        "stops": columns(
            stop_rows,
            ["id", "name", "code", "parent", "platform", "wheelchair", "tz"],
            ("id",),
        ),
        "patterns": pattern_list,
        "trips": trips,
        **({"frequencies": frequencies} if frequencies else {}),
        **({"flex": flex} if flex else {}),
    }


def cell_json(cell: Cell | None) -> list | None:
    if cell is None:
        return None
    time = cell.time
    arrival = (
        cell.arrival
        if cell.arrival is not None
        and cell.departure is not None
        and cell.arrival != cell.departure
        else None
    )
    return [
        time,
        arrival,
        int(cell.pickup),
        int(cell.drop_off),
        int(cell.request),
        list(cell.window) if cell.window else None,
        list(cell.booking),
    ]


def day_type_json(day_type: DayType) -> dict:
    return {
        "regular": day_type.regular,
        "weekdays": sorted(day_type.weekdays),
        "dates": [day(d) for d in day_type.dates],
        "extra": [day(d) for d in day_type.extra],
        "missing": [day(d) for d in day_type.missing],
        "partial": {t: [day(d) for d in dates] for t, dates in day_type.partial},
    }


def table_json(table: Timetable, group: set[str]) -> dict:
    patterns = [
        [k for k, cell in enumerate(column.cells) if cell is not None]
        for column in table.columns
    ]
    size = len(table.rows)
    graph = route_graph(list(dict.fromkeys(map(tuple, patterns))), size)
    stats = stop_stats(patterns, size)
    threshold = endpoint_threshold(len(table.columns))
    return {
        "direction": table.direction_id,
        "headsigns": list(table.headsigns),
        "dayType": day_type_json(table.day_type),
        "rows": [
            [
                r.stop_id,
                r.name,
                r.kind,
                r.exact,
                r.timezone,
                r.shift,
                r.wheelchair,
                r.code,
                r.platform,
            ]
            for r in table.rows
        ],
        "columns": [
            [
                c.trip_id,
                c.short_name,
                c.headsign,
                [c.headway.start, c.headway.end, c.headway.headway_secs]
                if c.headway
                else None,
                c.bikes,
                c.wheelchair,
                c.next_trip,
                c.next_trip in group if c.next_trip else True,
                c.day_shift,
                [cell_json(cell) for cell in c.cells],
            ]
            for c in table.columns
        ],
        "graph": {
            "laneCount": graph.lane_count,
            "rows": [
                [r.lane, list(r.through), list(r.merges), list(r.branches)]
                for r in graph.rows
            ],
            "paths": [row_paths(graph, k) for k in range(size)],
            "endpoints": [is_endpoint(s, threshold) for s in stats],
        },
    }


def typical(day_type: DayType) -> tuple[date, list[str]]:
    """The trip set on the most dates, earliest on ties."""
    sets: Counter[frozenset[str]] = Counter()
    first: dict[frozenset[str], date] = {}
    for d in day_type.dates:
        trips = frozenset(t for t in day_type.trip_ids if d in day_type.trip_dates(t))
        sets[trips] += 1
        first.setdefault(trips, d)
    trips = sets.most_common(1)[0][0]
    return first[trips], sorted(trips)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("feeds", nargs="+", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--today", type=date.fromisoformat, help="default: first service date + 10"
    )
    parser.add_argument("--days", type=int, default=HORIZON_DAYS)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for path in args.feeds:
        write_feed(path, args.out, args.today, args.days)


def write_feed(path: Path, out: Path, today: date | None, days: int) -> None:
    read = read_feed(source(path))
    into = merge_map(read.routes)
    feed = merge_routes(read)
    services = Services(feed)
    first = services.first()
    if today is None:
        today = (first or date(2026, 1, 1)) + timedelta(days=10)
    start = horizon_start(feed, today, services)
    blocks = Blocks(feed, services)
    trips_by_route: dict[str, list[str]] = defaultdict(list)
    for trip in feed.trips.values():
        trips_by_route[trip.route_id].append(trip.trip_id)
    name = path.stem if path.is_file() else path.name
    lines = [
        {
            "feed": name,
            "today": day(today),
            "days": days,
            "feedFirst": day(first) if first else None,
            "routes": [
                [r.route_id, r.color, r.text_color] for r in read.routes.values()
            ],
        }
    ]
    groups: dict[str, list[str]] = defaultdict(list)
    for rid in sorted(read.routes, key=lambda r: route_order(read.routes[r])):
        groups[into[rid]].append(rid)
    for head_id, rids in groups.items():
        head = feed.routes[head_id]
        trip_ids = trips_by_route.get(head_id, [])
        if not trip_ids:
            continue
        group = set(trip_ids)
        window_json = None
        service_ids = feed.route_services.get(head_id, ())
        for window in route_windows(services, service_ids, start, days):
            types = day_types(feed, trip_ids, window.start, days, services)
            tables = route_timetables(feed, head_id, types, blocks)
            if tables:
                window_json = {
                    "start": day(window.start),
                    "state": window.state,
                    "stateDate": day(window.state_date) if window.state_date else None,
                    "tables": [table_json(t, group) for t in tables],
                }
                break
        sids = {feed.trips[t].service_id for t in trip_ids}
        text = []
        span_first, span_last = services.first(sids), services.last(sids)
        if span_first is not None and span_last is not None:
            span = (span_last - span_first).days + 1
            for day_type in day_types(feed, trip_ids, span_first, span, services):
                typical_date, typical_trips = typical(day_type)
                text.append(
                    {
                        "regular": day_type.regular,
                        "weekdays": sorted(day_type.weekdays),
                        "dates": len(day_type.dates),
                        "first": day(day_type.start),
                        "last": day(day_type.end),
                        "trips": len(day_type.trip_ids),
                        "typical": [day(typical_date), typical_trips],
                    }
                )
        lines.append(
            {
                "key": head_id,
                "timezone": feed.timezone(head),
                "data": route_data(feed, rids, trip_ids),
                "colors": [
                    [
                        rid,
                        route_color(rid, None),
                        route_color(rid, read.routes[rid].color),
                        text_color(
                            route_color(rid, read.routes[rid].color),
                            read.routes[rid].text_color,
                        ),
                    ]
                    for rid in rids
                ],
                "window": window_json,
                "text": text,
            }
        )
    with (out / f"{name}.jsonl").open("w") as file:
        for line in lines:
            file.write(json.dumps(line, separators=(",", ":"), ensure_ascii=False))
            file.write("\n")


if __name__ == "__main__":
    main()
