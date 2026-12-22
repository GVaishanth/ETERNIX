/*
 * Lights for the tunnel and for the launch lips (visual only; the physics does not read this module).
 *
 * Ceiling lamps: a row of warm panels hung under the arch's crown, every TUNNEL_LAMP_SPACING_METERS along the bore.
 * Red markers: two per lip, at the far end, where a car leaves the ramp. The markers show the take-off edge.
 *
 * Each lamp and marker belongs to the chunk that owns its point, like the walks and supports, so a streamed city draws
 * each one exactly once. The whole-city path uses the same geometry with no chunk filter.
 */
import { WORLD_STREAMING_CONFIG } from '../../config/worldStreamingConfig';
import type { MeshBuffers } from '../roadMeshData';
import { chunkOfPoint } from '../streaming/chunkGrid';
import { NETWORK_PROFILE } from '../roadBuilders';
import { CITY_HIGHWAY_ROW, nodeHeightMeters } from './cityLayout';
import { LAUNCH_LIP_LENGTH_METERS, launchLipHeightMeters, launchLipNode, launchLipSpan, type LaunchLipSide } from './launchLip';
import { addBox, archPoint, finish, tunnelSpan, type Builder } from './tunnelBore';

/** Metres between two ceiling lamps along the tunnel. */
export const TUNNEL_LAMP_SPACING_METERS = 10;
const LAMP_LENGTH_METERS = 1.4;
const LAMP_WIDTH_METERS = 0.6;
const LAMP_THICKNESS_METERS = 0.15;
/** How far a lamp hangs below the crown, metres. */
const LAMP_HANG_METERS = 0.25;
/** The red marker's size, metres, and how far in from the lip's end it stands. */
const MARKER_SIZE_METERS = 0.5;
const MARKER_INSET_METERS = 1;
/** Markers stand this far in from the road's edge, metres. */
const MARKER_EDGE_CLEARANCE_METERS = 0.8;

function owner(x: number, z: number): { kx: number; kz: number } {
  return chunkOfPoint(x, z, WORLD_STREAMING_CONFIG.chunkSizeMeters);
}

/** The ceiling lamps whose position passes keep(x, z). Lamps hang from the crown, inside the bore. */
function buildLamps(keep: (x: number, z: number) => boolean): MeshBuffers | null {
  const b: Builder = { positions: [], normals: [], indices: [] };
  const { x0, x1, zc } = tunnelSpan();
  const crownY = archPoint(Math.PI / 2).y;
  const top = crownY - LAMP_HANG_METERS;
  const count = Math.max(1, Math.floor((x1 - x0) / TUNNEL_LAMP_SPACING_METERS));
  const step = (x1 - x0) / count;
  for (let k = 0; k < count; k += 1) {
    const x = x0 + (k + 0.5) * step;
    if (!keep(x, zc)) continue;
    addBox(b, x - LAMP_LENGTH_METERS / 2, x + LAMP_LENGTH_METERS / 2, top - LAMP_THICKNESS_METERS, top, zc - LAMP_WIDTH_METERS / 2, zc + LAMP_WIDTH_METERS / 2);
  }
  return finish(b);
}

/** The red markers at both lips' far ends whose position passes keep(x, z). */
function buildMarkers(keep: (x: number, z: number) => boolean): MeshBuffers | null {
  const b: Builder = { positions: [], normals: [], indices: [] };
  const { zc } = tunnelSpan();
  const lateral = NETWORK_PROFILE.boundaryHalfWidthMeters - MARKER_EDGE_CLEARANCE_METERS;
  const half = MARKER_SIZE_METERS / 2;
  for (const side of ['west', 'east'] as LaunchLipSide[]) {
    const { far, dir } = launchLipSpan(side, NETWORK_PROFILE.boundaryHalfWidthMeters);
    const x = far - dir * MARKER_INSET_METERS;
    // The marker stands on the lip's road surface at its far end (the same height launchSupport uses there).
    const surface = launchLipHeightMeters(nodeHeightMeters(launchLipNode(side), CITY_HIGHWAY_ROW), LAUNCH_LIP_LENGTH_METERS);
    for (const sign of [-1, 1]) {
      const z = zc + sign * lateral;
      if (!keep(x, z)) continue;
      addBox(b, x - half, x + half, surface, surface + MARKER_SIZE_METERS, z - half, z + half);
    }
  }
  return finish(b);
}

const lampCache = new Map<string, MeshBuffers | null>();
const markerCache = new Map<string, MeshBuffers | null>();

/** The ceiling lamps for canonical chunk (kx, kz). Null when the chunk holds none. */
export function tunnelLampsForChunk(kx: number, kz: number): MeshBuffers | null {
  const key = `${kx},${kz}`;
  if (lampCache.has(key)) return lampCache.get(key) ?? null;
  const built = buildLamps((x, z) => {
    const o = owner(x, z);
    return o.kx === kx && o.kz === kz;
  });
  lampCache.set(key, built);
  return built;
}

/** The red markers for canonical chunk (kx, kz). Null when the chunk holds none. */
export function launchMarkersForChunk(kx: number, kz: number): MeshBuffers | null {
  const key = `${kx},${kz}`;
  if (markerCache.has(key)) return markerCache.get(key) ?? null;
  const built = buildMarkers((x, z) => {
    const o = owner(x, z);
    return o.kx === kx && o.kz === kz;
  });
  markerCache.set(key, built);
  return built;
}

let wholeLamps: MeshBuffers | null | undefined;
let wholeMarkers: MeshBuffers | null | undefined;

/** Every ceiling lamp, for a city that is not streamed. */
export function tunnelLampsWhole(): MeshBuffers | null {
  if (wholeLamps === undefined) wholeLamps = buildLamps(() => true);
  return wholeLamps;
}

/** Every red marker, for a city that is not streamed. */
export function launchMarkersWhole(): MeshBuffers | null {
  if (wholeMarkers === undefined) wholeMarkers = buildMarkers(() => true);
  return wholeMarkers;
}
