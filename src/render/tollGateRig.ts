import { BoxGeometry, Group, Mesh, MeshStandardMaterial, TorusGeometry, type BufferGeometry } from 'three';
import type { TollGateLayout, TollGateStyle } from '../world/city/tollGate';
import { tollArmAngle, type TollGateFeed } from './tollGateFeed';

/** How far past the road edge the arm posts stand, metres. */
const POST_OUTSET_METERS = 1.2;
/** Height of the boom arm above the road, metres. */
const ARM_HEIGHT_METERS = 1.2;
const POST_HEIGHT_METERS = 2.8;
const ARM_THICKNESS_METERS = 0.35;
/** Half-length of a canopy along the road, metres. The lanes run under it. */
const CANOPY_HALF_LENGTH_METERS = 7;
/** Booths stand beside the lanes, this far along the road from the gate, metres. */
const BOOTH_OFFSET_ALONG_METERS = 4;

interface GateMesh {
  id: string;
  layout: TollGateLayout;
  group: Group;
  /** The two halves of the boom arm. Each hinges on its own post; they swing up in opposite directions when broken. */
  halfA: Group;
  halfB: Group;
  geometries: BufferGeometry[];
  materials: MeshStandardMaterial[];
}

/** Builds the meshes of one gate. Collects its geometries and materials so they can be disposed with it. */
class PartBuilder {
  readonly geometries: BufferGeometry[] = [];
  readonly materials: MeshStandardMaterial[] = [];

  box(w: number, h: number, d: number): BoxGeometry {
    const g = new BoxGeometry(w, h, d);
    this.geometries.push(g);
    return g;
  }

  torus(radius: number, tube: number, arc: number): TorusGeometry {
    const g = new TorusGeometry(radius, tube, 8, 28, arc);
    this.geometries.push(g);
    return g;
  }

  mat(color: string, emissive = '#000000'): MeshStandardMaterial {
    const m = new MeshStandardMaterial({ color, emissive, roughness: 0.6, metalness: 0.1 });
    this.materials.push(m);
    return m;
  }
}

/** Colours and proportions of one canopy style. */
interface StyleSpec {
  canopy: string;
  columns: string;
  booth: string;
  boothTop: string;
}

const STYLE_SPECS: Record<TollGateStyle, StyleSpec> = {
  'wave-canopy': { canopy: '#e9edf0', columns: '#c3ccd4', booth: '#2f5d50', boothTop: '#dfe7e3' },
  'truss-arch': { canopy: '#5b6573', columns: '#4b5563', booth: '#6b7280', boothTop: '#e0b400' },
  'sunset-gantry': { canopy: '#2f3b4c', columns: '#243041', booth: '#3a4556', boothTop: '#f59e0b' },
};

/** Booths on both sides of the road, beside the lanes at the gate. */
function addBooths(group: Group, b: PartBuilder, spec: StyleSpec, sideZ: number): void {
  const body = b.mat(spec.booth);
  const top = b.mat(spec.boothTop);
  for (const along of [-BOOTH_OFFSET_ALONG_METERS, BOOTH_OFFSET_ALONG_METERS]) {
    for (const side of [-1, 1]) {
      const booth = new Mesh(b.box(1.8, 2.4, 1.6), body);
      booth.position.set(along, 1.2, side * sideZ);
      group.add(booth);
      const roof = new Mesh(b.box(2.0, 0.2, 1.8), top);
      roof.position.set(along, 2.5, side * sideZ);
      group.add(roof);
    }
  }
}

/** Wave canopy (reference image 1, top): a rippled roof on two columns each side, booths beside the lanes. */
function buildWaveCanopy(group: Group, b: PartBuilder, spec: StyleSpec, span: number): void {
  const roof = b.mat(spec.canopy);
  const columns = b.mat(spec.columns);
  for (const side of [-1, 1]) {
    for (const along of [-CANOPY_HALF_LENGTH_METERS, CANOPY_HALF_LENGTH_METERS]) {
      const column = new Mesh(b.box(0.8, 7, 0.8), columns);
      column.position.set(along, 3.5, side * (span + 1));
      group.add(column);
    }
  }
  // The ripple: seven panels along the road, each following a sine so the roofline waves.
  const panels = 7;
  for (let k = 0; k < panels; k++) {
    const t = (k + 0.5) / panels;
    const along = -CANOPY_HALF_LENGTH_METERS + t * 2 * CANOPY_HALF_LENGTH_METERS;
    const panel = new Mesh(b.box(2 * CANOPY_HALF_LENGTH_METERS / panels + 0.1, 0.5, 2 * span + 6), roof);
    panel.position.set(along, 7.3 + 0.7 * Math.sin(Math.PI * t), 0);
    group.add(panel);
  }
  addBooths(group, b, spec, span - 1.5);
}

/** Truss arch (reference image 2, bottom): a row of steel arches across the road, a top chord, booths beside the lanes. */
function buildTrussArch(group: Group, b: PartBuilder, spec: StyleSpec, span: number): void {
  const steel = b.mat(spec.canopy);
  const radius = span + 1;
  const height = 6.9;
  for (const along of [-6, -3, 0, 3, 6]) {
    // A half ring in the plane across the road: the torus lies in XY, so it is turned to span z, and squashed to the height.
    const arch = new Mesh(b.torus(radius, 0.22, Math.PI), steel);
    arch.rotation.y = Math.PI / 2;
    arch.scale.set(1, height / radius, 1);
    arch.position.set(along, 0, 0);
    group.add(arch);
  }
  const chord = new Mesh(b.box(2 * CANOPY_HALF_LENGTH_METERS, 0.3, 0.3), steel);
  chord.position.set(0, height, 0);
  group.add(chord);
  addBooths(group, b, spec, span - 1.5);
}

/** Sunset gantry (reference image 4): a flat cross-girder over the road on side columns, with a row of red lights below. */
function buildSunsetGantry(group: Group, b: PartBuilder, spec: StyleSpec, span: number): void {
  const frame = b.mat(spec.canopy);
  const columns = b.mat(spec.columns);
  const light = b.mat('#ff3b30', '#7a0a05');
  const height = 6.6;
  for (const side of [-1, 1]) {
    const column = new Mesh(b.box(0.9, height, 0.9), columns);
    column.position.set(0, height / 2, side * (span + 1));
    group.add(column);
  }
  const girder = new Mesh(b.box(1.3, 1.4, 2 * span + 4), frame);
  girder.position.set(0, height, 0);
  group.add(girder);
  for (const z of [-10, -6, -2, 2, 6, 10]) {
    const lamp = new Mesh(b.box(0.5, 0.3, 0.3), light);
    lamp.position.set(0, height - 1.0, z);
    group.add(lamp);
  }
  addBooths(group, b, spec, span - 1.5);
}

function buildGate(layout: TollGateLayout): GateMesh {
  const b = new PartBuilder();
  const spec = STYLE_SPECS[layout.style];
  const group = new Group();
  group.name = `TollGate-${layout.id}`;
  group.position.set(layout.x, layout.y, layout.z);

  // The span is the arm's reach: the road's half-width plus the post outset.
  const span = layout.halfWidthMeters + POST_OUTSET_METERS;
  if (layout.style === 'wave-canopy') buildWaveCanopy(group, b, spec, span);
  else if (layout.style === 'truss-arch') buildTrussArch(group, b, spec, span);
  else buildSunsetGantry(group, b, spec, span);

  // The boom arm: a post on each side, the arm in two striped halves meeting at the centre.
  const postMat = b.mat('#6b6f76');
  for (const side of [-1, 1]) {
    const post = new Mesh(b.box(0.6, POST_HEIGHT_METERS, 0.6), postMat);
    post.position.set(0, POST_HEIGHT_METERS / 2, side * span);
    group.add(post);
  }
  const segment = span / 3;
  const red = b.mat('#d62828');
  const white = b.mat('#f4f4f4');
  const makeHalf = (side: -1 | 1): Group => {
    const pivot = new Group();
    pivot.position.set(0, ARM_HEIGHT_METERS, side * span);
    const colors = [red, white, red];
    for (let k = 0; k < 3; k++) {
      // Segment centres run from the post toward the middle of the road.
      const along = (k + 0.5) * segment;
      const seg = new Mesh(b.box(ARM_THICKNESS_METERS, ARM_THICKNESS_METERS, segment), colors[k]);
      seg.position.set(0, 0, -side * along);
      pivot.add(seg);
    }
    group.add(pivot);
    return pivot;
  };
  const halfA = makeHalf(-1);
  const halfB = makeHalf(1);

  return { id: layout.id, layout, group, halfA, halfB, geometries: b.geometries, materials: b.materials };
}

function disposeGate(gate: GateMesh): void {
  for (const g of gate.geometries) g.dispose();
  for (const m of gate.materials) m.dispose();
}

/**
 * The toll gate meshes. Built once per mount; update() places each gate at the copy nearest the car and sets the arm
 * angles from the feed. Presentation only: the break and the slowdown are decided in the simulation.
 */
export class TollGateRig {
  private readonly gates: GateMesh[];
  private readonly periodMeters: number;

  constructor(layouts: readonly TollGateLayout[], periodMeters: number) {
    this.gates = layouts.map(buildGate);
    this.periodMeters = periodMeters;
  }

  /** The gate groups, to be added to the scene. */
  get objects(): readonly Group[] {
    return this.gates.map((gate) => gate.group);
  }

  /** Places and animates each gate for this frame. Car position is in simulation coordinates. */
  update(feed: TollGateFeed, carX: number, carZ: number): void {
    for (const gate of this.gates) {
      const layout = gate.layout;
      // The loop world's sim coordinates are unbounded, so the gate is drawn at the copy nearest the car.
      const kx = Math.round((carX - layout.x) / this.periodMeters);
      const kz = Math.round((carZ - layout.z) / this.periodMeters);
      gate.group.position.set(layout.x + kx * this.periodMeters, layout.y, layout.z + kz * this.periodMeters);
      const state = feed.gates.find((s) => s.id === gate.id);
      const broken = state?.brokenAtSeconds ?? null;
      const angle = broken === null ? 0 : tollArmAngle(feed.simSeconds - broken);
      gate.halfA.rotation.x = -angle;
      gate.halfB.rotation.x = angle;
    }
  }

  dispose(): void {
    for (const gate of this.gates) disposeGate(gate);
  }
}
