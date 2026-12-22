import { useEffect, useMemo } from 'react';
import { MeshStandardMaterial } from 'three';
import type { TunnelPortalMeshes } from '../world/city/tunnelPortal';
import { toBufferGeometry } from './roadRenderShared';

/** The portal frame and sign: a grey, weathered concrete with a steel tone. */
const PORTAL_CONCRETE_COLOUR = '#8a9099';
/** The amber lights under the soffit and along the sign's edge, lit from within. */
const PORTAL_LIGHT_COLOUR = '#ffb020';

/**
 * The two tunnel portals (frame, sign, and the amber soffit lights), from buffers built in tunnelPortal.ts. Null buffers
 * draw nothing.
 */
export function TunnelPortalMesh({ portals }: { portals: TunnelPortalMeshes | null }) {
  const concrete = useMemo(() => (portals?.concrete ? toBufferGeometry(portals.concrete) : null), [portals]);
  const light = useMemo(() => (portals?.light ? toBufferGeometry(portals.light) : null), [portals]);
  const concreteMaterial = useMemo(() => new MeshStandardMaterial({ color: PORTAL_CONCRETE_COLOUR, roughness: 0.9 }), []);
  const lightMaterial = useMemo(
    () => new MeshStandardMaterial({ color: PORTAL_LIGHT_COLOUR, emissive: PORTAL_LIGHT_COLOUR, emissiveIntensity: 0.9, roughness: 0.5 }),
    [],
  );
  useEffect(() => {
    return () => {
      concrete?.dispose();
      light?.dispose();
      concreteMaterial.dispose();
      lightMaterial.dispose();
    };
  }, [concrete, light, concreteMaterial, lightMaterial]);
  return (
    <>
      {concrete ? <mesh name="TunnelPortalFrame" geometry={concrete} material={concreteMaterial} /> : null}
      {light ? <mesh name="TunnelPortalLights" geometry={light} material={lightMaterial} /> : null}
    </>
  );
}
