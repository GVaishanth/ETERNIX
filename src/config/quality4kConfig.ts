/*
 * The 4K test quality. Used only by the 4K test page (test-4k.html). The game's quality presets (qualityConfig.ts) are
 * unchanged. Presentation budgets only: nothing here touches physics, race rules, or collision.
 */

export const QUALITY_4K = {
  /** Target canvas size in device pixels. */
  width: 3840,
  height: 2160,
  /** Upper bound on the pixel ratio, however small the window. */
  maxPixelRatio: 4,
  /** Shadow map side, texels. */
  shadowMapSize: 4096,
  /** Half the side of the sun's shadow box, metres. It covers the 800 m patch. */
  shadowHalfExtentMeters: 460,
  /** Finer prop shapes than the game's (see CityDetail in CityScenery.tsx). */
  cylinderSegments: 24,
  coneSegments: 12,
  crownDetail: 3,
} as const;

/**
 * Pixel ratio that makes the canvas at least the 4K size, for a window of the given CSS size. The larger of the two
 * ratios is taken, so a wide window still reaches 4K width and a tall one reaches 4K height. Clamped to [1, maxPixelRatio].
 * A window with no size gives 1.
 */
export function pixelRatioFor4K(cssWidth: number, cssHeight: number): number {
  if (!(cssWidth > 0) || !(cssHeight > 0)) return 1;
  const ratio = Math.max(QUALITY_4K.width / cssWidth, QUALITY_4K.height / cssHeight);
  return Math.min(QUALITY_4K.maxPixelRatio, Math.max(1, ratio));
}
