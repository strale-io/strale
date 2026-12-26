/**
 * True for a point in or just around England. Used to tell a position that is
 * unreadable (latitude and longitude swapped, or zeros) from one that is merely
 * far away. Wide on purpose: some published outlines run offshore.
 */
export const isNearEngland = (lat: number, lon: number): boolean => lat > 49 && lat < 57 && lon > -8 && lon < 3;

/** Great-circle distance in metres between two points in degrees. */
export function haversineMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
}
