import type { BoardPoint } from './custom-layout';

export const defaultCurve: readonly BoardPoint[] = [
  { x: -18, y: 7 }, { x: -7, y: -19 }, { x: 7, y: 19 }, { x: 18, y: -7 },
];

export function curveRail(points: readonly BoardPoint[], offset: number): BoardPoint[] {
  const [a, b, c, d] = points;
  return Array.from({ length: 65 }, (_, i) => {
    const t = i / 64;
    const u = 1 - t;
    const x = u ** 3 * a.x + 3 * u ** 2 * t * b.x + 3 * u * t ** 2 * c.x + t ** 3 * d.x;
    const y = u ** 3 * a.y + 3 * u ** 2 * t * b.y + 3 * u * t ** 2 * c.y + t ** 3 * d.y;
    let dx = u ** 2 * (b.x - a.x) + 2 * u * t * (c.x - b.x) + t ** 2 * (d.x - c.x);
    let dy = u ** 2 * (b.y - a.y) + 2 * u * t * (c.y - b.y) + t ** 2 * (d.y - c.y);
    if (Math.hypot(dx, dy) < 1e-8) {
      dx = d.x - a.x;
      dy = d.y - a.y;
    }
    const length = Math.hypot(dx, dy) || 1;
    return { x: x - offset * dy / length, y: y + offset * dx / length };
  });
}

export function prepareCurveRelief(points: readonly BoardPoint[], offsets: number[], radius: number) {
  interface Segment {
    a: BoardPoint;
    dx: number;
    dy: number;
    lengthSquared: number;
  }
  const buckets = new Map<string, Segment[]>();
  const size = 4;
  for (const offset of offsets) {
    const rail = curveRail(points, offset);
    for (let i = 1; i < rail.length; i++) {
      const a = rail[i - 1], b = rail[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const segment = { a, dx, dy, lengthSquared: dx * dx + dy * dy };
      const x0 = Math.floor((Math.min(a.x, b.x) - radius) / size);
      const x1 = Math.floor((Math.max(a.x, b.x) + radius) / size);
      const y0 = Math.floor((Math.min(a.y, b.y) - radius) / size);
      const y1 = Math.floor((Math.max(a.y, b.y) + radius) / size);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const key = `${x},${y}`;
        const bucket = buckets.get(key);
        if (bucket) bucket.push(segment);
        else buckets.set(key, [segment]);
      }
    }
  }

  return (x: number, y: number) => {
    const bucket = buckets.get(`${Math.floor(x / size)},${Math.floor(y / size)}`);
    if (!bucket) return 0;
    let closest = radius * radius;
    for (const { a, dx, dy, lengthSquared } of bucket) {
      const px = x - a.x, py = y - a.y;
      const t = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
      closest = Math.min(closest, (px - t * dx) ** 2 + (py - t * dy) ** 2);
    }
    return (1 + Math.cos(Math.PI * Math.sqrt(closest) / radius)) / 2;
  };
}
