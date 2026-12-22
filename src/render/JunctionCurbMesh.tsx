import { useEffect, useMemo } from 'react';
import { DoubleSide, MeshStandardMaterial } from 'three';
import type { CurbMeshes } from '../world/city/junctionCurbs';
import { COLORS, toBufferGeometry } from './roadRenderShared';

/** The walls of a kerb: the tunnel walk's concrete (TUNNEL_WALK_COLOUR), so the curb reads as the same material. */
const CURB_WALL_COLOUR = '#e6e2d6';
/** The top band of a kerb: the road's yellow marking colour (roadRenderShared COLORS.markingYellow). */
const CURB_BORDER_COLOUR = '#f2c94c';

/**
 * The curved kerbs at the city's streets and intersections, from buffers built in junctionCurbs.ts. The walls take the
 * walk's colour and the top band the yellow border. The kerb is a thin band, so both are drawn double sided. Null draws
 * nothing.
 */
export function JunctionCurbMesh({ buffers }: { buffers: CurbMeshes | null }) {
  const walls = useMemo(() => (buffers?.walls ? toBufferGeometry(buffers.walls) : null), [buffers]);
  const border = useMemo(() => (buffers?.border ? toBufferGeometry(buffers.border) : null), [buffers]);
  const walk = useMemo(() => (buffers?.walk ? toBufferGeometry(buffers.walk) : null), [buffers]);
  // The corner walk lies 5 mm above the junction pad (junctionCurbs.ts WALK_LIFT_METERS). At distance that gap is smaller
  // than the depth buffer's precision, so the two surfaces would flicker. polygonOffset pulls the walk forward in the
  // depth test, the same as the road markings (roadRenderShared.ts). The geometry does not move.
  const walkMaterial = useMemo(
    () =>
      new MeshStandardMaterial({
        color: COLORS.shoulder,
        roughness: 1,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    [],
  );
  const wallMaterial = useMemo(
    () => new MeshStandardMaterial({ color: CURB_WALL_COLOUR, roughness: 1, side: DoubleSide }),
    [],
  );
  const borderMaterial = useMemo(
    () => new MeshStandardMaterial({ color: CURB_BORDER_COLOUR, roughness: 1, side: DoubleSide }),
    [],
  );
  useEffect(() => {
    return () => {
      walls?.dispose();
      border?.dispose();
      walk?.dispose();
      wallMaterial.dispose();
      borderMaterial.dispose();
      walkMaterial.dispose();
    };
  }, [walls, border, walk, wallMaterial, borderMaterial, walkMaterial]);
  return (
    <>
      {walk ? <mesh name="JunctionCurbWalk" geometry={walk} material={walkMaterial} /> : null}
      {walls ? <mesh name="JunctionCurbWalls" geometry={walls} material={wallMaterial} /> : null}
      {border ? <mesh name="JunctionCurbBorder" geometry={border} material={borderMaterial} /> : null}
    </>
  );
}
