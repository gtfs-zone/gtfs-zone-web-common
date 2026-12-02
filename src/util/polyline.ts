/**
 * Decode a Google encoded polyline (precision 5) to `[lon, lat]` pairs.
 * Returns null when the string is truncated or holds a character outside the
 * encoding's range.
 */
export function decodePolyline(encoded: string): [number, number][] | null {
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  // One zigzag-encoded delta in 5-bit chunks, low chunk first.
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (index >= encoded.length) {
        return null;
      }
      const b = encoded.charCodeAt(index++) - 63;
      if (b < 0 || b > 63) {
        return null;
      }
      result += (b & 0x1f) * 2 ** shift;
      shift += 5;
      if (b < 0x20) {
        break;
      }
    }
    return result % 2 === 1 ? -(result + 1) / 2 : result / 2;
  };

  while (index < encoded.length) {
    const dLat = next();
    const dLon = next();
    if (dLat === null || dLon === null) {
      return null;
    }
    lat += dLat;
    lon += dLon;
    points.push([lon / 1e5, lat / 1e5]);
  }
  return points;
}
