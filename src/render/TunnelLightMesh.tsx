import { useEffect, useMemo } from 'react';
import { MeshStandardMaterial } from 'three';
import type { MeshBuffers } from '../world/roadMeshData';
import { toBufferGeometry } from './roadRenderShared';

/** Warm white for the ceiling lamps. Always on in the tunnel. */
const LAMP_COLOUR = '#fff1d0';
/** Red for the launch markers at the lips' far ends. */
const MARKER_COLOUR = '#ff1a1a';

/** The tunnel's ceiling lamps and the lips' red markers, from buffers built in tunnelLights.ts. Null draws nothing. */
export function TunnelLightMesh({ lamps, markers }: { lamps: MeshBuffers | null; markers: MeshBuffers | null }) {
  const lampGeometry = useMemo(() => (lamps ? toBufferGeometry(lamps) : null), [lamps]);
  const markerGeometry = useMemo(() => (markers ? toBufferGeometry(markers) : null), [markers]);
  const lampMaterial = useMemo(
    () => new MeshStandardMaterial({ color: LAMP_COLOUR, emissive: LAMP_COLOUR, emissiveIntensity: 1.2, roughness: 0.4 }),
    [],
  );
  const markerMaterial = useMemo(
    () => new MeshStandardMaterial({ color: MARKER_COLOUR, emissive: MARKER_COLOUR, emissiveIntensity: 2, roughness: 0.4 }),
    [],
  );
  useEffect(() => {
    return () => {
      lampGeometry?.dispose();
      markerGeometry?.dispose();
      lampMaterial.dispose();
      markerMaterial.dispose();
    };
  }, [lampGeometry, markerGeometry, lampMaterial, markerMaterial]);
  return (
    <>
      {lampGeometry ? <mesh name="TunnelLamps" geometry={lampGeometry} material={lampMaterial} /> : null}
      {markerGeometry ? <mesh name="LaunchMarkers" geometry={markerGeometry} material={markerMaterial} /> : null}
    </>
  );
}
