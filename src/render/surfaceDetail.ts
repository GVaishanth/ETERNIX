/*
 * Procedural surface detail for the city: window grids on tall buildings, window light at night, and asphalt grain.
 *
 * The materials apply this themselves (CityScenery's box layer and createRoadMaterials), so the game and the 4K test page
 * share one code path.
 *
 * Building facades: the building boxes share one material, and each box's size comes from its instance matrix. The
 * shader reads that size, so window rows and columns are laid out in metres on every building, with no texture
 * stretching. Roofs and the bottom are left alone. Only boxes taller than 9 m get windows: towers, blocks, and
 * warehouses. Houses (6-8 m) and barn walls (6 m) share the same box layer and are left plain.
 *
 * Window light: each building has a random night level at which its lights start to come on (from a hash of its
 * position), so buildings light up at different times during dusk. From the evening preset on, every building is fully
 * lit. Each window in a lit building is lit or dark by a second hash. The shared uniform follows the game's night level
 * (nightLights.ts), so it changes with the time-of-day blend. It is not a per-frame cost.
 *
 * Asphalt: a fine grain and a slow tonal drift, both computed from world position, so the grain does not depend on how
 * each road piece is unwrapped (the road meshes carry no UVs).
 *
 * Road-edge wear is not included: the road meshes have no per-edge data, so the shader cannot tell where a kerb is.
 */
import { MeshStandardMaterial, type IUniform } from 'three';
import { TIME_OF_DAY_PRESETS } from '../config/environmentConfig';
import { lampLevelFor, registerNightLight } from './nightLights';

const WINDOW_BAY_M = 3.4;
const WINDOW_ROW_M = 3.6;
/** The night level by which the last building's lights have started. Buildings start at random levels from 0 to this. */
export const LIGHTS_ON_LATEST = 0.4;
/** The night-level span over which one building's lights fade up. */
export const LIGHTS_FADE_SPAN = 0.05;
/** The night level of the evening preset. Every building is fully lit at or above it. */
export const EVENING_NIGHT_LEVEL = lampLevelFor(TIME_OF_DAY_PRESETS.evening.lampMultiplier);

const HASH = `
float detailHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** The night level at which a building's lights start to come on. seed is in [0, 1). */
export function lightsOnStart(seed: number): number {
  return LIGHTS_ON_LATEST * clamp01(seed);
}

/** How much of a building's lights are on (0..1) at a night level. Mirrors the shader's smoothstep. */
export function buildingLightOn(seed: number, nightLevel: number): number {
  const start = lightsOnStart(seed);
  const t = clamp01((nightLevel - start) / LIGHTS_FADE_SPAN);
  return t * t * (3 - 2 * t);
}

/** The shared night level for the facade shader. The game's night level feeds it, through nightLights. */
export const interiorLightLevel: IUniform<number> = { value: 0 };

let nightLevelFollowed = false;
function followNightLevel(): void {
  if (nightLevelFollowed) return;
  nightLevelFollowed = true;
  registerNightLight((level) => {
    interiorLightLevel.value = level;
  });
}

function patchShader(
  shader: { vertexShader: string; fragmentShader: string },
  vertexBody: string,
  fragmentBody: string,
  varyings: string,
): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${varyings}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertexBody}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${varyings}\n${HASH}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${fragmentBody}`);
}

export function applyFacadeWindows(material: MeshStandardMaterial): void {
  followNightLevel();
  const varyings = [
    'varying vec3 vDetailPos;',
    'varying vec3 vDetailNormal;',
    'varying vec3 vDetailScale;',
    'varying vec2 vDetailOrigin;',
    'uniform float uInteriorLevel;',
  ].join('\n');
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uInteriorLevel = interiorLightLevel;
    patchShader(
      shader,
      `vDetailPos = position;
vDetailNormal = normal;
#ifdef USE_INSTANCING
vDetailScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
vDetailOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
#else
vDetailScale = vec3(1.0);
vDetailOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
#endif`,
      `float detailLit = 0.0;
vec3 dp = vDetailPos * vDetailScale;
float facade = (1.0 - step(0.5, abs(vDetailNormal.y))) * step(9.0, vDetailScale.y);
float onX = step(0.5, abs(vDetailNormal.x));
float hu = mix(dp.x, dp.z, onX);
vec2 cell = vec2(floor(hu / ${WINDOW_BAY_M.toFixed(2)}), floor(dp.y / ${WINDOW_ROW_M.toFixed(2)}));
vec2 f = vec2(fract(hu / ${WINDOW_BAY_M.toFixed(2)}), fract(dp.y / ${WINDOW_ROW_M.toFixed(2)}));
float win = step(0.28, f.x) * step(f.x, 0.72) * step(0.3, f.y) * step(f.y, 0.7);
float tint = detailHash(cell + vDetailScale.xz * 0.37);
vec3 glass = mix(vec3(0.09, 0.13, 0.20), vec3(0.25, 0.33, 0.43), tint);
diffuseColor.rgb = mix(diffuseColor.rgb, glass, facade * win * 0.85);
float start = ${LIGHTS_ON_LATEST.toFixed(3)} * detailHash(vDetailOrigin);
float buildingOn = smoothstep(start, start + ${LIGHTS_FADE_SPAN.toFixed(3)}, uInteriorLevel);
float windowOn = step(0.3, detailHash(cell + vDetailOrigin));
detailLit = facade * win * buildingOn * windowOn;`,
      varyings,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.8, 0.5) * detailLit * 1.2;',
    );
  };
  material.customProgramCacheKey = () => 'test4k-facade-windows-night';
  material.needsUpdate = true;
}

export function applyAsphaltGrain(material: MeshStandardMaterial): void {
  const varyings = 'varying vec3 vDetailWorld;';
  material.onBeforeCompile = (shader) => {
    patchShader(
      shader,
      'vDetailWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      `float grainFine = detailHash(floor(vDetailWorld.xz * 4.0));
float grainCoarse = detailHash(floor(vDetailWorld.xz * 1.2) + 31.0);
float drift = 0.5 + 0.5 * sin(vDetailWorld.x * 0.07 + sin(vDetailWorld.z * 0.05) * 2.0);
diffuseColor.rgb *= 0.93 + 0.10 * grainFine + 0.05 * grainCoarse + 0.03 * drift;`,
      varyings,
    );
  };
  material.customProgramCacheKey = () => 'test4k-asphalt-grain';
  material.needsUpdate = true;
}
