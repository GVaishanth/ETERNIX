import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type BufferGeometry } from 'three';
import { railCrossingAt, RAIL_TRAIN_HALF_WIDTH_METERS, type RailCrossingLayout } from '../simulation/railCrossing';

/*
 * The level crossing: two barrier arms that lower and lift, two warning lights that flash, and the train. Every part is
 * built once. Each frame the rig places the root at the copy of the crossing nearest the car (the loop repeats), then
 * sets the arm angles, the lamps, and the train from the same pure schedule the simulation uses (railCrossingAt).
 */

/** Height of the arms' hinge above the road, metres. */
const ARM_HINGE_HEIGHT_METERS = 1.1;
const ARM_THICKNESS_METERS = 0.25;
/** How far past the road edge the posts and arm hinges stand, metres. */
const POST_OUTSET_METERS = 0.6;
/** Warning light poles stand this far outside the barrier arms, along x, metres. */
const SIGNAL_OFFSET_ALONG_METERS = 1.5;
const SIGNAL_HEIGHT_METERS = 4.2;
const CARRIAGE_LENGTH_METERS = 15;
const TRAIN_BODY_BOTTOM_METERS = 0.5;
const TRAIN_BODY_HEIGHT_METERS = 3.4;

export interface RailCrossingRigFeed {
  /** Simulated time, seconds. The schedule's clock. */
  simSeconds: number;
}

/** Builds the meshes of the crossing and keeps their geometries and materials, so they can be disposed with it. */
class RailParts {
  readonly geometries: BufferGeometry[] = [];
  readonly materials: MeshStandardMaterial[] = [];

  box(w: number, h: number, d: number): BoxGeometry {
    const g = new BoxGeometry(w, h, d);
    this.geometries.push(g);
    return g;
  }

  mat(color: string, emissive = '#000000'): MeshStandardMaterial {
    const m = new MeshStandardMaterial({ color, emissive, roughness: 0.6, metalness: 0.1 });
    this.materials.push(m);
    return m;
  }
}

export class RailCrossingRig {
  /** The crossing's root group. Add it to the scene once. */
  readonly root = new Group();
  private readonly parts = new RailParts();
  /** The two barrier arms, each hinged on the shoulder at the -z side of the road. */
  private readonly arms: Group[] = [];
  /** Lamps: for each warning pole, its red lamp (lit on one phase) and its opposite lamp (lit on the other phase). */
  private readonly lamps: Array<{ mesh: Mesh; material: MeshStandardMaterial; phase: boolean }> = [];
  private readonly train = new Group();
  private readonly periodMeters: number;
  /** Z of the crossing's centre. The train's group sits at the front, so its offset from here is the front's z. */
  private readonly trainBaseZ: number;

  constructor(private readonly layout: RailCrossingLayout, periodMeters: number) {
    this.periodMeters = periodMeters;
    this.trainBaseZ = layout.z;
    this.build();
  }

  get objects(): readonly Group[] {
    return [this.root];
  }

  private build(): void {
    const { x, z, roadHalfWidthMeters: halfWidth, armOffsetMeters: armOffset } = this.layout;
    const hingeZ = z - halfWidth - POST_OUTSET_METERS;
    const armLength = 2 * (halfWidth + POST_OUTSET_METERS);
    const steel = this.parts.mat('#8e959b');
    const redArm = this.parts.mat('#c62828');
    const whiteArm = this.parts.mat('#f5f5f5');

    for (const [dx, colour] of [[-armOffset, redArm], [armOffset, whiteArm]] as const) {
      // Posts at both shoulders: the hinge post on the -z side carries the arm.
      for (const sign of [-1, 1]) {
        const post = new Mesh(this.parts.box(0.24, ARM_HINGE_HEIGHT_METERS + 0.2, 0.24), steel);
        post.position.set(x + dx, (ARM_HINGE_HEIGHT_METERS + 0.2) / 2, z + sign * (halfWidth + POST_OUTSET_METERS));
        this.root.add(post);
      }
      // The arm: a hinge at its base, with the bar extending along +z across the road.
      const hinge = new Group();
      hinge.position.set(x + dx, ARM_HINGE_HEIGHT_METERS, hingeZ);
      const bar = new Mesh(this.parts.box(ARM_THICKNESS_METERS, ARM_THICKNESS_METERS, armLength), colour);
      bar.position.set(0, 0, armLength / 2);
      hinge.add(bar);
      this.root.add(hinge);
      this.arms.push(hinge);
    }

    // Warning lights: a pole on each shoulder, outside the arms, with two lamps side by side.
    for (const [dx, side] of [[-armOffset - SIGNAL_OFFSET_ALONG_METERS, -1], [armOffset + SIGNAL_OFFSET_ALONG_METERS, 1]] as const) {
      const poleZ = z + side * (halfWidth + POST_OUTSET_METERS + 1.5);
      const pole = new Mesh(this.parts.box(0.18, SIGNAL_HEIGHT_METERS, 0.18), steel);
      pole.position.set(x + dx, SIGNAL_HEIGHT_METERS / 2, poleZ);
      this.root.add(pole);
      const head = new Mesh(this.parts.box(0.7, 0.7, 0.4), steel);
      head.position.set(x + dx, SIGNAL_HEIGHT_METERS, poleZ);
      this.root.add(head);
      for (const [offset, phase] of [[-0.18, true], [0.18, false]] as const) {
        const lampMat = this.parts.mat('#4a1613', '#ff2a1f');
        const lamp = new Mesh(this.parts.box(0.28, 0.28, 0.1), lampMat);
        lamp.position.set(x + dx + offset, SIGNAL_HEIGHT_METERS, poleZ + side * 0.22);
        this.root.add(lamp);
        this.lamps.push({ mesh: lamp, material: lampMat, phase });
      }
    }

    // The train: a red locomotive at the front and three carriages behind it. The group's origin is the train's front.
    const carriageColours = ['#d32f2f', '#e8e2d0', '#e8e2d0', '#e8e2d0'];
    const bodyY = TRAIN_BODY_BOTTOM_METERS + TRAIN_BODY_HEIGHT_METERS / 2;
    carriageColours.forEach((colour, index) => {
      const body = new Mesh(
        this.parts.box(2 * RAIL_TRAIN_HALF_WIDTH_METERS, TRAIN_BODY_HEIGHT_METERS, CARRIAGE_LENGTH_METERS - 0.4),
        this.parts.mat(colour),
      );
      body.position.set(x, bodyY, -(index * CARRIAGE_LENGTH_METERS + CARRIAGE_LENGTH_METERS / 2));
      this.train.add(body);
    });
    this.train.visible = false;
    this.root.add(this.train);
  }

  /** Places and animates the crossing for this frame. The car's position is in simulation coordinates. */
  update(feed: RailCrossingRigFeed, carX: number, carZ: number): void {
    const { x, z } = this.layout;
    // The loop repeats the crossing every period: draw the copy nearest the car.
    const kx = Math.round((carX - x) / this.periodMeters);
    const kz = Math.round((carZ - z) / this.periodMeters);
    this.root.position.set(kx * this.periodMeters, 0, kz * this.periodMeters);

    const state = railCrossingAt(this.layout, feed.simSeconds);
    // The arms rest at zero when lowered (flat across the road) and rise to vertical when lifted.
    for (const arm of this.arms) arm.rotation.x = -(Math.PI / 2) * (1 - state.barrier);

    for (const lamp of this.lamps) {
      const lit = state.warning && state.lampOn === lamp.phase;
      lamp.material.emissiveIntensity = lit ? 1.2 : 0;
      lamp.material.color.set(lit ? '#ff2a1f' : '#4a1613');
    }

    if (state.trainFrontZ === null) {
      this.train.visible = false;
    } else {
      this.train.visible = true;
      this.train.position.set(0, 0, state.trainFrontZ - this.trainBaseZ);
    }
  }

  dispose(): void {
    for (const g of this.parts.geometries) g.dispose();
    for (const m of this.parts.materials) m.dispose();
  }
}
