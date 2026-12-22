import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3, type BufferGeometry } from 'three';
import {
  PLATFORM_HALF_METERS,
  PLATFORM_HEIGHT_METERS,
  parkedWitnessAt,
  signalLightFor,
  zebraBarsFor,
  type SignalAxis,
  type SignalJunction,
  type SignalLight,
  type ZebraBar,
} from '../traffic/trafficSignals';

/*
 * Traffic signal heads and parked police cars at the main junctions. Built once. Each frame the heads show the light of
 * each axis at the simulated time (signalLightFor, the same function the simulation reads). Lamps switch between shared
 * materials, so a frame allocates nothing.
 */

const POLE_HEIGHT_METERS = 4.6;
const HEAD_HEIGHT_METERS = 3.4;
/** Corners stand this far outside the junction box, metres. */
const CORNER_OUTSET_METERS = 1.4;
const LAMP_SIZE_METERS = 0.3;
const LIGHTS: readonly SignalLight[] = ['red', 'yellow', 'green'];
const LIT: Record<SignalLight, string> = { red: '#ff3b2f', yellow: '#ffc53d', green: '#3ddc84' };
const DARK: Record<SignalLight, string> = { red: '#4a1613', yellow: '#4a3d12', green: '#17392a' };

interface Head {
  junction: SignalJunction;
  axis: SignalAxis;
  lamps: Record<SignalLight, Mesh>;
}

export class TrafficSignalRig {
  readonly root = new Group();
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: MeshStandardMaterial[] = [];
  private readonly lit: Record<SignalLight, MeshStandardMaterial>;
  private readonly dark: Record<SignalLight, MeshStandardMaterial>;
  private readonly heads: Head[] = [];

  constructor(
    private readonly junctions: readonly SignalJunction[],
    private readonly periodMeters: number | null,
  ) {
    this.lit = {} as Record<SignalLight, MeshStandardMaterial>;
    this.dark = {} as Record<SignalLight, MeshStandardMaterial>;
    for (const colour of LIGHTS) {
      this.lit[colour] = this.mat(LIT[colour], LIT[colour]);
      this.dark[colour] = this.mat(DARK[colour]);
    }
    this.build();
  }

  get objects(): readonly Group[] {
    return [this.root];
  }

  private box(w: number, h: number, d: number): BoxGeometry {
    const g = new BoxGeometry(w, h, d);
    this.geometries.push(g);
    return g;
  }

  private mat(color: string, emissive = '#000000'): MeshStandardMaterial {
    const m = new MeshStandardMaterial({ color, emissive, emissiveIntensity: emissive === '#000000' ? 0 : 1.1, roughness: 0.5, metalness: 0.1 });
    this.materials.push(m);
    return m;
  }

  private build(): void {
    const pole = this.mat('#8e959b');
    const body = this.mat('#22262b');
    const poleGeo = this.box(0.22, POLE_HEIGHT_METERS, 0.22);
    const headGeo = this.box(0.55, 1.5, 0.45);
    const lampGeo = this.box(LAMP_SIZE_METERS, LAMP_SIZE_METERS, 0.08);
    const carBody = this.mat('#f2f2f2');
    const carStripe = this.mat('#1e4fa8');
    const carBar = this.mat('#2a6bff', '#2a6bff');
    const padMat = this.mat('#7d8187');
    const zebraMat = this.mat('#f2f2f2');
    const padGeo = this.box(PLATFORM_HALF_METERS * 2, PLATFORM_HEIGHT_METERS, PLATFORM_HALF_METERS * 2);
    const zebraBars: Array<{ bar: ZebraBar; y: number }> = [];
    const carGeo = this.box(2.0, 1.0, 4.6);
    const stripeGeo = this.box(2.02, 0.3, 4.62);
    const barGeo = this.box(0.9, 0.18, 0.4);

    for (const j of this.junctions) {
      const corners: Array<{ x: number; z: number; axis: SignalAxis }> = [
        { x: j.minX - CORNER_OUTSET_METERS, z: j.minZ - CORNER_OUTSET_METERS, axis: 'NS' },
        { x: j.maxX + CORNER_OUTSET_METERS, z: j.maxZ + CORNER_OUTSET_METERS, axis: 'NS' },
        { x: j.maxX + CORNER_OUTSET_METERS, z: j.minZ - CORNER_OUTSET_METERS, axis: 'EW' },
        { x: j.minX - CORNER_OUTSET_METERS, z: j.maxZ + CORNER_OUTSET_METERS, axis: 'EW' },
      ];
      for (const c of corners) {
        const p = new Mesh(poleGeo, pole);
        p.position.set(c.x, j.y + POLE_HEIGHT_METERS / 2, c.z);
        this.root.add(p);
        const headMesh = new Mesh(headGeo, body);
        headMesh.position.set(c.x, j.y + HEAD_HEIGHT_METERS, c.z);
        this.root.add(headMesh);
        // The lamps face the approach: NS heads face along z, EW heads along x. Stacked top to bottom: red, yellow, green.
        const lamps = {} as Record<SignalLight, Mesh>;
        LIGHTS.forEach((colour, index) => {
          const lamp = new Mesh(lampGeo, this.dark[colour]);
          const up = j.y + HEAD_HEIGHT_METERS + 0.5 - index * 0.5;
          if (c.axis === 'NS') lamp.position.set(c.x, up, c.z + Math.sign(c.z - j.centre.z) * 0.27);
          else lamp.position.set(c.x + Math.sign(c.x - j.centre.x) * 0.27, up, c.z);
          if (c.axis === 'EW') lamp.rotation.y = Math.PI / 2;
          this.root.add(lamp);
          lamps[colour] = lamp;
        });
        this.heads.push({ junction: j, axis: c.axis, lamps });
      }
      // The police platform: a concrete pad at the corner of the box. The parked police car stands on it, facing along
      // the north-south street. A witnessed offence rolls the chase unit out of this pad onto the road.
      const w = parkedWitnessAt(j);
      const pad = new Mesh(padGeo, padMat);
      pad.position.set(w.x, j.y + PLATFORM_HEIGHT_METERS / 2, w.z);
      this.root.add(pad);
      const carY = j.y + PLATFORM_HEIGHT_METERS + 0.5;
      const car = new Mesh(carGeo, carBody);
      car.position.set(w.x, carY, w.z);
      this.root.add(car);
      const stripe = new Mesh(stripeGeo, carStripe);
      stripe.position.set(w.x, carY + 0.15, w.z);
      this.root.add(stripe);
      const bar = new Mesh(barGeo, carBar);
      bar.position.set(w.x, carY + 1.2, w.z);
      this.root.add(bar);
      for (const zebra of zebraBarsFor(j)) zebraBars.push({ bar: zebra, y: j.y });
    }
    // The zebra crossings: one instanced mesh for every bar of every arm of every signalled junction.
    if (zebraBars.length > 0) {
      const zebraGeo = this.box(1, 0.02, 1);
      const zebra = new InstancedMesh(zebraGeo, zebraMat, zebraBars.length);
      const m = new Matrix4();
      const q = new Quaternion();
      zebraBars.forEach((item, index) => {
        const b: ZebraBar = item.bar;
        m.compose(new Vector3(b.x, item.y + 0.03, b.z), q, new Vector3(b.sizeX, 1, b.sizeZ));
        zebra.setMatrixAt(index, m);
      });
      zebra.instanceMatrix.needsUpdate = true;
      this.root.add(zebra);
    }
  }

  /** Shows each head's light at this simulated time, and places the copy of the city nearest the car (on a loop). */
  update(simSeconds: number, carX: number, carZ: number, baseOf: (value: number) => number): void {
    if (this.periodMeters !== null) {
      const kx = Math.round((carX - baseOf(carX)) / this.periodMeters);
      const kz = Math.round((carZ - baseOf(carZ)) / this.periodMeters);
      this.root.position.set(kx * this.periodMeters, 0, kz * this.periodMeters);
    }
    for (const head of this.heads) {
      const current = signalLightFor(head.junction, head.axis, simSeconds);
      for (const colour of LIGHTS) head.lamps[colour].material = colour === current ? this.lit[colour] : this.dark[colour];
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
