import { useEffect, useMemo } from 'react';
import { MeshStandardMaterial } from 'three';
import type { LaunchSupportMeshes } from '../world/city/launchSupport';
import { toBufferGeometry } from './roadRenderShared';

/** Unpainted concrete, the tone of a pour that has not been finished or painted. */
const SUPPORT_CONCRETE_COLOUR = '#a9a59b';
/** Exposed reinforcing steel: rust-brown, where the rebar stands out of the unfinished slab. */
const SUPPORT_REBAR_COLOUR = '#7a4a2a';

/**
 * The launch lips' supports (deck slab and piers, and the rebar left at the far end), from buffers built in
 * launchSupport.ts. The structure reads as an unfinished road. Null buffers draw nothing.
 */
export function LaunchSupportMesh({ supports }: { supports: LaunchSupportMeshes | null }) {
  const concrete = useMemo(() => (supports?.concrete ? toBufferGeometry(supports.concrete) : null), [supports]);
  const rebar = useMemo(() => (supports?.rebar ? toBufferGeometry(supports.rebar) : null), [supports]);
  const concreteMaterial = useMemo(() => new MeshStandardMaterial({ color: SUPPORT_CONCRETE_COLOUR, roughness: 1 }), []);
  const rebarMaterial = useMemo(() => new MeshStandardMaterial({ color: SUPPORT_REBAR_COLOUR, roughness: 0.9 }), []);
  useEffect(() => {
    return () => {
      concrete?.dispose();
      rebar?.dispose();
      concreteMaterial.dispose();
      rebarMaterial.dispose();
    };
  }, [concrete, rebar, concreteMaterial, rebarMaterial]);
  return (
    <>
      {concrete ? <mesh name="LaunchSupportConcrete" geometry={concrete} material={concreteMaterial} /> : null}
      {rebar ? <mesh name="LaunchSupportRebar" geometry={rebar} material={rebarMaterial} /> : null}
    </>
  );
}
