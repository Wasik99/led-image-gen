import type { BoardPoint } from './custom-layout';

export interface CurvePoint extends BoardPoint {
  tangent?: BoardPoint;
}

export const defaultCurve: readonly CurvePoint[] = [
  { x: -18, y: 7 }, { x: -7, y: -19 }, { x: 7, y: 19 }, { x: 18, y: -7 },
];

export function curveRail(points: readonly CurvePoint[], offset: number): BoardPoint[] {
  const rail: BoardPoint[] = [];
  for (let index = 0; index < points.length - 1; index++) {
    const a = points[index];
    const d = points[index + 1];
    const previous = points[index - 1] ?? a;
    const next = points[index + 2] ?? d;
    const outgoing = a.tangent ?? { x: (d.x - previous.x) / 6, y: (d.y - previous.y) / 6 };
    const incoming = d.tangent ?? { x: (next.x - a.x) / 6, y: (next.y - a.y) / 6 };
    const b = { x: a.x + outgoing.x, y: a.y + outgoing.y };
    const c = { x: d.x - incoming.x, y: d.y - incoming.y };
    const steps = Math.max(12, Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) + Math.hypot(d.x - c.x, d.y - c.y)) * 2));
    for (let i = index === 0 ? 0 : 1; i <= steps; i++) {
      const t = i / steps;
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
      rail.push({ x: x - offset * dy / length, y: y + offset * dx / length });
    }
  }
  return rail;
}

export function prepareCurveDistance(points: readonly CurvePoint[], offsets: number[], radius: number, flatEnds = false) {
  function endPlane(point: CurvePoint, neighbor: CurvePoint, direction: number) {
    const tangent = point.tangent;
    const dx = tangent?.x || tangent?.y ? direction * tangent.x : neighbor.x - point.x;
    const dy = tangent?.x || tangent?.y ? direction * tangent.y : neighbor.y - point.y;
    return (x: number, y: number) => (x - point.x) * dx + (y - point.y) * dy < 0;
  }
  const last = points.length - 1;
  const beforeStart = flatEnds ? endPlane(points[0], points[1], 1) : undefined;
  const afterEnd = flatEnds ? endPlane(points[last], points[last - 1], -1) : undefined;

  interface Segment {
    a: BoardPoint;
    dx: number;
    dy: number;
    lengthSquared: number;
    nearStart: boolean;
    nearEnd: boolean;
  }
  const buckets = new Map<string, Segment[]>();
  const size = 4;
  for (const offset of offsets) {
    const rail = curveRail(points, offset);
    const lengths = [0];
    if (flatEnds) {
      for (let i = 1; i < rail.length; i++) {
        lengths.push(lengths[i - 1] + Math.hypot(rail[i].x - rail[i - 1].x, rail[i].y - rail[i - 1].y));
      }
    }
    const total = lengths.at(-1)!;
    for (let i = 1; i < rail.length; i++) {
      const a = rail[i - 1], b = rail[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const segment = {
        a, dx, dy, lengthSquared: dx * dx + dy * dy,
        nearStart: flatEnds && lengths[i - 1] <= 2 * radius,
        nearEnd: flatEnds && total - lengths[i] <= 2 * radius,
      };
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
    if (!bucket) return radius;
    let closest = radius * radius;
    const pastStart = beforeStart?.(x, y);
    const pastEnd = afterEnd?.(x, y);
    for (const { a, dx, dy, lengthSquared, nearStart, nearEnd } of bucket) {
      // Clip near each cap without cutting other parts of a curve that loops back.
      if ((nearStart && pastStart) || (nearEnd && pastEnd)) continue;
      const px = x - a.x, py = y - a.y;
      const t = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
      closest = Math.min(closest, (px - t * dx) ** 2 + (py - t * dy) ** 2);
    }
    return Math.sqrt(closest);
  };
}
