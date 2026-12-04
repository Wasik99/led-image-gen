import { curveRail, defaultCurve, prepareCurveDistance, type CurvePoint } from './bezier-rails';
import { createRandomSquares } from './random-squares';

export type PieceKind = 'straight' | 'corner' | 'circle' | 'squarePatch' | 'curve';
export interface BoardPoint { x: number; y: number }
export type RailShape = 'pointed' | 'oval' | 'rectangular';

export interface PieceDimensions {
  size: number;
  railCount: number;
  reliefHeight: number;
  railWidth?: number;
  railGap?: number;
  railShape?: RailShape;
}

export interface LayoutPiece extends BoardPoint, PieceDimensions {
  id: number;
  kind: PieceKind;
  rotation: number;
  length?: number;
  squareSeed?: number;
  squareColumns?: number;
  squareRows?: number;
  curve?: readonly CurvePoint[];
}

export const defaultPieceHeight = 8;

const straightHalfLength = 15;
const radius = 16;
export const circleRadius = 16;
export const squarePatch = { columns: 6, rows: 4, cell: 6, cellMm: 10, maxCells: 16, grooveMm: 0.6 };

function squarePatchElevation(seed: number) {
  return createRandomSquares(squarePatch.maxCells, squarePatch.maxCells, { seed, maxHeight: 1 });
}
export function squarePatchCells(seed: number, columns: number, rows: number, cellSize: number) {
  const elevation = squarePatchElevation(seed);
  const inset = squarePatch.grooveMm / squarePatch.cellMm * cellSize / 2;
  return Array.from({ length: columns * rows }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const left = (column - columns / 2) * cellSize + (column === 0 ? 0 : inset);
    const right = (column + 1 - columns / 2) * cellSize - (column === columns - 1 ? 0 : inset);
    const top = (row - rows / 2) * cellSize + (row === 0 ? 0 : inset);
    const bottom = (row + 1 - rows / 2) * cellSize - (row === rows - 1 ? 0 : inset);
    return {
      x: (left + right) / 2, y: (top + bottom) / 2,
      width: right - left, depth: bottom - top, rise: elevation(column, row),
    };
  });
}

const defaultRailWidth = 2.4;
const defaultRailGap = 1.1;

export const maxRailWidthPercent = 300;
export const maxRailGapPercent = 300;

export function cornerRailWidthLimit(count: number, gap: number) {
  // Leave clearance between the innermost edge and the center of the bend.
  const available = 2 * radius - 0.2 - (count - 1) * defaultRailGap * gap;
  return Math.min(maxRailWidthPercent, Math.floor(100 * available / (count * defaultRailWidth)));
}

export function cornerRailGapLimit(count: number, width: number) {
  if (count === 1) return maxRailGapPercent;
  const available = 2 * radius - 0.2 - count * defaultRailWidth * width;
  return Math.max(0, Math.min(maxRailGapPercent, Math.floor(100 * available / ((count - 1) * defaultRailGap))));
}

export function railWidthFor(piece: Pick<PieceDimensions, 'railWidth'>) {
  return defaultRailWidth * (piece.railWidth ?? 1);
}

function railPitch(piece: Pick<PieceDimensions, 'railWidth' | 'railGap'>) {
  return railWidthFor(piece) + defaultRailGap * (piece.railGap ?? 1);
}
const snapDistance = 4;

interface Endpoint extends BoardPoint {
  heading: number;
}

const endpoints: Record<PieceKind, Endpoint[]> = {
  straight: [{ x: -straightHalfLength, y: 0, heading: 180 }, { x: straightHalfLength, y: 0, heading: 0 }],
  corner: [{ x: -8, y: 8, heading: 90 }, { x: 8, y: -8, heading: 0 }],
  circle: [],
  squarePatch: [],
  curve: [],
};

export function boardScale(width: number, height: number) {
  return Math.min(width, height) / 100;
}

export function pieceBoardScale(piece: LayoutPiece, millimetersPerUnit: number) {
  return piece.kind === 'squarePatch'
    ? squarePatch.cellMm / (squarePatch.cell * millimetersPerUnit)
    : piece.size;
}

type RailProfile = Pick<PieceDimensions, 'railCount' | 'railWidth' | 'railGap'>;

function railOffsets(piece: RailProfile) {
  const pitch = railPitch(piece);
  return Array.from({ length: piece.railCount }, (_, index) => (index - (piece.railCount - 1) / 2) * pitch);
}

export function pieceHitWidth(piece: RailProfile) {
  return (piece.railCount - 1) * railPitch(piece) + railWidthFor(piece);
}

export function railPath(kind: PieceKind, offset = 0, length = 1, curve = defaultCurve): string {
  if (kind === 'curve') return curveRail(curve, offset).map(({ x, y }, i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ');
  const railRadius = radius + offset;
  const halfLength = straightHalfLength * length;
  return kind === 'straight'
    ? `M -${halfLength} ${offset} H ${halfLength}`
    : `M ${8 - railRadius} 8 A ${railRadius} ${railRadius} 0 0 1 8 ${8 - railRadius}`;
}

export function railPaths(piece: Pick<LayoutPiece, 'kind' | 'railCount' | 'railWidth' | 'railGap' | 'length' | 'curve'>): string[] {
  return railOffsets(piece).map(offset => railPath(piece.kind, offset, piece.length, piece.curve));
}

const rotationVectors = Array.from({ length: 12 }, (_, index) => {
  const radians = index * Math.PI / 6;
  return { cos: Math.round(Math.cos(radians) * 1e12) / 1e12, sin: Math.round(Math.sin(radians) * 1e12) / 1e12 };
});

export function rotatePoint(point: BoardPoint, degrees: number): BoardPoint {
  const { cos, sin } = rotationVectors[((degrees / 30) % 12 + 12) % 12];
  return { x: point.x * cos - point.y * sin, y: point.x * sin + point.y * cos };
}

function pieceEndpoints(piece: LayoutPiece): Endpoint[] {
  return endpoints[piece.kind].map(end => {
    const offset = rotatePoint({ ...end, x: end.x * (piece.length ?? 1) }, piece.rotation);
    return {
      x: piece.x + offset.x * piece.size,
      y: piece.y + offset.y * piece.size,
      heading: (end.heading + piece.rotation) % 360,
    };
  });
}

function faceEachOther(a: Endpoint, b: Endpoint) {
  return (a.heading + 180) % 360 === b.heading;
}

export function resizeStraightPiece(piece: LayoutPiece, length: number, pieces: LayoutPiece[]) {
  const ends = pieceEndpoints(piece);
  const anchor = ends.findIndex(end => pieces.some(other =>
    other !== piece && other.size === piece.size && other.railCount === piece.railCount &&
    pieceEndpoints(other).some(target => faceEachOther(end, target) &&
      Math.hypot(end.x - target.x, end.y - target.y) < 1e-6),
  ));
  piece.length = length;
  if (anchor >= 0) {
    const moved = pieceEndpoints(piece)[anchor];
    piece.x += ends[anchor].x - moved.x;
    piece.y += ends[anchor].y - moved.y;
  }
}

export function connectedPieces(selected: LayoutPiece, pieces: LayoutPiece[]): LayoutPiece[] {
  const group = [selected];
  const added = new Set(group);
  for (const piece of group) {
    const ends = pieceEndpoints(piece);
    for (const other of pieces) {
      if (added.has(other) || other.size !== piece.size || other.railCount !== piece.railCount) continue;
      if (pieceEndpoints(other).some(target => ends.some(end =>
        faceEachOther(end, target) && Math.hypot(end.x - target.x, end.y - target.y) < 1e-6,
      ))) {
        group.push(other);
        added.add(other);
      }
    }
  }
  return group;
}

export function snapPiece(piece: LayoutPiece, others: LayoutPiece[], width: number, height: number, margin: number) {
  let best: { point: BoardPoint; joint: BoardPoint; dimensions: PieceDimensions } | undefined;
  let bestDistance = snapDistance;
  const originalEnds = pieceEndpoints(piece);
  for (const other of others) {
    if (other.id === piece.id) continue;
    const dimensions = { size: other.size, railCount: other.railCount, reliefHeight: other.reliefHeight, railWidth: other.railWidth, railGap: other.railGap, railShape: other.railShape };
    if (piece.kind === 'corner' && (dimensions.railWidth ?? 1) * 100 >
      cornerRailWidthLimit(dimensions.railCount, dimensions.railGap ?? 1) + 1e-6) continue;
    const adjustedEnds = pieceEndpoints({ ...piece, ...dimensions });
    for (const joint of pieceEndpoints(other)) {
      for (const [index, end] of adjustedEnds.entries()) {
        if (!faceEachOther(end, joint)) continue;
        const point = { x: piece.x + joint.x - end.x, y: piece.y + joint.y - end.y };
        if (point.x < -margin || point.y < -margin || point.x > width + margin || point.y > height + margin) continue;
        const original = originalEnds[index];
        const distance = Math.min(
          Math.hypot(end.x - joint.x, end.y - joint.y),
          Math.hypot(original.x - joint.x, original.y - joint.y),
        );
        if (distance < bestDistance) {
          bestDistance = distance;
          best = { point, joint, dimensions };
        }
      }
    }
  }
  return best;
}

function distanceToPieceRail(kind: PieceKind, x: number, y: number, offsets: number[], halfLength: number, railHalfWidth: number, flatEnds: boolean): number {
  if (flatEnds && (kind === 'straight' ? Math.abs(x) > halfLength : x > 8 || y > 8)) {
    return railHalfWidth;
  }
  function distanceToRail(offset: number) {
    if (kind === 'straight') return Math.hypot(Math.max(0, Math.abs(x) - halfLength), y - offset);
    const r = radius + offset;
    const dx = 8 - x;
    const dy = 8 - y;
    if (dx >= 0 && dy >= 0) return Math.abs(Math.hypot(dx, dy) - r);
    return Math.min(Math.hypot(dx - r, dy), Math.hypot(dx, dy - r));
  }

  let distance = railHalfWidth;
  for (const offset of offsets) distance = Math.min(distance, distanceToRail(offset));
  return distance;
}

function railProfile(distance: number, halfWidth: number, shape: RailShape = 'pointed') {
  const ratio = distance / halfWidth;
  if (ratio >= 1) return 0;
  if (shape === 'rectangular') return 1;
  if (shape === 'oval') {
    const ellipse = 1 - ratio * ratio;
    // Keep the rounded crown, but blend the sides and end caps into the base with zero slope.
    return Math.sqrt(ellipse) * ellipse / (ellipse + 0.18 * ratio * ratio);
  }
  return (1 + Math.cos(Math.PI * ratio)) / 2;
}

export function createLayoutSurface(width: number, height: number, pieces: readonly LayoutPiece[]) {
  const scale = boardScale(width, height);
  const prepared = pieces.filter(piece => piece.kind === 'straight' || piece.kind === 'corner' || piece.kind === 'curve').map(piece => {
    const offsets = railOffsets(piece);
    const railHalfWidth = railWidthFor(piece) / 2;
    const points = piece.curve ?? defaultCurve;
    const extent = piece.kind === 'curve'
      ? curveRail(points, 0).reduce((max, point) => Math.max(max, Math.abs(point.x), Math.abs(point.y)), 0) + Math.max(...offsets)
      : Math.max(straightHalfLength * (piece.length ?? 1), 8 + Math.max(...offsets));
    return {
      piece, offsets, railHalfWidth, extent: piece.size * (extent + railHalfWidth),
      halfLength: straightHalfLength * (piece.length ?? 1),
      curveDistance: piece.kind === 'curve' ? prepareCurveDistance(points, offsets, railHalfWidth, piece.railShape === 'rectangular') : undefined,
    };
  });
  return (sampleX: number, sampleY: number) => {
    const x = sampleX / scale;
    const y = (height - sampleY) / scale;
    let elevation = 0;
    for (const { piece, offsets, extent, halfLength, curveDistance, railHalfWidth } of prepared) {
      const dx = x - piece.x;
      const dy = y - piece.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) > extent * Math.SQRT2) continue;
      const local = rotatePoint({ x: dx, y: dy }, -piece.rotation);
      const localX = local.x / piece.size, localY = local.y / piece.size;
      const distance = curveDistance
        ? curveDistance(localX, localY)
        : distanceToPieceRail(piece.kind, localX, localY, offsets, halfLength, railHalfWidth, piece.railShape === 'rectangular');
      elevation = Math.max(elevation, piece.reliefHeight * railProfile(distance, railHalfWidth, piece.railShape));
    }
    return elevation;
  };
}
