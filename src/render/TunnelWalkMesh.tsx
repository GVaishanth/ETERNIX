import { useEffect, useMemo } from 'react';
import { MeshStandardMaterial } from 'three';
import type { MeshBuffers } from '../world/roadMeshData';
import { toBufferGeometry } from './roadRenderShared';

/** Concrete, the same tone as the walk's instance colour before (0xb8b4aa). */
const TUNNEL_WALK_COLOUR = '#e6e2d6';

/** The tunnel's raised walks from buffers built in tunnelBore.ts. Null buffers draw nothing. */
export function TunnelWalkMesh({ buffers }: { buffers: MeshBuffers | null }) {
  const geometry = useMemo(() => (buffers ? toBufferGeometry(buffers) : null), [buffers]);
  const material = useMemo(() => new MeshStandardMaterial({ color: TUNNEL_WALK_COLOUR, roughness: 1 }), []);
  useEffect(() => {
    return () => {
      geometry?.dispose();
      material.dispose();
    };
  }, [geometry, material]);
  return geometry ? <mesh name="TunnelWalk" geometry={geometry} material={material} /> : null;
}
