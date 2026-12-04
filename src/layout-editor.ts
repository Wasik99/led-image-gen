import { defaultCurve, type CurvePoint } from './bezier-rails';
import { boardScale, circleRadius, connectedPieces, cornerRailGapLimit, cornerRailWidthLimit, defaultPieceHeight, maxRailGapPercent, maxRailWidthPercent, pieceBoardScale, pieceHitWidth, railPath, railPaths, railWidthFor, resizeStraightPiece, rotatePoint, snapPiece, squarePatch, squarePatchCells, type BoardPoint, type LayoutPiece, type PieceDimensions, type PieceKind, type RailShape } from './custom-layout';

const svgNamespace = 'http://www.w3.org/2000/svg';
const pieceLimit = 24;
const boardPadding = 30;
const defaultRailCount = 5;
const defaultDraftDimensions: PieceDimensions = { size: 1.25, railCount: defaultRailCount, reliefHeight: defaultPieceHeight };
const moveMargin = 24;
const gridStep = 5;

interface DragState {
  pointerId: number;
  offset: BoardPoint;
  dimensions: PieceDimensions;
  group: { piece: LayoutPiece; origin: BoardPoint }[];
  minDelta: BoardPoint;
  maxDelta: BoardPoint;
}

interface RotationMember {
  piece: LayoutPiece;
  offset: BoardPoint;
  rotation: number;
}

function drawPieceShape(parent: SVGElement, kind: PieceKind, railCount: number, length?: number, squareSeed = 1, columns = squarePatch.columns, rows = squarePatch.rows, curve?: readonly CurvePoint[], railWidth?: number, railGap?: number) {
  if (kind === 'circle') {
    const disc = document.createElementNS(svgNamespace, 'circle');
    disc.classList.add('piece-disc');
    disc.setAttribute('r', String(circleRadius));
    parent.append(disc);
    return;
  }
  if (kind === 'squarePatch') {
    const hitArea = document.createElementNS(svgNamespace, 'rect');
    hitArea.classList.add('square-patch-hit-area');
    hitArea.setAttribute('x', String(-columns * squarePatch.cell / 2));
    hitArea.setAttribute('y', String(-rows * squarePatch.cell / 2));
    hitArea.setAttribute('width', String(columns * squarePatch.cell));
    hitArea.setAttribute('height', String(rows * squarePatch.cell));
    parent.append(hitArea);
    for (const cell of squarePatchCells(squareSeed, columns, rows, squarePatch.cell)) {
      const square = document.createElementNS(svgNamespace, 'rect');
      square.classList.add('piece-square');
      square.setAttribute('x', String(cell.x - cell.width / 2));
      square.setAttribute('y', String(cell.y - cell.depth / 2));
      square.setAttribute('width', String(cell.width));
      square.setAttribute('height', String(cell.depth));
      square.setAttribute('fill-opacity', String(0.3 + 0.7 * cell.rise));
      parent.append(square);
    }
    return;
  }
  for (const path of railPaths({ kind, railCount, length, curve, railWidth, railGap })) {
    const rail = document.createElementNS(svgNamespace, 'path');
    rail.classList.add('piece-rail');
    rail.style.strokeWidth = String(railWidthFor({ railWidth }));
    rail.setAttribute('d', path);
    parent.append(rail);
  }
}

export function createLayoutEditor(panel: HTMLElement, onChange: () => void) {
  const board = panel.querySelector<SVGSVGElement>('#layout-board')!;
  const boundary = board.querySelector<SVGRectElement>('.image-boundary')!;
  const moveConnected = panel.querySelector<HTMLInputElement>('#move-connected')!;
  const snapGrid = panel.querySelector<HTMLInputElement>('#snap-layout-grid')!;
  const grid = board.querySelector<SVGRectElement>('#layout-grid')!;
  const gridPattern = board.querySelector<SVGPatternElement>('#layout-grid-pattern')!;
  const gridLine = gridPattern.querySelector('path')!;
  const drawing = board.querySelector<SVGGElement>('g')!;
  const marker = board.querySelector<SVGCircleElement>('circle')!;
  const copy = panel.querySelector<HTMLButtonElement>('#copy-piece')!;
  const rotationHandle = board.querySelector<SVGGElement>('#rotate-handle')!;
  const curveActions = panel.querySelector<HTMLElement>('#curve-drawing-actions')!;
  const finishCurve = panel.querySelector<HTMLButtonElement>('#finish-curve')!;
  const cancelCurve = panel.querySelector<HTMLButtonElement>('#cancel-curve')!;
  const remove = panel.querySelector<HTMLButtonElement>('#remove-piece')!;
  const size = panel.querySelector<HTMLInputElement>('#piece-size')!;
  const patchWidth = panel.querySelector<HTMLInputElement>('#patch-width')!;
  const patchLength = panel.querySelector<HTMLInputElement>('#patch-length')!;
  patchWidth.title = patchLength.title = `Jedno pole ma ${squarePatch.cellMm} mm boku.`;
  patchWidth.max = patchLength.max = String(squarePatch.maxCells);
  const length = panel.querySelector<HTMLInputElement>('#piece-length')!;
  const reliefHeight = panel.querySelector<HTMLInputElement>('#piece-relief-height')!;
  const reliefHeightLabel = panel.querySelector<HTMLElement>('#piece-relief-height-label')!;
  const railCount = panel.querySelector<HTMLInputElement>('#piece-rail-count')!;
  const railWidth = panel.querySelector<HTMLInputElement>('#piece-rail-width')!;
  const railShape = panel.querySelector<HTMLSelectElement>('#piece-rail-shape')!;
  const railGap = panel.querySelector<HTMLInputElement>('#piece-rail-gap')!;
  const groupSize = panel.querySelector<HTMLElement>('#piece-group-size')!;
  const palette = [...panel.querySelectorAll<HTMLButtonElement>('[data-piece-kind]')];
  const pieces: LayoutPiece[] = [];
  let millimetersPerUnit = 1;
  let width = 100;
  let height = 100;
  let nextId = 0;
  let selected: LayoutPiece | undefined;
  let joint: BoardPoint | undefined;
  let dragging: DragState | undefined;
  let draftCurve: CurvePoint[] | undefined;
  let draftDimensions = defaultDraftDimensions;
  let editingCurve: { pointerId: number; index: number; direction: number; creating?: boolean } | undefined;
  let rotating: { pointerId: number; angle: number; members: RotationMember[]; moved: boolean } | undefined;

  function movingGroup(piece: LayoutPiece) {
    return moveConnected.checked ? connectedPieces(piece, pieces) : [piece];
  }

  function updateCopyButton() {
    const count = selected ? movingGroup(selected).length : 0;
    copy.disabled = !count || pieces.length + count > pieceLimit;
    copy.title = count > 1 ? 'Kopiuj grupę' : 'Kopiuj element';
  }

  moveConnected.addEventListener('change', updateCopyButton);

  function render() {
    drawing.replaceChildren();
    rotationHandle.style.display = 'none';
    const groupPieces = selected ? connectedPieces(selected, pieces) : [];
    const connected = new Set(groupPieces);
    for (const piece of pieces) {
      const group = document.createElementNS(svgNamespace, 'g');
      group.dataset.piece = String(piece.id);
      group.classList.toggle('selected', piece === selected);
      group.classList.toggle('connected', connected.has(piece));
      group.setAttribute('transform', `translate(${piece.x} ${piece.y}) rotate(${piece.rotation}) scale(${pieceBoardScale(piece, millimetersPerUnit)})`);
      if (piece.kind === 'straight' || piece.kind === 'corner' || piece.kind === 'curve') {
        const hitArea = document.createElementNS(svgNamespace, 'path');
        hitArea.classList.add('piece-hit-area');
        hitArea.setAttribute('d', railPath(piece.kind, 0, piece.length, piece.curve));
        hitArea.setAttribute('stroke-width', String(pieceHitWidth(piece)));
        group.append(hitArea);
      }
      drawPieceShape(group, piece.kind, piece.railCount, piece.length, piece.squareSeed, piece.squareColumns, piece.squareRows, piece.curve, piece.railWidth, piece.railGap);
      drawing.append(group);
      if (piece === selected && piece.kind !== 'circle') {
        const bounds = group.getBBox();
        const scale = pieceBoardScale(piece, millimetersPerUnit);
        const corner = rotatePoint({ x: bounds.x * scale - 7, y: bounds.y * scale - 7 }, piece.rotation);
        const x = Math.max(6 - boardPadding, Math.min(width + boardPadding - 6, piece.x + corner.x));
        const y = Math.max(6 - boardPadding, Math.min(height + boardPadding - 6, piece.y + corner.y));
        rotationHandle.setAttribute('transform', `translate(${x} ${y})`);
        rotationHandle.style.display = '';
      }
    }
    if (selected?.kind === 'curve') {
      const controls = document.createElementNS(svgNamespace, 'g');
      controls.setAttribute('transform', `translate(${selected.x} ${selected.y}) rotate(${selected.rotation})`);
      const { size, curve = defaultCurve } = selected;
      drawCurvePoints(controls, curve, size);
      drawing.append(controls);
    }
    if (draftCurve) {
      const draft = document.createElementNS(svgNamespace, 'g');
      draft.classList.add('draft-curve');
      const piece = draftPiece();
      if (piece) {
        const rails = document.createElementNS(svgNamespace, 'g');
        rails.setAttribute('transform', `translate(${piece.x} ${piece.y}) scale(${piece.size})`);
        drawPieceShape(rails, 'curve', piece.railCount, undefined, undefined, undefined, undefined, piece.curve, piece.railWidth, piece.railGap);
        draft.append(rails);
      }
      drawCurvePoints(draft, draftCurve);
      drawing.append(draft);
    }
    curveActions.hidden = !draftCurve;
    finishCurve.disabled = (draftCurve?.length ?? 0) < 2;
    board.classList.toggle('drawing-curve', Boolean(draftCurve));
    marker.style.display = joint ? '' : 'none';
    if (joint) {
      marker.setAttribute('cx', String(joint.x));
      marker.setAttribute('cy', String(joint.y));
    }
    const edited = draftCurve ? draftDimensions : selected;
    remove.disabled = !selected;
    reliefHeight.disabled = !edited;
    size.disabled = selected?.kind !== 'circle';
    railCount.disabled = !draftCurve && selected?.kind !== 'straight' && selected?.kind !== 'corner' && selected?.kind !== 'curve';
    railWidth.disabled = railGap.disabled = railShape.disabled = railCount.disabled;
    railShape.value = edited?.railShape ?? 'pointed';
    reliefHeight.max = railCount.disabled ? '30' : '60';
    const includesCorner = groupPieces.some(piece => piece.kind === 'corner');
    railGap.max = String(edited && includesCorner
      ? cornerRailGapLimit(edited.railCount, edited.railWidth ?? 1)
      : maxRailGapPercent);
    railGap.title = `Maksymalny odstęp dla tego układu: ${railGap.max}%`;
    railWidth.max = String(edited && includesCorner
      ? cornerRailWidthLimit(edited.railCount, edited.railGap ?? 1)
      : maxRailWidthPercent);
    railWidth.title = `Maksymalna szerokość dla tego układu: ${railWidth.max}%`;
    reliefHeightLabel.textContent = railCount.disabled ? 'Wysokość reliefu (mm)' : 'Wysokość pasa (mm)';
    railWidth.value = edited && !railWidth.disabled ? String(Math.round((edited.railWidth ?? 1) * 100)) : '';
    railGap.value = edited && !railGap.disabled ? String(Math.round((edited.railGap ?? 1) * 100)) : '';
    length.disabled = selected?.kind !== 'straight';
    patchWidth.disabled = patchLength.disabled = selected?.kind !== 'squarePatch';
    patchWidth.value = patchWidth.disabled ? '' : String(selected?.squareColumns ?? squarePatch.columns);
    patchLength.value = patchLength.disabled ? '' : String(selected?.squareRows ?? squarePatch.rows);
    length.value = selected?.kind === 'straight' ? String(Math.round((selected.length ?? 1) * 100)) : '';
    size.value = selected && !size.disabled ? String(Math.round(selected.size * 100)) : '';
    reliefHeight.value = edited ? String(edited.reliefHeight) : '';
    railCount.value = edited && !railCount.disabled ? String(edited.railCount) : '';
    groupSize.textContent = groupPieces.length > 1 ? `Elementy w połączonej grupie: ${groupPieces.length}` : '';
    updateCopyButton();
    for (const button of palette) button.disabled = pieces.length >= pieceLimit;
  }

  function drawCurvePoints(group: SVGGElement, points: readonly CurvePoint[], scale = 1) {
    function handle(x: number, y: number, index: number, direction: number) {
      const circle = document.createElementNS(svgNamespace, 'circle');
      circle.classList.add(direction ? 'curve-tangent' : 'curve-point');
      circle.dataset.curvePoint = String(index);
      circle.dataset.direction = String(direction);
      circle.setAttribute('cx', String(x * scale));
      circle.setAttribute('cy', String(y * scale));
      circle.setAttribute('r', direction ? '1.8' : '2.5');
      group.append(circle);
    }

    points.forEach(({ x, y, tangent }, index) => {
      if (tangent) {
        const { x: dx, y: dy } = tangent;
        const line = document.createElementNS(svgNamespace, 'path');
        line.classList.add('curve-guide');
        line.setAttribute('d', `M ${(x - dx) * scale} ${(y - dy) * scale} L ${(x + dx) * scale} ${(y + dy) * scale}`);
        group.append(line);
        handle(x - dx, y - dy, index, -1);
        handle(x + dx, y + dy, index, 1);
      }
      handle(x, y, index, 0);
    });
  }

  function startCurve(first?: BoardPoint) {
    if (pieces.length >= pieceLimit) return;
    if (!draftCurve) {
      selected = undefined;
      joint = undefined;
      draftDimensions = defaultDraftDimensions;
      draftCurve = first ? [first] : [];
      render();
      onChange();
    }
    board.focus({ preventScroll: true });
  }

  function draftPiece(): LayoutPiece | undefined {
    if (!draftCurve || draftCurve.length < 2) return;
    const bounds = draftCurve.reduce((box, point) => ({
      left: Math.min(box.left, point.x), right: Math.max(box.right, point.x),
      top: Math.min(box.top, point.y), bottom: Math.max(box.bottom, point.y),
    }), { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
    const x = (bounds.left + bounds.right) / 2;
    const y = (bounds.top + bounds.bottom) / 2;
    const { size } = draftDimensions;
    return {
      ...draftDimensions, id: nextId, kind: 'curve', rotation: 0, x, y,
      curve: draftCurve.map(p => ({
        x: (p.x - x) / size, y: (p.y - y) / size,
        tangent: p.tangent && { x: p.tangent.x / size, y: p.tangent.y / size },
      })),
    };
  }

  function completeCurve() {
    const piece = draftPiece();
    if (!piece) return;
    draftCurve = undefined;
    nextId++;
    selected = piece;
    pieces.push(piece);
    render();
    onChange();
  }

  function discardCurve() {
    draftCurve = undefined;
    render();
    onChange();
  }

  finishCurve.addEventListener('click', completeCurve);
  cancelCurve.addEventListener('click', discardCurve);
  board.addEventListener('keydown', (event) => {
    if (!draftCurve || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    if (event.key === 'Enter') completeCurve();
    else discardCurve();
  });

  function boardPoint(event: MouseEvent): BoardPoint {
    const matrix = board.getScreenCTM()!;
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  }

  function gridCoordinate(value: number, center: number, minimum: number, maximum: number) {
    const low = Math.ceil((minimum - center) / gridStep);
    const high = Math.floor((maximum - center) / gridStep);
    if (!snapGrid.checked || low > high) return Math.max(minimum, Math.min(maximum, value));
    const step = Math.max(low, Math.min(high, Math.round((value - center) / gridStep)));
    return center + step * gridStep;
  }

  function updateGrid() {
    grid.style.display = snapGrid.checked ? '' : 'none';
    gridPattern.setAttribute('x', String(width / 2));
    gridPattern.setAttribute('y', String(height / 2));
    gridPattern.setAttribute('width', String(gridStep));
    gridPattern.setAttribute('height', String(gridStep));
    gridLine.setAttribute('d', `M ${gridStep} 0 H 0 V ${gridStep}`);
    grid.setAttribute('x', String(-boardPadding));
    grid.setAttribute('y', String(-boardPadding));
    grid.setAttribute('width', String(width + 2 * boardPadding));
    grid.setAttribute('height', String(height + 2 * boardPadding));
  }

  snapGrid.addEventListener('change', updateGrid);

  function move(piece: LayoutPiece, point: BoardPoint) {
    piece.x = Math.max(-moveMargin, Math.min(width + moveMargin, point.x));
    piece.y = Math.max(-moveMargin, Math.min(height + moveMargin, point.y));
    const snap = snapPiece(piece, pieces, width, height, moveMargin);
    joint = snap?.joint;
    if (snap) {
      Object.assign(piece, snap.point, snap.dimensions);
    } else if (snapGrid.checked) {
      piece.x = gridCoordinate(piece.x, width / 2, -moveMargin, width + moveMargin);
      piece.y = gridCoordinate(piece.y, height / 2, -moveMargin, height + moveMargin);
    }
    render();
    onChange();
  }

  function add(kind: PieceKind, point: BoardPoint) {
    if (pieces.length >= pieceLimit) return;
    selected = { id: nextId++, kind, rotation: 0, size: 1.25, railCount: defaultRailCount, reliefHeight: defaultPieceHeight, ...point };
    if (kind === 'squarePatch') selected.squareSeed = crypto.getRandomValues(new Uint32Array(1))[0];
    pieces.push(selected);
    move(selected, point);
  }

  for (const button of palette) {
    const kind = button.dataset.pieceKind as PieceKind;
    const icon = document.createElementNS(svgNamespace, 'svg');
    icon.setAttribute('viewBox', kind === 'curve' ? '-27 -27 54 54' : '-20 -20 40 40');
    icon.setAttribute('aria-hidden', 'true');
    drawPieceShape(icon, kind, defaultRailCount);
    button.append(icon);
    button.addEventListener('click', () => {
      if (kind === 'curve') {
        startCurve();
        return;
      }
      draftCurve = undefined;
      const offset = (pieces.length % 5) * 4;
      add(kind, { x: width / 2 + offset, y: height / 2 + offset });
    });
    button.addEventListener('dragstart', (event) => {
      event.dataTransfer?.setData('application/x-led-piece', kind);
    });
  }

  board.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types.includes('application/x-led-piece')) event.preventDefault();
  });
  board.addEventListener('drop', (event) => {
    const kind = event.dataTransfer?.getData('application/x-led-piece');
    if (!kind || !palette.some(button => button.dataset.pieceKind === kind)) return;
    event.preventDefault();
    if (kind === 'curve') startCurve(boardPoint(event));
    else {
      draftCurve = undefined;
      add(kind as PieceKind, boardPoint(event));
    }
  });

  function pointerAngle(point: BoardPoint, piece: LayoutPiece) {
    return Math.atan2(point.y - piece.y, point.x - piece.x) * 180 / Math.PI;
  }

  function rotationMembers(anchor: LayoutPiece): RotationMember[] {
    return movingGroup(anchor).map(piece => ({
      piece,
      offset: { x: piece.x - anchor.x, y: piece.y - anchor.y },
      rotation: piece.rotation,
    }));
  }

  function updateRotation(delta: number, members: RotationMember[]) {
    const anchor = members[0].piece;
    const rotation = ((members[0].rotation + delta) % 360 + 360) % 360;
    if (rotation === anchor.rotation) return;
    const { x, y } = anchor;
    for (const member of members) {
      const offset = rotatePoint(member.offset, delta);
      member.piece.x = x + offset.x;
      member.piece.y = y + offset.y;
      member.piece.rotation = ((member.rotation + delta) % 360 + 360) % 360;
    }
    joint = undefined;
    render();
    onChange();
  }

  rotationHandle.addEventListener('keydown', (event) => {
    if (!selected || !['Enter', ' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    updateRotation(event.key === 'ArrowLeft' ? -30 : 30, rotationMembers(selected));
  });

  board.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || dragging || rotating || editingCurve) return;
    const handle = (event.target as Element).closest<SVGCircleElement>('[data-curve-point]');
    if ((draftCurve || selected?.kind === 'curve') && handle) {
      event.preventDefault();
      editingCurve = {
        pointerId: event.pointerId, index: Number(handle.dataset.curvePoint),
        direction: Number(handle.dataset.direction),
      };
      board.setPointerCapture(event.pointerId);
      return;
    }
    if (draftCurve) {
      const point = boardPoint(event);
      const x = gridCoordinate(point.x, width / 2, -moveMargin, width + moveMargin);
      const y = gridCoordinate(point.y, height / 2, -moveMargin, height + moveMargin);
      const last = draftCurve.at(-1);
      if (!last || Math.hypot(x - last.x, y - last.y) > 0.1) {
        draftCurve.push({ x, y });
        onChange();
        editingCurve = { pointerId: event.pointerId, index: draftCurve.length - 1, direction: 1, creating: true };
        board.setPointerCapture(event.pointerId);
      }
      render();
      board.focus({ preventScroll: true });
      return;
    }
    if (selected && rotationHandle.contains(event.target as Node)) {
      event.preventDefault();
      rotating = {
        pointerId: event.pointerId, angle: pointerAngle(boardPoint(event), selected),
        members: rotationMembers(selected), moved: false,
      };
      board.setPointerCapture(event.pointerId);
      return;
    }
    const target = (event.target as Element).closest<SVGGElement>('[data-piece]');
    selected = pieces.find(piece => String(piece.id) === target?.dataset.piece);
    joint = undefined;
    if (selected) {
      const point = boardPoint(event);
      const group = movingGroup(selected)
        .map(piece => ({ piece, origin: { x: piece.x, y: piece.y } }));
      dragging = {
        pointerId: event.pointerId,
        offset: { x: point.x - selected.x, y: point.y - selected.y },
        dimensions: { size: selected.size, railCount: selected.railCount, reliefHeight: selected.reliefHeight, railWidth: selected.railWidth, railGap: selected.railGap, railShape: selected.railShape },
        group,
        minDelta: {
          x: Math.min(0, -moveMargin - Math.min(...group.map(({ origin }) => origin.x))),
          y: Math.min(0, -moveMargin - Math.min(...group.map(({ origin }) => origin.y))),
        },
        maxDelta: {
          x: Math.max(0, width + moveMargin - Math.max(...group.map(({ origin }) => origin.x))),
          y: Math.max(0, height + moveMargin - Math.max(...group.map(({ origin }) => origin.y))),
        },
      };
      board.setPointerCapture(event.pointerId);
    }
    render();
  });
  board.addEventListener('pointermove', (event) => {
    if (editingCurve?.pointerId === event.pointerId) {
      const curvePiece = selected?.kind === 'curve' ? selected : undefined;
      const source = draftCurve ?? curvePiece?.curve ?? defaultCurve;
      const point = boardPoint(event);
      const { index, direction, creating } = editingCurve;
      const current = source[index];
      const x = gridCoordinate(point.x, width / 2, -moveMargin, width + moveMargin);
      const y = gridCoordinate(point.y, height / 2, -moveMargin, height + moveMargin);
      const local = curvePiece
        ? rotatePoint({ x: (x - curvePiece.x) / curvePiece.size, y: (y - curvePiece.y) / curvePiece.size }, -curvePiece.rotation)
        : { x, y };
      const offset = { x: local.x - current.x, y: local.y - current.y };
      if (creating && !current.tangent && Math.hypot(offset.x, offset.y) < 1) return;
      const points = [...source];
      points[index] = direction
        ? { ...current, tangent: { x: offset.x * direction, y: offset.y * direction } }
        : { ...current, ...local };
      if (draftCurve) {
        draftCurve = points;
      } else if (curvePiece) {
        curvePiece.curve = points;
      }
      render();
      onChange();
      return;
    }
    if (selected && rotating?.pointerId === event.pointerId) {
      const angle = pointerAngle(boardPoint(event), selected) - rotating.angle;
      const steps = Math.round(angle / 30);
      if (steps % 12) rotating.moved = true;
      updateRotation(steps * 30, rotating.members);
      return;
    }
    if (!selected || dragging?.pointerId !== event.pointerId) return;
    const point = boardPoint(event);
    const destination = { x: point.x - dragging.offset.x, y: point.y - dragging.offset.y };
    if (dragging.group.length === 1) {
      Object.assign(selected, dragging.dimensions);
      move(selected, destination);
      return;
    }

    const anchor = dragging.group[0].origin;
    const dx = gridCoordinate(destination.x, width / 2, anchor.x + dragging.minDelta.x, anchor.x + dragging.maxDelta.x) - anchor.x;
    const dy = gridCoordinate(destination.y, height / 2, anchor.y + dragging.minDelta.y, anchor.y + dragging.maxDelta.y) - anchor.y;
    for (const { piece, origin } of dragging.group) {
      piece.x = origin.x + dx;
      piece.y = origin.y + dy;
    }
    render();
    onChange();
  });
  board.addEventListener('pointerup', (event) => {
    if (selected && rotating?.pointerId === event.pointerId && !rotating.moved) {
      updateRotation(30, rotating.members);
    }
  });
  board.addEventListener('lostpointercapture', (event) => {
    if (dragging?.pointerId === event.pointerId) dragging = undefined;
    if (rotating?.pointerId === event.pointerId) rotating = undefined;
    if (editingCurve?.pointerId === event.pointerId) editingCurve = undefined;
  });

  function updateDimensions() {
    if (!selected && !draftCurve) return;
    if (!size.checkValidity() || !railCount.checkValidity() || !reliefHeight.checkValidity() || !railWidth.checkValidity() || !railGap.checkValidity()) {
      render();
      return;
    }
    if (draftCurve) {
      draftDimensions = {
        ...draftDimensions,
        railCount: railCount.valueAsNumber, reliefHeight: reliefHeight.valueAsNumber,
        railWidth: railWidth.valueAsNumber / 100, railGap: railGap.valueAsNumber / 100,
        railShape: railShape.value as RailShape,
      };
      render();
      onChange();
      return;
    }
    if (!selected) return;
    const newSize = size.disabled ? selected.size : size.valueAsNumber / 100;
    const newRailCount = railCount.disabled ? selected.railCount : railCount.valueAsNumber;
    const group = connectedPieces(selected, pieces);
    const widthLimit = group.some(piece => piece.kind === 'corner')
      ? cornerRailWidthLimit(newRailCount, railGap.valueAsNumber / 100)
      : maxRailWidthPercent;
    const factor = newSize / selected.size;
    const anchor = { x: selected.x, y: selected.y };
    for (const piece of group) {
      piece.x = anchor.x + (piece.x - anchor.x) * factor;
      piece.y = anchor.y + (piece.y - anchor.y) * factor;
      piece.size = newSize;
      piece.railCount = newRailCount;
      piece.reliefHeight = reliefHeight.valueAsNumber;
      if (!railWidth.disabled) {
        piece.railWidth = Math.min(railWidth.valueAsNumber, widthLimit) / 100;
        piece.railGap = railGap.valueAsNumber / 100;
        piece.railShape = railShape.value as RailShape;
      }
    }
    joint = undefined;
    render();
    onChange();
  }

  function updatePatchDimensions() {
    if (selected?.kind !== 'squarePatch') return;
    if (patchWidth.checkValidity() && patchLength.checkValidity()) {
      selected.squareColumns = patchWidth.valueAsNumber;
      selected.squareRows = patchLength.valueAsNumber;
      onChange();
    }
    render();
  }

  patchWidth.addEventListener('change', updatePatchDimensions);
  patchLength.addEventListener('change', updatePatchDimensions);

  length.addEventListener('change', () => {
    if (selected?.kind !== 'straight') return;
    if (length.checkValidity()) {
      resizeStraightPiece(selected, length.valueAsNumber / 100, pieces);
      joint = undefined;
      onChange();
    }
    render();
  });
  size.addEventListener('change', updateDimensions);
  railCount.addEventListener('change', updateDimensions);
  railWidth.addEventListener('change', updateDimensions);
  railGap.addEventListener('change', updateDimensions);
  railShape.addEventListener('change', updateDimensions);
  reliefHeight.addEventListener('change', updateDimensions);

  copy.addEventListener('click', () => {
    if (!selected) return;
    const group = movingGroup(selected);
    if (pieces.length + group.length > pieceLimit) return;
    const centerX = group.reduce((sum, piece) => sum + piece.x, 0) / group.length;
    const centerY = group.reduce((sum, piece) => sum + piece.y, 0) / group.length;
    const shiftX = centerX > width / 2 ? -10 : 10;
    const shiftY = centerY > height / 2 ? -10 : 10;
    const copies = group.map(piece => ({
      ...piece, id: nextId++, x: piece.x + shiftX, y: piece.y + shiftY,
    }));
    pieces.push(...copies);
    selected = copies[0];
    joint = undefined;
    render();
    onChange();
  });

  remove.addEventListener('click', () => {
    if (!selected) return;
    pieces.splice(pieces.indexOf(selected), 1);
    selected = undefined;
    joint = undefined;
    render();
    onChange();
  });

  function setSize(imageWidth: number, imageHeight: number) {
    const scale = boardScale(imageWidth, imageHeight);
    const nextWidth = imageWidth / scale;
    const nextHeight = imageHeight / scale;
    if (width === nextWidth && height === nextHeight && millimetersPerUnit === scale) return;
    millimetersPerUnit = scale;
    joint = undefined;
    width = nextWidth;
    height = nextHeight;
    const paddedWidth = width + 2 * boardPadding;
    const paddedHeight = height + 2 * boardPadding;
    board.setAttribute('viewBox', `${-boardPadding} ${-boardPadding} ${paddedWidth} ${paddedHeight}`);
    board.style.aspectRatio = `${paddedWidth} / ${paddedHeight}`;
    boundary.setAttribute('width', String(width));
    boundary.setAttribute('height', String(height));
    updateGrid();
    render();
  }

  updateGrid();
  render();
  return {
    setSize,
    get isDrawingCurve() { return draftCurve !== undefined; },
    get previewPieces() {
      const draft = draftPiece();
      return draft ? [...pieces, draft] : pieces;
    },
  };
}
