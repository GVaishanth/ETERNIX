import { useEffect, useMemo } from 'react';
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute } from 'three';
import { ETERNIX_PROTOTYPE_CONFIG as C } from '../../config/eternixPrototypeConfig';
import { buildHeroCarSpec, type HeroCarSpec, type ShellShape } from './heroCar';
import { buildLoft } from './heroLoft';

/*
 * The hero's own car model. It is original, procedural, and specific to this prototype. It does not use the game's
 * VehicleVisual. The body, glass, and roof are smooth lofts with computed normals, so the paint catches the studio
 * reflections across its curves. The paint comes from the save. Everything is built once, and every geometry and
 * material is disposed on unmount.
 */

const SPEC: HeroCarSpec = buildHeroCarSpec(C.heroCar);
const DEFAULT_PAINT = C.colours.fallbackPaint;

/** Turns a smooth shell into a BufferGeometry with per-vertex normals. */
function loftGeometry(shell: ShellShape): BufferGeometry {
  const mesh = buildLoft({
    ...shell,
    stations: SPEC.stations,
    ringSegments: SPEC.ringSegments,
    exponent: SPEC.superellipseExponent,
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3));
  geometry.setIndex([...mesh.indices]);
  geometry.computeVertexNormals();
  return geometry;
}

interface Geometries {
  readonly body: BufferGeometry;
  readonly glass: BufferGeometry;
  readonly roof: BufferGeometry;
  readonly tyre: CylinderGeometry;
  readonly rim: CylinderGeometry;
  readonly spoke: BoxGeometry;
  readonly arch: CylinderGeometry;
  readonly light: BoxGeometry;
  readonly skirt: BoxGeometry;
}

function createGeometries(spec: HeroCarSpec): Geometries {
  const { wheelRadiusMeters, wheelWidthMeters, rimRadiusMeters } = C.heroCar;
  const skirtLength = spec.skirt.zFrontMeters - spec.skirt.zRearMeters;
  return {
    body: loftGeometry(spec.body),
    glass: loftGeometry(spec.glass),
    roof: loftGeometry(spec.roof),
    tyre: new CylinderGeometry(wheelRadiusMeters, wheelRadiusMeters, wheelWidthMeters, 32),
    rim: new CylinderGeometry(rimRadiusMeters, rimRadiusMeters, wheelWidthMeters + 0.02, 28),
    // Thin across x (it stands proud of the rim face), long along y (radial), and narrow in z.
    spoke: new BoxGeometry(0.03, rimRadiusMeters, 0.04),
    arch: new CylinderGeometry(spec.archRadius, spec.archRadius, 0.02, 32),
    light: new BoxGeometry(1, 1, 1),
    skirt: new BoxGeometry(spec.bodyWidth * spec.skirt.widthFraction, spec.skirt.height, skirtLength),
  };
}

function disposeGeometries(geometries: Geometries): void {
  for (const geometry of Object.values(geometries)) geometry.dispose();
}

interface HeroCarProps {
  /** The car's paint colour from the save. Falls back to the factory red if the value is not usable. */
  readonly paintColor: string;
}

export function HeroCar({ paintColor }: HeroCarProps) {
  const geometries = useMemo(() => createGeometries(SPEC), []);
  useEffect(() => () => disposeGeometries(geometries), [geometries]);

  const paint = paintColor.length > 0 ? paintColor : DEFAULT_PAINT;
  const { rimRadiusMeters, spokeCount, wheelWidthMeters } = C.heroCar;
  const spokeAngles = Array.from({ length: spokeCount }, (_, index) => (index * Math.PI * 2) / spokeCount);

  return (
    <group>
      {/* Paint. Only the body and roof take the save's colour. */}
      <mesh geometry={geometries.body}>
        <meshStandardMaterial color={paint} roughness={0.28} metalness={0.12} />
      </mesh>
      <mesh geometry={geometries.roof}>
        <meshStandardMaterial color={paint} roughness={0.28} metalness={0.12} />
      </mesh>
      <mesh geometry={geometries.glass}>
        <meshStandardMaterial color="#2c4150" roughness={0.12} metalness={0.25} />
      </mesh>
      <mesh geometry={geometries.skirt} position={[0, SPEC.skirt.y, 0]}>
        <meshStandardMaterial color="#111418" roughness={0.5} />
      </mesh>

      {SPEC.lights.map((light, index) => (
        <mesh key={`${light.kind}-${index}`} geometry={geometries.light} position={[light.x, light.y, light.z]} scale={[light.width, light.height, light.depth]}>
          {light.kind === 'head' ? (
            <meshStandardMaterial color="#fff6d5" emissive="#fff1c0" emissiveIntensity={1.2} roughness={0.2} />
          ) : (
            <meshStandardMaterial color="#8a0f10" emissive="#ff2a2a" emissiveIntensity={1} roughness={0.2} />
          )}
        </mesh>
      ))}

      {SPEC.wheels.map((wheel, index) => {
        const outward = wheel.x < 0 ? -1 : 1;
        const faceX = outward * (SPEC.bodyWidth / 2 + 0.005);
        return (
          <group key={`wheel-${index}`} position={[wheel.x, wheel.y, wheel.z]}>
            {/* The dark arch sits flush with the flank, behind the tyre, so the wheel reads as set into the body. */}
            <mesh geometry={geometries.arch} position={[faceX - wheel.x, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <meshStandardMaterial color="#050608" roughness={0.9} />
            </mesh>
            <mesh geometry={geometries.tyre} rotation={[0, 0, Math.PI / 2]}>
              <meshStandardMaterial color="#0c0d0f" roughness={0.9} />
            </mesh>
            {/* The rim is a silver disc just proud of the tyre face. Spokes sit on its outer face, radiating from the hub. */}
            <mesh geometry={geometries.rim} rotation={[0, 0, Math.PI / 2]}>
              <meshStandardMaterial color="#9aa3ad" roughness={0.3} metalness={0.7} />
            </mesh>
            {spokeAngles.map((angle) => (
              <group key={angle} rotation={[angle, 0, 0]}>
                <mesh geometry={geometries.spoke} position={[outward * (wheelWidthMeters / 2 + 0.015), rimRadiusMeters / 2, 0]}>
                  <meshStandardMaterial color="#c9d0d8" roughness={0.3} metalness={0.7} />
                </mesh>
              </group>
            ))}
          </group>
        );
      })}
    </group>
  );
}
