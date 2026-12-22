import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { RoadNetwork } from '../world/roadTypes';
import { useAppStore } from '../state/appStore';
import { getMinimapPose } from './minimapPose';
import { getRaceMarks } from './minimapRaceMarks';
import { getMinimapNavigation, routeSegmentDrawable, unwrapRoute } from './minimapNavigation';
import {
  buildMinimapModel,
  MINIMAP_PIXELS_PER_METER,
  staticLayerSize,
  staticTileDraws,
  toStaticPixels,
  wrappedViewPixels,
  type MinimapBounds,
  type MinimapModel,
} from './minimapModel';
import {
  clampMinimapOrigin,
  clampMinimapSize,
  defaultMinimapOrigin,
  MINIMAP_DEFAULT_SIZE_PX,
  touchMinimapPlacement,
  MINIMAP_SIZE_STEP_PX,
  resizedSize,
  type MinimapOrigin,
} from './minimapView';

/*
 * City minimap. The static map (districts, streets, junctions, landmarks, the pond, the tunnel) covers the whole populated
 * map and is drawn once into an offscreen canvas. Each frame the view is centred on the player: the static canvas is
 * blitted with an offset, and the marker and race marks are drawn relative to the centre. No DOM or React work per frame.
 * Cleaned up on unmount.
 *
 * The panel can be moved (drag it) and resized (drag its corner, or use + and −). A bigger panel shows more of the map at
 * the same scale. Its position and size are kept only while the page is open. A press on the panel without a drag (a tap)
 * opens the full map: the whole city, fitted to the screen, with the player's marker. It closes with ×, a press on the map
 * or outside it, or Escape. While it is open the game is paused, and it resumes as it was when the full map closes.
 */

const COLOURS = {
  background: '#11151b',
  street: '#5d636c',
  highway: '#c9a24a',
  junction: '#6b717a',
  marker: '#ff5a4e',
  race: '#ffd166',
  route: '#29d3ff',
  garage: '#ffb000',
  label: '#e9edf2',
  water: '#2f7fb8',
  bank: '#7d6b4a',
  tunnelCore: '#1b1f26',
  tunnelEdge: '#ff9f1c',
};

/** A map projection: a world point to pixels from the top-left of the map being drawn. */
type Project = (x: number, z: number) => { px: number; py: number };

/** Base label size, device pixels. The full map enlarges labels when it is drawn small. */
const LABEL_BASE_PX = 10;

/**
 * Draws the static map. `scale` multiplies every coordinate (the full map draws at a bigger or smaller size than the
 * panel). `labelZoom` multiplies the label sizes and the landmark dots, so labels stay readable when the map is small.
 * The panel uses scale 1 and labelZoom 1.
 */
function drawStatic(model: MinimapModel, ctx: CanvasRenderingContext2D, staticWidth: number, staticHeight: number, scale: number, labelZoom: number): void {
  const bounds = model.bounds;
  const at = (x: number, z: number) => {
    const p = toStaticPixels(bounds, x, z);
    return { px: p.px * scale, py: p.py * scale };
  };
  ctx.fillStyle = COLOURS.background;
  ctx.fillRect(0, 0, staticWidth, staticHeight);

  ctx.globalAlpha = 0.28;
  for (const district of model.districts) {
    const a = at(district.x0, district.z1);
    const b = at(district.x1, district.z0);
    ctx.fillStyle = district.tint;
    ctx.fillRect(a.px, a.py, b.px - a.px, b.py - a.py);
  }
  ctx.globalAlpha = 1;

  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  for (const street of model.streets) {
    ctx.strokeStyle = street.highway ? COLOURS.highway : COLOURS.street;
    ctx.lineWidth = Math.max(1, street.widthMeters * MINIMAP_PIXELS_PER_METER * scale);
    ctx.beginPath();
    street.points.forEach((point, index) => {
      const p = at(point.x, point.z);
      if (index === 0) ctx.moveTo(p.px, p.py);
      else ctx.lineTo(p.px, p.py);
    });
    ctx.stroke();
  }

  ctx.fillStyle = COLOURS.junction;
  for (const junction of model.junctions) {
    const a = at(junction.centre.x - junction.halfSizeMeters, junction.centre.z + junction.halfSizeMeters);
    const side = junction.halfSizeMeters * 2 * MINIMAP_PIXELS_PER_METER * scale;
    ctx.fillRect(a.px, a.py, side, side);
  }

  drawPond(ctx, model, at, scale);
  drawTunnels(ctx, model, at, scale);

  ctx.font = `${Math.round(LABEL_BASE_PX * labelZoom)}px system-ui, sans-serif`;
  ctx.fillStyle = COLOURS.label;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (const landmark of model.landmarks) {
    const p = at(landmark.x, landmark.z);
    ctx.beginPath();
    ctx.arc(p.px, p.py, 3 * labelZoom, 0, Math.PI * 2);
    ctx.fill();
    // Labels are drawn on the static layer, so they keep their place on the map. Right-side labels flip left.
    const width = ctx.measureText(landmark.label).width;
    const flip = p.px + 5 * labelZoom + width > staticWidth;
    ctx.textAlign = flip ? 'right' : 'left';
    ctx.fillText(landmark.label, flip ? p.px - 5 * labelZoom : p.px + 5 * labelZoom, p.py);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = COLOURS.label;
  for (const tunnel of model.tunnels) {
    const a = at(tunnel.x0, tunnel.z);
    const b = at(tunnel.x1, tunnel.z);
    ctx.fillText('Tunnel', (a.px + b.px) / 2 - 16 * labelZoom, a.py - tunnel.radiusM * MINIMAP_PIXELS_PER_METER * scale - 6 * labelZoom);
  }
  for (const pond of model.ponds) {
    const pondAt = at(pond.centre.x, pond.centre.z);
    ctx.fillText('Pond', pondAt.px + pond.rimRadiusM * MINIMAP_PIXELS_PER_METER * scale + 4 * labelZoom, pondAt.py);
  }
}

type PointFn = (x: number, z: number) => { px: number; py: number };

/** The ponds: each a sunk basin, drawn as its bank (the rim) with the water inside it. */
function drawPond(ctx: CanvasRenderingContext2D, model: MinimapModel, at: PointFn, scale: number): void {
  for (const pond of model.ponds) {
    const c = at(pond.centre.x, pond.centre.z);
    ctx.fillStyle = COLOURS.bank;
    ctx.beginPath();
    ctx.arc(c.px, c.py, pond.rimRadiusM * MINIMAP_PIXELS_PER_METER * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLOURS.water;
    ctx.beginPath();
    ctx.arc(c.px, c.py, pond.waterRadiusM * MINIMAP_PIXELS_PER_METER * scale, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** The tunnel: a bore along the highway, drawn dark with a bright edge so it stands out from the road above it. */
function drawTunnels(ctx: CanvasRenderingContext2D, model: MinimapModel, at: PointFn, scale: number): void {
  ctx.lineCap = 'butt';
  for (const tunnel of model.tunnels) {
    const a = at(tunnel.x0, tunnel.z);
    const b = at(tunnel.x1, tunnel.z);
    const width = Math.max(3 * scale, tunnel.radiusM * 2 * MINIMAP_PIXELS_PER_METER * scale);
    ctx.strokeStyle = COLOURS.tunnelEdge;
    ctx.lineWidth = width + 2 * scale;
    ctx.beginPath();
    ctx.moveTo(a.px, a.py);
    ctx.lineTo(b.px, b.py);
    ctx.stroke();
    ctx.strokeStyle = COLOURS.tunnelCore;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

/** The player's marker: an arrow at (px, py), pointing along the heading. `size` scales it. */
function drawMarker(ctx: CanvasRenderingContext2D, px: number, py: number, yaw: number, size: number): void {
  // Heading 0 is +Z, which is up on the map. Screen y grows downward, so the forward vector is (sin, -cos).
  const fx = Math.sin(yaw);
  const fy = -Math.cos(yaw);
  const tip = { x: px + fx * 8 * size, y: py + fy * 8 * size };
  const left = { x: px - fy * 4.5 * size - fx * 4 * size, y: py + fx * 4.5 * size - fy * 4 * size };
  const right = { x: px + fy * 4.5 * size - fx * 4 * size, y: py - fx * 4.5 * size - fy * 4 * size };
  ctx.fillStyle = COLOURS.marker;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(left.x, left.y);
  ctx.lineTo(right.x, right.y);
  ctx.closePath();
  ctx.fill();
}

/*
 * Race marks: a ring for each event marker that is not in progress, and a diamond for the next gate. Both are drawn
 * from the same per-frame pass and read plain values, so they cost no allocation.
 */
function drawRaceMarks(ctx: CanvasRenderingContext2D, project: Project): void {
  const marks = getRaceMarks();
  ctx.lineWidth = 2;
  ctx.strokeStyle = COLOURS.race;
  marks.eventMarkers.forEach((marker, index) => {
    // A locked or retired race is not on the map. The race in progress is not drawn either (its gate is).
    if (index === marks.hiddenEventIndex || marks.eventVisible[index] === false) return;
    const p = project(marker.x, marker.z);
    ctx.beginPath();
    ctx.arc(p.px, p.py, 5, 0, Math.PI * 2);
    ctx.stroke();
  });
  const gate = marks.nextGate;
  if (gate) {
    const p = project(gate.x, gate.z);
    ctx.fillStyle = COLOURS.race;
    ctx.beginPath();
    ctx.moveTo(p.px, p.py - 6);
    ctx.lineTo(p.px + 6, p.py);
    ctx.lineTo(p.px, p.py + 6);
    ctx.lineTo(p.px - 6, p.py);
    ctx.closePath();
    ctx.fill();
  }
}

/*
 * Navigation: the route as a line, and the garage entrance as a ring. A segment that would cross the view (on a loop,
 * the far side of the map) is not drawn, so the line never spans the whole map.
 */
function drawNavigation(ctx: CanvasRenderingContext2D, project: Project, sizePx: number): void {
  const nav = getMinimapNavigation();
  const route = nav.route;
  if (route !== null && route.points.length > 1) {
    ctx.strokeStyle = COLOURS.route;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let previous: { px: number; py: number } | null = null;
    for (const point of route.points) {
      const p = project(point.x, point.z);
      if (previous !== null && routeSegmentDrawable(previous.px, previous.py, p.px, p.py, sizePx)) {
        ctx.lineTo(p.px, p.py);
      } else {
        ctx.moveTo(p.px, p.py);
      }
      previous = p;
    }
    ctx.stroke();
  }
  drawGarage(ctx, project);
}

/** The garage entrance as a ring, when the world has one. */
function drawGarage(ctx: CanvasRenderingContext2D, project: Project): void {
  const garage = getMinimapNavigation().garage;
  if (garage === null) return;
  const p = project(garage.x, garage.z);
  ctx.strokeStyle = COLOURS.garage;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(p.px, p.py, 6, 0, Math.PI * 2);
  ctx.stroke();
}

/**
 * The full map's route. On a loop the map shows one period, so the route is unwrapped (continuous across the seam) and
 * drawn at the map's offsets of one period either way. The copy that runs off one edge is the copy that enters at the
 * other, so the line is never cut at the map edge. A finite world has one copy.
 */
function drawFullMapRoute(
  ctx: CanvasRenderingContext2D,
  route: { readonly points: ReadonlyArray<{ x: number; z: number }> },
  bounds: MinimapBounds,
  period: number | null,
  scale: number,
  layerPx: { width: number; height: number },
): void {
  if (route.points.length < 2) return;
  const path = unwrapRoute(route.points, period);
  // Start the path inside one period of the map, so the copies (one period either way) cover all of it.
  let baseX = 0;
  let baseZ = 0;
  const first = path[0];
  if (period !== null && first) {
    baseX = Math.floor((first.x - bounds.minX) / period) * period;
    baseZ = Math.floor((first.z - bounds.minZ) / period) * period;
  }
  const offsets = period === null ? [[0, 0]] : [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
  ctx.strokeStyle = COLOURS.route;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  for (const [ox = 0, oz = 0] of offsets) {
    ctx.beginPath();
    path.forEach((point, i) => {
      const p = toStaticPixels(bounds, point.x - baseX, point.z - baseZ);
      const px = p.px * scale + ox * layerPx.width * scale;
      const py = p.py * scale + oz * layerPx.height * scale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }
}

/** Wraps a coordinate into [min, min + period). On a loop, every point has an image in the static map. */
function wrapInto(value: number, min: number, period: number): number {
  return min + ((((value - min) % period) + period) % period);
}

/** Projection for the full map: the whole static layer, scaled to `scale` CSS pixels per map pixel. */
function fullMapProjector(bounds: MinimapBounds, period: number | null, scale: number): Project {
  return (x, z) => {
    const wx = period === null ? x : wrapInto(x, bounds.minX, period);
    const wz = period === null ? z : wrapInto(z, bounds.minZ, period);
    const p = toStaticPixels(bounds, wx, wz);
    return { px: p.px * scale, py: p.py * scale };
  };
}

const FULL_MAP_MARGIN_PX = 16;
/** Height of the full map's title bar and its hint line, with the panel's border. */
const FULL_MAP_CHROME_PX = 40 + 28 + 2;
const FULL_MAP_MAX_SCALE = 2;

/**
 * The whole city, fitted to the window, with the player's marker and the race and navigation marks. Drawn every frame
 * from the same pose the panel uses. Closes with ×, a press on the map or outside the panel, or Escape.
 */
function FullMap({ network, onClose }: { network: RoadNetwork; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const model = buildMinimapModel(network);
    const { width: layerW, height: layerH } = staticLayerSize(model.bounds);
    const availW = window.innerWidth - FULL_MAP_MARGIN_PX * 2;
    const availH = window.innerHeight - FULL_MAP_CHROME_PX - FULL_MAP_MARGIN_PX * 2;
    const scale = Math.max(0.05, Math.min(FULL_MAP_MAX_SCALE, availW / layerW, availH / layerH));
    const cssW = Math.round(layerW * scale);
    const cssH = Math.round(layerH * scale);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    // The static layer, drawn once at the device size of the full map. Labels grow when the map is drawn small.
    const staticCanvas = document.createElement('canvas');
    staticCanvas.width = Math.round(cssW * dpr);
    staticCanvas.height = Math.round(cssH * dpr);
    const staticCtx = staticCanvas.getContext('2d');
    if (staticCtx) drawStatic(model, staticCtx, staticCanvas.width, staticCanvas.height, scale * dpr, dpr * Math.min(2, Math.max(1, 1 / scale)));

    const period = network.periodMeters ?? null;
    const project = fullMapProjector(model.bounds, period, scale);
    const markerSize = Math.min(1.6, Math.max(1, 1 / scale));
    let frame = 0;
    const draw = () => {
      const pose = getMinimapPose();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = COLOURS.background;
      ctx.fillRect(0, 0, cssW, cssH);
      ctx.drawImage(staticCanvas, 0, 0, cssW, cssH);
      const nav = getMinimapNavigation();
      if (nav.route !== null) drawFullMapRoute(ctx, nav.route, model.bounds, period, scale, { width: layerW, height: layerH });
      drawGarage(ctx, project);
      drawRaceMarks(ctx, project);
      const p = project(pose.x, pose.z);
      drawMarker(ctx, p.px, p.py, pose.yaw, markerSize);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      staticCanvas.width = 0;
      staticCanvas.height = 0;
    };
  }, [network]);

  useEffect(() => {
    // Capture phase, so Escape closes the map and does not also toggle the pause.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div
      className="full-map"
      role="dialog"
      aria-modal="true"
      aria-label="Full city map"
      onPointerDown={(event) => {
        // A press on the dimmed backdrop (not on the panel) closes the map.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="full-map-panel">
        <div className="full-map-bar">
          <span>Whole city</span>
          <button
            type="button"
            className="full-map-close"
            aria-label="Close the full map"
            title="Close the full map"
            onPointerDown={(event) => {
              event.preventDefault();
              onClose();
            }}
            onClick={(event) => {
              // A keyboard activation (Enter or Space) has detail 0. A pointer press is handled on pointer down.
              if (event.detail === 0) onClose();
            }}
          >
            ×
          </button>
        </div>
        <canvas
          ref={canvasRef}
          className="full-map-canvas"
          aria-label="Whole city map. Press to close."
          onPointerDown={(event) => {
            event.preventDefault();
            onClose();
          }}
        />
        <div className="full-map-hint">Tap the map, × or Esc to close</div>
      </div>
    </div>
  );
}

export interface MinimapProps {
  network: RoadNetwork;
}

type DragMode = 'move' | 'resize';

/** Pixels a press may move before it counts as a drag. Less than this, the press is a tap and opens the full map. */
const TAP_SLOP_PX = 6;

interface DragState {
  mode: DragMode;
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  startSize: number;
  moved: boolean;
}

function viewportSize(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** The start placement: the bottom-right corner, or on a touch device the top, clear of the thumb controls. */
function startPlacement(): { sizePx: number; origin: MinimapOrigin } {
  const v = viewportSize();
  if (window.matchMedia('(pointer: coarse)').matches) return touchMinimapPlacement(v.width, v.height);
  return { sizePx: MINIMAP_DEFAULT_SIZE_PX, origin: defaultMinimapOrigin(MINIMAP_DEFAULT_SIZE_PX, v.width, v.height) };
}

export function Minimap({ network }: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [start] = useState(startPlacement);
  const [sizePx, setSizePx] = useState(start.sizePx);
  const [origin, setOrigin] = useState<MinimapOrigin>(start.origin);
  const [expanded, setExpanded] = useState(false);
  // The draw loop reads the size from here, so a drag does not restart the loop.
  const sizeRef = useRef(start.sizePx);
  const dragRef = useRef<DragState | null>(null);

  useEffect(() => {
    sizeRef.current = sizePx;
  }, [sizePx]);

  // Keep the panel on screen when the window is resized.
  useEffect(() => {
    const onResize = () => {
      const v = viewportSize();
      setOrigin((current) => clampMinimapOrigin(current, sizeRef.current, v.width, v.height));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // The full map pauses the game while it is open, and puts the pause back the way it was when it closes.
  useEffect(() => {
    if (!expanded) return undefined;
    const wasPaused = useAppStore.getState().paused;
    useAppStore.setState({ paused: true });
    return () => useAppStore.setState({ paused: wasPaused });
  }, [expanded]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const model = buildMinimapModel(network);
    // Null for a finite city (one copy of the static layer). On the loop the layer repeats every period.
    const period = network.periodMeters ?? null;
    const { width: staticWidth, height: staticHeight } = staticLayerSize(model.bounds);

    // Static layer, drawn once. It covers the whole populated map. It does not depend on the panel size.
    const staticCanvas = document.createElement('canvas');
    staticCanvas.width = staticWidth;
    staticCanvas.height = staticHeight;
    const staticCtx = staticCanvas.getContext('2d');
    if (staticCtx) drawStatic(model, staticCtx, staticWidth, staticHeight, 1, 1);

    let frame = 0;
    const draw = () => {
      const pose = getMinimapPose();
      const size = sizeRef.current;
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = size;
        canvas.height = size;
      }
      ctx.fillStyle = COLOURS.background;
      ctx.fillRect(0, 0, size, size);
      // Centre the view on the player: the static pixel under the player moves to the centre of the view. On the loop,
      // every copy of the static layer that overlaps the view is drawn, so the view has no edge at the seam.
      for (const tile of staticTileDraws(model.bounds, period, pose.x, pose.z, size)) {
        ctx.drawImage(staticCanvas, tile.px, tile.py);
      }
      const project: Project = (x, z) => wrappedViewPixels(x, z, pose.x, pose.z, period, size);
      drawNavigation(ctx, project, size);
      drawRaceMarks(ctx, project);
      drawMarker(ctx, size / 2, size / 2, pose.yaw, 1);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      staticCanvas.width = 0;
      staticCanvas.height = 0;
    };
  }, [network]);

  const beginDrag = (mode: DragMode, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: origin.x,
      originY: origin.y,
      startSize: sizePx,
      moved: false,
    };
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > TAP_SLOP_PX) drag.moved = true;
    const v = viewportSize();
    if (drag.mode === 'move') {
      setOrigin(clampMinimapOrigin({ x: drag.originX + dx, y: drag.originY + dy }, sizeRef.current, v.width, v.height));
    } else {
      const next = resizedSize(drag.startSize, dx, dy);
      sizeRef.current = next;
      setSizePx(next);
      setOrigin((current) => clampMinimapOrigin(current, next, v.width, v.height));
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    // A press on the panel that did not move is a tap: open the full map. (The grip and the buttons never start a move.)
    if (drag.mode === 'move' && !drag.moved && event.type === 'pointerup') setExpanded(true);
  };

  /** Back to the start placement: the bottom-right corner, or the top on a touch device, at its default size. */
  const resetLayout = () => {
    const next = startPlacement();
    sizeRef.current = next.sizePx;
    setSizePx(next.sizePx);
    setOrigin(next.origin);
  };

  const changeSize = (delta: number) => {
    const next = clampMinimapSize(sizeRef.current + delta);
    sizeRef.current = next;
    setSizePx(next);
    const v = viewportSize();
    setOrigin((current) => clampMinimapOrigin(current, next, v.width, v.height));
  };

  const closeFullMap = useCallback(() => setExpanded(false), []);

  const onPanelKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setExpanded(true);
    }
  };

  return (
    <>
      <div
        className="minimap"
        role="button"
        tabIndex={0}
        aria-label="City minimap. Press to open the full map."
        title="Drag to move the map. Tap to open the full map."
        style={{ left: origin.x, top: origin.y, width: sizePx, height: sizePx }}
        onKeyDown={onPanelKey}
        // The whole box drags or opens: press anywhere on it (map, bar, or background). The buttons and the corner grip
        // have their own actions, so a press on them does not start a move.
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('button, .minimap-grip')) return;
          beginDrag('move', event);
        }}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <canvas ref={canvasRef} width={sizePx} height={sizePx} style={{ width: sizePx, height: sizePx }} />
        <div className="minimap-bar">
          <span className="minimap-title">Map</span>
          <span className="minimap-sizers">
            <button type="button" aria-label="Reset map to the bottom-right corner" title="Reset position and size" onClick={resetLayout}>
              ⌂
            </button>
            <button type="button" aria-label="Smaller map" onClick={() => changeSize(-MINIMAP_SIZE_STEP_PX)}>
              −
            </button>
            <button type="button" aria-label="Larger map" onClick={() => changeSize(MINIMAP_SIZE_STEP_PX)}>
              +
            </button>
          </span>
        </div>
        <div
          className="minimap-grip"
          role="presentation"
          aria-label="Resize the minimap"
          title="Drag to resize the map"
          onPointerDown={(event) => {
            event.stopPropagation();
            beginDrag('resize', event);
          }}
        />
      </div>
      {expanded ? createPortal(<FullMap network={network} onClose={closeFullMap} />, document.body) : null}
    </>
  );
}
