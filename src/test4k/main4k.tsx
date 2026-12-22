/* eslint-disable react-hooks/immutability -- this test page sets its own camera and shadow settings; it is not shipped. */
/*
 * 4K test page: the 4x4 core patch of the city, at 4K. Opened as test-4k.html on the dev server. It is not a build input,
 * so the production game does not include it. It reads the game's own road, scenery, curb, and vehicle code, and adds
 * only what a single patch needs: a sun with shadows, an orbit camera, and the 4K canvas.
 *
 * Canvas: the device pixel ratio is chosen so the backing store is at least 3840 x 2160 (pixelRatioFor4K).
 * Detail: finer lamp posts, poles, pines, and tree crowns (QUALITY_4K), shadows from a 4096 map, every car at its
 * catalogue detail. The facade windows and asphalt grain come from the game's own materials (render/surfaceDetail.ts).
 * The road geometry and the physics are the game's own, unchanged.
 */
import { StrictMode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BoxGeometry, DirectionalLight, DoubleSide, InstancedMesh, Mesh, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, type Group } from 'three';
import { buildLoopCityNetwork } from '../world/city/cityNetwork';
import { buildCityPatchScenery } from '../world/city/cityScenery';
import { patchCarSpots, patchRect, patchSegments } from '../world/city/cityPatch';
import { junctionCurbsOfSegments } from '../world/city/junctionCurbs';
import { buildRoadMeshData, prepareRoadInput, type MeshBuffers } from '../world/roadMeshData';
import { hillsideGroundFor } from '../world/hillsideGround';
import { CityScenery } from '../render/CityScenery';
import { JunctionCurbMesh } from '../render/JunctionCurbMesh';
import { VehicleVisual } from '../render/VehicleVisual';
import { TunnelLightMesh } from '../render/TunnelLightMesh';
import { TunnelPortalMesh } from '../render/TunnelPortalMesh';
import { TunnelWalkMesh } from '../render/TunnelWalkMesh';
import { LaunchSupportMesh } from '../render/LaunchSupportMesh';
import { WORLD_STREAMING_CONFIG } from '../config/worldStreamingConfig';
import { chunkOfPoint } from '../world/streaming/chunkGrid';
import { nodeX } from '../world/city/cityLayout';
import { LAUNCH_LIP_EAST_NODE, LAUNCH_LIP_LENGTH_METERS, LAUNCH_LIP_NODE } from '../world/city/launchLip';
import { launchSupportWhole } from '../world/city/launchSupport';
import { tunnelBoreForChunk, tunnelSpan, tunnelWalkWhole } from '../world/city/tunnelBore';
import { tunnelPortalWhole } from '../world/city/tunnelPortal';
import { launchMarkersWhole, tunnelLampsWhole } from '../world/city/tunnelLights';
import { NETWORK_PROFILE } from '../world/roadBuilders';
import { toBufferGeometry as toGeometry } from '../render/roadRenderShared';
import { POST_HEIGHT_METERS, POST_SIZE_METERS, createRoadMaterials, postMatrices, toBufferGeometry } from '../render/roadRenderShared';
import { VEHICLE_DESIGNS } from '../config/vehicleDesigns';
import { VEHICLE_IDS } from '../config/vehicleCatalogue';
import { vehicleDefinition } from '../vehicles/catalogue';
import { deriveEffectiveSpecs, STOCK_UPGRADES } from '../vehicles/effectiveSpecs';
import { QUALITY_4K, pixelRatioFor4K } from '../config/quality4kConfig';
import { applyNightLevel } from '../render/nightLights';
import { createTrafficModelFactory } from '../render/trafficModel';
import { PoliceVisualPool } from '../render/policeVisuals';
import { TRAFFIC_ROSTER } from '../traffic/trafficTypes';
import type { VehicleConfig } from '../config/vehicleConfig';
import type { VehicleDesignProfile } from '../vehicles/designProfile';

/** ?cars=1 shows the traffic cars (four NPC types and a police car) instead of the patch. Verification only. */
const CAR_SHOWCASE = new URLSearchParams(window.location.search).has('cars');
/** ?tunnel=1 shows the tunnel bore with its walk, portals, lip supports, ceiling lamps and red markers. Verification only. */
const TUNNEL_SHOWCASE = new URLSearchParams(window.location.search).has('tunnel');

const DETAIL = {
  cylinderSegments: QUALITY_4K.cylinderSegments,
  coneSegments: QUALITY_4K.coneSegments,
  crownDetail: QUALITY_4K.crownDetail,
};

interface PatchData {
  readonly network: ReturnType<typeof buildLoopCityNetwork>;
  readonly roads: Record<'asphalt' | 'dirt' | 'shoulders' | 'markingsWhite' | 'markingsYellow' | 'guardrails', MeshBuffers>;
  readonly posts: ReturnType<typeof postMatrices>;
  readonly scenery: ReturnType<typeof buildCityPatchScenery>;
  readonly cars: Array<{ x: number; y: number; z: number; yaw: number; config: VehicleConfig; design: VehicleDesignProfile }>;
  readonly curbs: ReturnType<typeof junctionCurbsOfSegments>;
  readonly segmentCount: number;
}

/** Builds the patch once: roads, curbs, scenery, and the cars. Deterministic: the same patch on every load. */
function buildPatch(): PatchData {
  const network = buildLoopCityNetwork();
  const segments = patchSegments(network);
  const ids = new Set(segments.map((s) => s.id));
  const prepared = prepareRoadInput(network);
  const roads = buildRoadMeshData(network, { emitIds: ids, blocks: [], prepared });
  const scenery = buildCityPatchScenery(0, 3, hillsideGroundFor(network));
  const cars = patchCarSpots(network).map((spot, index) => {
    const id = VEHICLE_IDS[index % VEHICLE_IDS.length]!;
    const definition = vehicleDefinition(id);
    const design = VEHICLE_DESIGNS[id];
    if (!definition || !design) throw new Error(`no vehicle for ${id}`);
    return { x: spot.x, y: spot.y, z: spot.z, yaw: spot.yawRadians, config: deriveEffectiveSpecs(definition, STOCK_UPGRADES).config, design };
  });
  return { network, roads, posts: postMatrices(roads.posts), scenery, cars, curbs: junctionCurbsOfSegments(network, ids), segmentCount: segments.length };
}

function RoadLayers({ patch }: { patch: PatchData }) {
  const materials = useMemo(() => createRoadMaterials(), []);
  const geometries = useMemo(() => {
    const r = patch.roads;
    return {
      asphalt: toBufferGeometry(r.asphalt),
      dirt: toBufferGeometry(r.dirt),
      shoulders: toBufferGeometry(r.shoulders),
      markingsWhite: toBufferGeometry(r.markingsWhite),
      markingsYellow: toBufferGeometry(r.markingsYellow),
      guardrails: toBufferGeometry(r.guardrails),
    };
  }, [patch]);
  const postGeometry = useMemo(() => new BoxGeometry(POST_SIZE_METERS, POST_HEIGHT_METERS, POST_SIZE_METERS), []);
  const postRef = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = postRef.current;
    if (!mesh) return;
    patch.posts.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [patch]);
  useEffect(() => {
    return () => {
      for (const g of Object.values(geometries)) g.dispose();
      postGeometry.dispose();
      for (const m of Object.values(materials)) m.dispose();
    };
  }, [geometries, postGeometry, materials]);
  return (
    <group name="PatchRoads">
      <mesh name="RoadAsphalt" geometry={geometries.asphalt} material={materials.asphalt} />
      <mesh name="RoadDirt" geometry={geometries.dirt} material={materials.dirt} />
      <mesh name="RoadShoulders" geometry={geometries.shoulders} material={materials.shoulder} />
      <mesh name="RoadMarkingsWhite" geometry={geometries.markingsWhite} material={materials.markingWhite} />
      <mesh name="RoadMarkingsYellow" geometry={geometries.markingsYellow} material={materials.markingYellow} />
      <mesh name="Guardrails" geometry={geometries.guardrails} material={materials.guardrail} />
      {patch.posts.length > 0 ? <instancedMesh ref={postRef} name="GuardrailPosts" args={[postGeometry, materials.post, patch.posts.length]} /> : null}
    </group>
  );
}

function Cars({ patch }: { patch: PatchData }) {
  return (
    <group name="PatchCars">
      {patch.cars.map((car, index) => (
        <group key={index} position={[car.x, car.y, car.z]} rotation={[0, car.yaw, 0]}>
          <VehicleVisual config={car.config} design={car.design} />
        </group>
      ))}
    </group>
  );
}

/** Sun with shadows over the patch, and an orbit camera. Shadows are switched on for every mesh in the patch. */
function Sun({ onReady }: { onReady: (info: { width: number; height: number; pixelRatio: number }) => void }) {
  const { gl, scene, camera, size } = useThree();
  const controlsRef = useRef<OrbitControls | null>(null);
  useEffect(() => {
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = PCFShadowMap;
    gl.setClearColor('#a9c3d3', 1);
    const cam = camera as PerspectiveCamera;
    cam.fov = 50;
    cam.near = 0.5;
    cam.far = 4000;
    if (CAR_SHOWCASE) cam.position.set(-4, 10, 38);
    if (TUNNEL_SHOWCASE) {
      // Inside the bore near the west portal, looking east along the ceiling lamps.
      const { x0, zc } = tunnelSpan();
      cam.position.set(x0 + 14, 2.2, zc);
    }
    else cam.position.set(-300, 140, 330);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    const sun = new DirectionalLight('#fff4e0', 2.4);
    sun.position.set(320, 520, 180);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(QUALITY_4K.shadowMapSize, QUALITY_4K.shadowMapSize);
    const e = QUALITY_4K.shadowHalfExtentMeters;
    Object.assign(sun.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 10, far: 1800 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    scene.add(sun);
    scene.add(sun.target);
    const controls = new OrbitControls(cam, gl.domElement);
    if (TUNNEL_SHOWCASE) {
      const { x0, zc } = tunnelSpan();
      controls.target.set(x0 + 60, 4, zc);
    } else {
      controls.target.set(CAR_SHOWCASE ? 4.5 : 0, CAR_SHOWCASE ? 0.9 : 0, CAR_SHOWCASE ? -3 : 0);
    }
    controls.minDistance = 15;
    controls.maxDistance = 1400;
    controls.update();
    controlsRef.current = controls;
    scene.traverse((node) => {
      if (node instanceof Mesh || node instanceof InstancedMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
      }
    });
    onReady({ width: gl.domElement.width, height: gl.domElement.height, pixelRatio: gl.getPixelRatio() });
    return () => {
      controls.dispose();
      scene.remove(sun);
      sun.dispose();
    };
  }, [gl, scene, camera, onReady]);
  useEffect(() => {
    // The canvas size is known after each resize. The readout follows it.
    onReady({ width: gl.domElement.width, height: gl.domElement.height, pixelRatio: gl.getPixelRatio() });
  }, [size, gl, onReady]);
  return null;
}

interface Readout {
  width: number;
  height: number;
  pixelRatio: number;
}

/** Calls onFirstFrame once, after the first frame has been drawn, so the page can show that it is loading until then. */
function FirstFrame({ onFirstFrame }: { onFirstFrame: () => void }) {
  const done = useRef(false);
  useFrame(() => {
    if (done.current) return;
    done.current = true;
    onFirstFrame();
  });
  return null;
}

/** Four NPC types in a row, and a police sedan at the end. Built with the game's own models; nothing is posed by hand. */
function CarShowcase() {
  const npcs = useMemo(() => {
    const factory = createTrafficModelFactory();
    return TRAFFIC_ROSTER.map((type, index) => {
      const group = factory.build(type.id, 0);
      group.position.set(-6 + index * 4, 0, 0);
      return group;
    });
  }, []);
  // The player's own car models, three catalogue cars, in a row behind the traffic cars (the same build as the patch).
  const players = useMemo(() => VEHICLE_IDS.slice(0, 3).map((id, index) => {
    const definition = vehicleDefinition(id);
    const design = VEHICLE_DESIGNS[id];
    if (!definition || !design) throw new Error(`no vehicle for ${id}`);
    return { key: id, x: -4 + index * 4.5, config: deriveEffectiveSpecs(definition, STOCK_UPGRADES).config, design };
  }), []);
  const police = useMemo(() => new PoliceVisualPool(1), []);
  useLayoutEffect(() => {
    police.sync([{ id: 0, active: true, typeId: 'sedan', x: 10.5, y: 0, z: 0, heading: 0, lightsOn: true }], 0);
  }, [police]);
  return (
    <group name="CarShowcase">
      <mesh name="ShowcaseGround" position={[4.5, -0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[60, 60]} />
        <meshStandardMaterial color="#5f7a4a" roughness={1} />
      </mesh>
      {npcs.map((group) => (
        <primitive key={group.name + group.position.x} object={group} />
      ))}
      <primitive object={police.root} />
      {players.map((car) => (
        <group key={car.key} position={[car.x, 0, -8]} rotation={[0, 0, 0]}>
          <VehicleVisual config={car.config} design={car.design} />
        </group>
      ))}
    </group>
  );
}

/** The chunks the tunnel and its two lips reach, with a margin, for the bore's per-chunk arch. */
function tunnelChunks(): { kx: number; kz: number }[] {
  const { x0, x1, zc } = tunnelSpan();
  const west = nodeX(LAUNCH_LIP_NODE) - NETWORK_PROFILE.boundaryHalfWidthMeters - LAUNCH_LIP_LENGTH_METERS;
  const east = nodeX(LAUNCH_LIP_EAST_NODE) + NETWORK_PROFILE.boundaryHalfWidthMeters + LAUNCH_LIP_LENGTH_METERS;
  const { chunkSizeMeters } = WORLD_STREAMING_CONFIG;
  const lo = chunkOfPoint(Math.min(x0, west), zc, chunkSizeMeters);
  const hi = chunkOfPoint(Math.max(x1, east), zc, chunkSizeMeters);
  const out: { kx: number; kz: number }[] = [];
  for (let kx = lo.kx - 1; kx <= hi.kx + 1; kx += 1) {
    for (let kz = lo.kz - 2; kz <= lo.kz + 2; kz += 1) out.push({ kx, kz });
  }
  return out;
}

/** The tunnel as the streamed city draws it: the arch per chunk, plus the walk, portals, supports, lamps and markers. */
function TunnelShowcase() {
  const bores = useMemo(() => tunnelChunks().map(({ kx, kz }) => tunnelBoreForChunk(kx, kz)).filter((b) => b !== null).map((b) => toGeometry(b!)), []);
  const boreMaterial = useMemo(() => new MeshStandardMaterial({ color: '#9aa0a8', roughness: 0.9, side: DoubleSide }), []);
  const portals = useMemo(() => tunnelPortalWhole(), []);
  const walk = useMemo(() => tunnelWalkWhole(), []);
  const supports = useMemo(() => launchSupportWhole(), []);
  const lamps = useMemo(() => tunnelLampsWhole(), []);
  const markers = useMemo(() => launchMarkersWhole(), []);
  return (
    <group name="TunnelShowcase">
      {bores.map((geometry, index) => (
        <mesh key={index} name="TunnelBore" geometry={geometry} material={boreMaterial} />
      ))}
      <TunnelWalkMesh buffers={walk} />
      <TunnelLightMesh lamps={lamps} markers={markers} />
      <LaunchSupportMesh supports={supports} />
      <TunnelPortalMesh portals={portals} />
    </group>
  );
}

function Test4kScene({ patch, onReady, onFirstFrame }: { patch: PatchData; onReady: (info: Readout) => void; onFirstFrame: () => void }) {
  const rect = patchRect();
  const groupRef = useRef<Group>(null);
  return (
    <group ref={groupRef} name="Test4kPatch">
      <Sun onReady={onReady} />
      <FirstFrame onFirstFrame={onFirstFrame} />
      <ambientLight intensity={0.55} />
      <hemisphereLight args={['#dfeaff', '#4a4a3c', 0.5]} />
      {CAR_SHOWCASE ? <CarShowcase /> : null}
      {TUNNEL_SHOWCASE ? <TunnelShowcase /> : null}
      {CAR_SHOWCASE || TUNNEL_SHOWCASE ? null : <RoadLayers patch={patch} />}
      {CAR_SHOWCASE || !patch.curbs ? null : <JunctionCurbMesh buffers={patch.curbs} />}
      {CAR_SHOWCASE || TUNNEL_SHOWCASE ? null : <CityScenery scenery={patch.scenery} detail={DETAIL} />}
      {CAR_SHOWCASE || TUNNEL_SHOWCASE ? null : <Cars patch={patch} />}
      {CAR_SHOWCASE || TUNNEL_SHOWCASE ? null : <mesh name="PatchGround" position={[(rect.x0 + rect.x1) / 2, -0.05, (rect.z0 + rect.z1) / 2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[rect.x1 - rect.x0 + 200, rect.z1 - rect.z0 + 200]} />
        <meshStandardMaterial color="#5f7a4a" roughness={1} />
      </mesh>}
    </group>
  );
}

function App() {
  const patch = useMemo(() => buildPatch(), []);
  // ?dpr=N is a verification override for machines that cannot hold the 4K canvas. The default is the 4K ratio.
  const [dpr] = useState(() => {
    const override = Number(new URLSearchParams(window.location.search).get('dpr'));
    return override > 0 ? override : pixelRatioFor4K(window.innerWidth, window.innerHeight);
  });
  const [readout, setReadout] = useState<Readout | null>(null);
  const [drawn, setDrawn] = useState(false);
  const onFirstFrame = useMemo(() => () => setDrawn(true), []);
  const onReady = useMemo(() => (info: Readout) => setReadout((prev) => (prev && prev.width === info.width && prev.height === info.height && prev.pixelRatio === info.pixelRatio ? prev : info)), []);
  // ?level=N sets the night level (0 day, about 0.46 evening, 1 night), so the window light can be checked without the
  // Environment component. Verification only.
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('level');
    if (raw !== null && Number.isFinite(Number(raw))) applyNightLevel(Number(raw));
  }, []);
  useEffect(() => {
    (window as unknown as { __test4k?: unknown }).__test4k = {
      segments: patch.segmentCount,
      buildings: patch.scenery.buildings.length,
      trees: patch.scenery.trees.length,
      lamps: patch.scenery.lamps.length,
      cars: patch.cars.length,
      target: { width: QUALITY_4K.width, height: QUALITY_4K.height },
    };
  }, [patch]);
  return (
    <>
      <div style={{ position: 'fixed', inset: 0 }}>
        <Canvas dpr={dpr} gl={{ antialias: true, powerPreference: 'high-performance' }} camera={{ fov: 50, near: 0.5, far: 4000, position: [-300, 140, 330] }} shadows>
          <Test4kScene patch={patch} onReady={onReady} onFirstFrame={onFirstFrame} />
        </Canvas>
      </div>
      <div style={{ position: 'fixed', left: 12, top: 12, padding: '8px 12px', background: 'rgba(7,9,13,0.72)', color: '#e6edf5', font: '13px/1.5 system-ui, sans-serif', borderRadius: 6, pointerEvents: 'none' }}>
        <strong>4K test: 4x4 city core</strong>
        <div>
          {patch.segmentCount} road segments, {patch.scenery.buildings.length} buildings, {patch.scenery.lamps.length} street lights, {patch.cars.length} cars
        </div>
        <div>
          Canvas {readout ? `${readout.width} x ${readout.height}` : '...'} (target {QUALITY_4K.width} x {QUALITY_4K.height}), pixel ratio {readout ? readout.pixelRatio.toFixed(2) : dpr.toFixed(2)}
        </div>
        <div style={{ opacity: 0.7 }}>{drawn ? 'Drag to orbit, scroll to zoom.' : 'Loading the scene. The first frame at 4K can take a while on a slow GPU.'}</div>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
