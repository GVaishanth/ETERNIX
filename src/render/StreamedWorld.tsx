import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  AlwaysStencilFunc,
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  DoubleSide,
  KeepStencilOp,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ReplaceStencilOp,
  type InstancedMesh,
} from 'three';
import type { CityStreamingSet } from '../world/city/cityChunks';
import type { CityScenery as CityData } from '../world/city/cityScenery';
import type { BlockInstance, MeshBuffers, PreparedRoadInput } from '../world/roadMeshData';
import { roadMeshDataSteps } from '../world/roadMeshData';
import { cancelSlices, enqueueSlices, type SliceSteps } from '../world/sliceQueue';
import type { RoadNetwork } from '../world/roadTypes';
import type { MountedChunk, WorldStreamer } from '../world/streaming/streamer';
import { contentKeyOf, imageOffsetMeters } from '../world/streaming/periodicChunks';
import { parseChunkKey } from '../world/streaming/chunkGrid';
import { hillsideTerrainState, subscribeHillsideTerrain } from '../world/hillsideTerrain';
import { pondMeshesForChunk, type PondMeshes } from '../world/pondPatch';
import { tunnelBoreForChunk, tunnelWalkForChunk } from '../world/city/tunnelBore';
import { TunnelWalkMesh } from './TunnelWalkMesh';
import { TunnelLightMesh } from './TunnelLightMesh';
import { launchMarkersForChunk, tunnelLampsForChunk } from '../world/city/tunnelLights';
import { LaunchSupportMesh } from './LaunchSupportMesh';
import { TunnelPortalMesh } from './TunnelPortalMesh';
import { tunnelPortalForChunk, type TunnelPortalMeshes } from '../world/city/tunnelPortal';
import { launchSupportForChunk, type LaunchSupportMeshes } from '../world/city/launchSupport';
import { JunctionCurbMesh } from './JunctionCurbMesh';
import { junctionCurbsForChunk, type CurbMeshes } from '../world/city/junctionCurbs';
import { POND_HOLE_STENCIL, POND_RIM_RADIUS_M, type PondSite } from '../world/city/pondLayout';
import { hillsideGroundFor, type HillsideGround } from '../world/hillsideGround';
import { CityScenery } from './CityScenery';
import {
  createRoadMaterials,
  postMatrices,
  POST_HEIGHT_METERS,
  POST_SIZE_METERS,
  toBufferGeometry,
  type RoadMaterials,
} from './roadRenderShared';
import { registerAsphalt } from './surfaceRegistry';

/** Ground colour of the hillside terrain. */
const HILLSIDE_COLOUR = '#7d8f5b';
/** The pond's berm, a little greener and lighter than the hillside. */
const POND_BANK_COLOUR = '#8a9a5e';
/** The pond's water: a dark blue, slightly see-through. */
const POND_WATER_COLOUR = '#2f6f9a';
/*
 * The pond's mask. The loop ground is a plane at ground level, and the pond is sunk below it. The mask is a flat disc at
 * the rim that writes the stencil only (no colour, no depth). It is drawn first, so the ground skips the disc and the
 * basin shows through. The disc is in canonical coordinates, drawn in the pond's own chunks, like its bank and water.
 */
const POND_HOLE_RADIUS_M = POND_RIM_RADIUS_M + 0.5;
/** One disc per pond, cached by the pond's block. Each pond has its own rim mask. */
const pondHoleGeometryCache = new Map<string, CircleGeometry>();
function pondHoleGeometry(site: PondSite): CircleGeometry {
  const key = `${site.i},${site.j}`;
  let geometry = pondHoleGeometryCache.get(key);
  if (!geometry) {
    geometry = new CircleGeometry(POND_HOLE_RADIUS_M, 48);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(site.x, 0, site.z);
    pondHoleGeometryCache.set(key, geometry);
  }
  return geometry;
}
let pondHoleMaterialCache: MeshBasicMaterial | null = null;
function pondHoleMaterial(): MeshBasicMaterial {
  if (!pondHoleMaterialCache) {
    pondHoleMaterialCache = new MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
      stencilWrite: true,
      stencilRef: POND_HOLE_STENCIL,
      stencilFunc: AlwaysStencilFunc,
      stencilZPass: ReplaceStencilOp,
      stencilFail: KeepStencilOp,
      stencilZFail: KeepStencilOp,
    });
  }
  return pondHoleMaterialCache;
}

/*
 * Renders the city one chunk at a time. The streamer decides which chunks are mounted. Each mounted chunk builds its own
 * road geometry from the segments it owns, and its scenery when it has full detail. Unmounting a chunk disposes its
 * geometry, and reports the release to the streamer. Materials and the shared box geometries are created once for the
 * whole world and disposed when it unmounts.
 *
 * Gameplay does not read anything here. The road graph, the boundary, and traffic come from the authoritative network.
 */

const EMPTY_SEGMENTS: readonly string[] = [];
const EMPTY_BLOCKS: readonly BlockInstance[] = [];
const EMPTY_SUPPORTS: LaunchSupportMeshes = { concrete: null, rebar: null };
const EMPTY_PORTALS: TunnelPortalMeshes = { concrete: null, light: null };

type LayerKey = 'asphalt' | 'dirt' | 'shoulder' | 'markingWhite' | 'markingYellow' | 'guardrail';

interface RoadLayer {
  readonly meshName: string;
  readonly material: LayerKey;
  readonly geometry: BufferGeometry;
}

interface ChunkRoad {
  readonly layers: readonly RoadLayer[];
  readonly posts: readonly Matrix4[];
  /** Set when the build failed. The chunk is then reported as failed, and nothing is drawn for it. */
  readonly error: string | null;
}

const NO_ROAD: ChunkRoad = { layers: [], posts: [], error: null };

let roadTaskCounter = 0;

/**
 * Builds the road geometry for the segments a chunk owns, in slices (sliceQueue.ts), so the chunk's roads never block a
 * frame. Each owned segment is built once, by its owner only. `done` gets the result, or the error when the build failed.
 */
function* chunkRoadSlices(network: RoadNetwork, owned: readonly string[], prepared: PreparedRoadInput, done: (road: ChunkRoad) => void): SliceSteps {
  try {
    const data = yield* roadMeshDataSteps(network, { emitIds: new Set(owned), blocks: EMPTY_BLOCKS, prepared });
    const layers: RoadLayer[] = [];
    const add = (meshName: string, material: LayerKey, buffers: MeshBuffers) => {
      if (buffers.triangleCount === 0) return;
      layers.push({ meshName, material, geometry: toBufferGeometry(buffers) });
    };
    add('RoadAsphalt', 'asphalt', data.asphalt);
    add('RoadDirt', 'dirt', data.dirt);
    add('RoadShoulders', 'shoulder', data.shoulders);
    add('RoadMarkingsWhite', 'markingWhite', data.markingsWhite);
    add('RoadMarkingsYellow', 'markingYellow', data.markingsYellow);
    add('Guardrails', 'guardrail', data.guardrails);
    done({ layers, posts: postMatrices(data.posts), error: null });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    done({ layers: [], posts: [], error: message });
  }
}

/**
 * The chunk's road, or null while it is being built. A chunk with no owned segments has no road at once. A cancelled
 * build (the chunk unmounted first) is dropped, so its geometry is never created.
 */
function useChunkRoad(network: RoadNetwork, owned: readonly string[], prepared: PreparedRoadInput): ChunkRoad | null {
  const [road, setRoad] = useState<ChunkRoad | null>(null);
  useEffect(() => {
    setRoad(null);
    if (owned.length === 0) {
      setRoad(NO_ROAD);
      return;
    }
    let cancelled = false;
    roadTaskCounter += 1;
    const key = `road:${roadTaskCounter}`;
    enqueueSlices(key, chunkRoadSlices(network, owned, prepared, (built) => {
      if (!cancelled) setRoad(built);
    }), 'high');
    return () => {
      cancelled = true;
      cancelSlices(key);
    };
  }, [network, owned, prepared]);
  return road;
}

interface SharedGeometry {
  readonly block: BoxGeometry;
  readonly post: BoxGeometry;
}

interface StreamedChunkProps {
  chunk: MountedChunk;
  /** Image offset of this chunk in simulation metres. Zero in a finite world. */
  offset: { x: number; z: number };
  network: RoadNetwork;
  owned: readonly string[];
  prepared: PreparedRoadInput;
  blocks: readonly BlockInstance[];
  scenery: CityData | undefined;
  /**
   * Canonical coordinates of the chunk, for its hillside terrain. The terrain is built in the background (hillsideTerrain.ts),
   * so the chunk mounts without it and shows it once it is ready. Null when the chunk has no canonical coordinates.
   */
  terrainKx: number | null;
  terrainKz: number | null;
  ground: HillsideGround;
  /** The tunnel bore's arch and portal frames for this chunk, in canonical coordinates. Null when it holds none. */
  bore: MeshBuffers | null;
  /** The tunnel's two walks for this chunk, in canonical coordinates. Null when it holds none. */
  walk: MeshBuffers | null;
  /** The tunnel's ceiling lamps this chunk owns, in canonical coordinates. Null when it has none. */
  lamps: MeshBuffers | null;
  /** The launch lips' red markers this chunk owns, in canonical coordinates. Null when it has none. */
  markers: MeshBuffers | null;
  /** The launch lips' supports (slab and rebar) this chunk owns, in canonical coordinates. */
  supports: LaunchSupportMeshes;
  /** The tunnel portals (frame, sign, lights) whose mouth this chunk owns, in canonical coordinates. */
  portals: TunnelPortalMeshes;
  /** The curved kerbs of the intersections this chunk owns, in canonical coordinates. Null when it has none. */
  curbs: CurbMeshes | null;
  /** The pond's bank and water for this chunk, in its canonical coordinates. Null when the chunk has no pond. */
  pond: PondMeshes | null;
  materials: RoadMaterials;
  shared: SharedGeometry;
  streamer: WorldStreamer;
}

function StreamedChunk({ chunk, offset, network, owned, prepared, blocks, scenery, terrainKx, terrainKz, ground, bore, walk, lamps, markers, supports, portals, curbs, pond, materials, shared, streamer }: StreamedChunkProps) {
  const road = useChunkRoad(network, owned, prepared);
  // The terrain is built in the background. Its listener re-renders this chunk when the buffers are in the cache.
  const [, terrainReady] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (terrainKx === null || terrainKz === null) return;
    return subscribeHillsideTerrain(terrainKx, terrainKz, ground, terrainReady);
  }, [terrainKx, terrainKz, ground]);
  const terrain = terrainKx !== null && terrainKz !== null ? (hillsideTerrainState(terrainKx, terrainKz, ground) ?? null) : null;
  const terrainGeometry = useMemo(() => (terrain ? toBufferGeometry(terrain) : null), [terrain]);
  const boreGeometry = useMemo(() => (bore ? toBufferGeometry(bore) : null), [bore]);
  // Concrete, double-sided: the bore is seen from inside the tunnel and from the portals.
  const boreMaterial = useMemo(() => new MeshStandardMaterial({ color: '#9aa0a8', roughness: 0.9, side: DoubleSide }), []);
  // Double-sided: the tunnel's roof is this terrain, seen from inside the tunnel as well as from outside.
  const terrainMaterial = useMemo(() => new MeshStandardMaterial({ color: HILLSIDE_COLOUR, roughness: 1, side: DoubleSide }), []);
  useEffect(() => {
    return () => {
      terrainGeometry?.dispose();
      terrainMaterial.dispose();
      boreGeometry?.dispose();
      boreMaterial.dispose();
    };
  }, [terrainGeometry, terrainMaterial, boreGeometry, boreMaterial]);
  const pondBankGeometry = useMemo(() => (pond?.bank ? toBufferGeometry(pond.bank) : null), [pond]);
  const pondWaterGeometry = useMemo(() => (pond?.water ? toBufferGeometry(pond.water) : null), [pond]);
  const pondBankMaterial = useMemo(() => new MeshStandardMaterial({ color: POND_BANK_COLOUR, roughness: 1, side: DoubleSide }), []);
  // The water is see-through and drawn over the bank, so the bed shows through it.
  const pondWaterMaterial = useMemo(
    () => new MeshStandardMaterial({ color: POND_WATER_COLOUR, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.8, side: DoubleSide, depthWrite: false }),
    [],
  );
  useEffect(() => {
    return () => {
      pondBankGeometry?.dispose();
      pondWaterGeometry?.dispose();
      pondBankMaterial.dispose();
      pondWaterMaterial.dispose();
    };
  }, [pondBankGeometry, pondWaterGeometry, pondBankMaterial, pondWaterMaterial]);
  const postRef = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = postRef.current;
    if (!mesh || !road) return;
    road.posts.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [road]);

  // The chunk is built once its roads are in the scene. A failed build is reported, and the chunk is not kept.
  useEffect(() => {
    if (road === null) return;
    if (road.error !== null) {
      streamer.fail(chunk.key, road.error);
      return;
    }
    streamer.complete(chunk.key);
    return () => {
      for (const layer of road.layers) layer.geometry.dispose();
      streamer.released(chunk.key);
    };
  }, [road, chunk.key, streamer]);

  const materialOf: Record<LayerKey, RoadMaterials[LayerKey]> = {
    asphalt: materials.asphalt,
    dirt: materials.dirt,
    shoulder: materials.shoulder,
    markingWhite: materials.markingWhite,
    markingYellow: materials.markingYellow,
    guardrail: materials.guardrail,
  };

  return (
    <group name={chunk.key} position={[offset.x, 0, offset.z]}>
      {terrainGeometry ? <mesh name="HillsideTerrain" geometry={terrainGeometry} material={terrainMaterial} /> : null}
      {boreGeometry ? <mesh name="TunnelBore" geometry={boreGeometry} material={boreMaterial} /> : null}
      <TunnelWalkMesh buffers={walk} />
      <TunnelLightMesh lamps={lamps} markers={markers} />
      <LaunchSupportMesh supports={supports} />
      <TunnelPortalMesh portals={portals} />
      <JunctionCurbMesh buffers={curbs} />
      {pond ? pond.sites.map((site) => <mesh key={`${site.i},${site.j}`} name="PondHoleMask" geometry={pondHoleGeometry(site)} material={pondHoleMaterial()} renderOrder={-1} />) : null}
      {pondBankGeometry ? <mesh name="PondBank" geometry={pondBankGeometry} material={pondBankMaterial} /> : null}
      {pondWaterGeometry ? <mesh name="PondWater" geometry={pondWaterGeometry} material={pondWaterMaterial} /> : null}
      {road?.layers.map((layer) => (
        <mesh key={layer.meshName} name={layer.meshName} geometry={layer.geometry} material={materialOf[layer.material]} />
      ))}
      {road && road.posts.length > 0 ? (
        <instancedMesh ref={postRef} name="GuardrailPosts" args={[shared.post, materials.post, road.posts.length]} />
      ) : null}
      {blocks.map((block, index) => (
        <mesh
          key={`block-${index}`}
          name="TestBlock"
          geometry={shared.block}
          material={materials.block}
          position={[block.centre.x, block.heightMeters / 2, block.centre.z]}
          scale={[block.widthMeters, block.heightMeters, block.depthMeters]}
        />
      ))}
      {chunk.detail === 'full' && scenery ? <CityScenery scenery={scenery} /> : null}
    </group>
  );
}

export interface StreamedWorldProps {
  network: RoadNetwork;
  set: CityStreamingSet;
}

export function StreamedWorld({ network, set }: StreamedWorldProps) {
  const { streamer, index, prepared, sceneryByChunk, blocksByChunk } = set;
  const [mounted, setMounted] = useState<MountedChunk[]>(() => streamer.mountedChunks());
  const materials = useMemo(() => createRoadMaterials(), []);
  // The hillside ground, shared with the lamps and pines so the terrain, the lamps and the trees agree.
  const ground = useMemo(() => hillsideGroundFor(network), [network]);
  const shared = useMemo<SharedGeometry>(
    () => ({
      block: new BoxGeometry(1, 1, 1),
      post: new BoxGeometry(POST_SIZE_METERS, POST_HEIGHT_METERS, POST_SIZE_METERS),
    }),
    [],
  );

  // Asphalt responds to weather. Registration ends when this world unmounts.
  useEffect(() => registerAsphalt(materials.asphalt), [materials]);

  // The streamer is driven from the frame loop. Each change of the mounted set is copied into React state here.
  useEffect(() => streamer.subscribe(() => setMounted(streamer.mountedChunks())), [streamer]);

  useEffect(() => {
    return () => {
      for (const material of Object.values(materials)) material.dispose();
      shared.block.dispose();
      shared.post.dispose();
    };
  }, [materials, shared]);

  return (
    <group name="StreamedWorld">
      {mounted.map((chunk) => {
        // The terrain is keyed by the chunk's canonical content, so every image of a chunk shares one patch.
        const canonical = parseChunkKey(contentKeyOf(index.period, chunk.key));
        const pond = canonical ? pondMeshesForChunk(canonical.kx, canonical.kz, ground) : null;
        const bore = canonical ? tunnelBoreForChunk(canonical.kx, canonical.kz) : null;
        const walk = canonical ? tunnelWalkForChunk(canonical.kx, canonical.kz) : null;
        const lamps = canonical ? tunnelLampsForChunk(canonical.kx, canonical.kz) : null;
        const markers = canonical ? launchMarkersForChunk(canonical.kx, canonical.kz) : null;
        const supports = canonical ? launchSupportForChunk(canonical.kx, canonical.kz) : EMPTY_SUPPORTS;
        const portals = canonical ? tunnelPortalForChunk(canonical.kx, canonical.kz) : EMPTY_PORTALS;
        const curbs = canonical ? junctionCurbsForChunk(network, canonical.kx, canonical.kz) : null;
        return (
          <StreamedChunk
            key={chunk.key}
            chunk={chunk}
            network={network}
            offset={imageOffsetMeters(index.period, chunk.key)}
            owned={index.chunkSegments.get(contentKeyOf(index.period, chunk.key)) ?? EMPTY_SEGMENTS}
            prepared={prepared}
            blocks={blocksByChunk.get(contentKeyOf(index.period, chunk.key)) ?? EMPTY_BLOCKS}
            scenery={sceneryByChunk.get(contentKeyOf(index.period, chunk.key))}
            terrainKx={canonical ? canonical.kx : null}
            terrainKz={canonical ? canonical.kz : null}
            ground={ground}
            bore={bore}
            walk={walk}
            lamps={lamps}
            markers={markers}
            supports={supports}
            portals={portals}
            curbs={curbs}
            pond={pond}
            materials={materials}
            shared={shared}
            streamer={streamer}
          />
        );
      })}
    </group>
  );
}
