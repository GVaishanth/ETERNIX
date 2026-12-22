# ETERNIX landing and loading prototype

Status: development preview. Not linked from the home page or the game. Not in `dist/`. Integration into the default game waits for approval.

## Route

- Run `npm run dev`, then open `/` (for example `http://localhost:5173/`). The ETERNIX landing is `index.html`, the front page.
- `index.html` is the landing; ENTER GAME opens `play.html`, the game. The game's own entry is unchanged.

## Layout and copy

- Wordmark: monoline SVG, centred in the upper third (as in the reference). Under it, the tagline "DRIVE WITHOUT END".
- No header nav. The one garage entry point is the `GARAGE` button under `ENTER GAME`; in the garage the same button reads `LANDING`.
- Primary action: `ENTER GAME`. It runs the real loading steps and then opens `./play.html`.
- Bottom left: `ENTER GAME` with an arrow. Bottom right: real save status only (car, paint, credits, save status) and the keyboard controls.
- No headline, slogan, stats, or invented profile information. The earlier headline "THE CITY NEVER SLEEPS" and its supporting line are removed.
- `GARAGE` toggles an in-page showroom that uses the game's `GaragePreview`.
- `CAREER`, `WORLD MAP`, and `SETTINGS` are not shown. They exist only inside the game (keys C and V). There is no picker or settings screen in the prototype.

## Hero

- Procedural street stage in the game's road dimensions (`heroLayout.ts`, seeded with mulberry32, seed `20261017`). Kerbs, pavements, lane markings, dashes, lamps, buildings, and a small number of lit windows.
- The hero car is an original, procedural model. The body, glass, and roof are smooth lofts (`heroLoft.ts`) with computed normals. `HeroCar.tsx` renders them, the shape is in `heroCar.ts`, and the dimensions and loft settings are in `heroCar` in the config. It is specific to the prototype and does not use the game's `VehicleVisual`. Only the paint comes from the save. It stands in the lane at `CAR_LANE_X`, centred on its length.
- Scene, following the reference's night-city mood with our own assets only: a near row of buildings, a far skyline (taller, denser lit windows), red and white light trails in the lanes (unlit boxes), and a red point light at the tail that lights the road behind the car. Asphalt roughness is lowered for a wet look.
- Lighting: a key light, a hemisphere fill, and studio reflections from `RoomEnvironment` through PMREM (`attachStudioEnvironment`). No glow, bloom, particles, blur, or post-processing.
- Trails sit in a band ahead of the camera (`trailZMinMeters` to `trailZMaxMeters`), so none sits under the lens.
- Camera: a slow drift at rest, a push during loading, and narrow framing on small screens. Tuning is in `src/config/eternixPrototypeConfig.ts`.
- Reduced motion: CSS motion is disabled, and the R3F frameloop runs on demand unless the camera is pushing.

## Files

- `index.html`: the front page (`noindex`, "DRIVE WITHOUT END" tagline).
- `src/config/eternixPrototypeConfig.ts`: all tuning (camera, road, lighting, scenery, timings, colours).
- `src/prototype/eternix/EternixPrototype.tsx`: landing, showroom toggle, entry flow, loader state.
- `src/prototype/eternix/HeroStage.tsx`: the hero scene (R3F).
- `src/prototype/eternix/heroLayout.ts`: pure street layout as box specs.
- `src/prototype/eternix/heroLoft.ts` and `heroLoft.test.ts` (12): the smooth curve sampler and the loft builder. The tests check that every side and cap face points outward.
- `src/prototype/eternix/heroCar.ts` and `heroCar.test.ts` (10): the car's curves, wheels, lights, and skirt.
- `src/prototype/eternix/HeroCar.tsx`: renders the hero car. Builds its geometry once and disposes it on unmount.
- `src/prototype/eternix/Wordmark.tsx`: original SVG wordmark.
- `src/prototype/eternix/readiness.ts`: the pure step runner and `handoffPlan()`.
- `src/prototype/eternix/readinessSteps.ts`: the real loading steps, and `loadGameModules` (memoised `import('../../App')`, shared by the preload and the code step).
- `src/prototype/eternix/once.ts`: `createRetryableOnce`. Failures are not cached, so Retry works.
- `src/prototype/eternix/saveSnapshot.ts`: a read-only save snapshot. It uses the game's load rule with a storage object that refuses writes.
- `src/prototype/eternix/eternix.css`: styles, scoped to `.ex-`. System font stack. Mobile rules at 720 px and below. Reduced-motion override.
- Tests: `readiness.test.ts` (9), `heroLayout.test.ts` (10), `heroLoft.test.ts` (12), `heroCar.test.ts` (10), `once.test.ts` (2), `copy.test.ts` (3). Total 46 in `src/prototype`.

## Loading steps (real work, no timers)

1. Checking graphics: WebGL probe. Failure stops the run and shows the reason.
2. Reading your save: read-only save load.
3. Loading your car: selected car and paint from the save.
4. Loading game code: `import('../../App')`. This is the real module download and evaluation.
5. Preparing the road: `getWorldDefinition('loop')`.

- The game modules are preloaded 900 ms after mount, so a warm entry can skip the loader.
- The loader overlay appears only if the steps are still running after `loaderVisibleAfterMs` (250 ms). Otherwise the page navigates without it.
- Layout: a centred block at the bottom, over a translucent dark panel (no blur). A bar, the count ("3 of 5 ready"), and one cell per real step in a row. There are no percentages and no artificial delays.
- Failure shows the failed step and its message, with Retry and a link to `./play.html`.
- The fade before navigation is 260 ms, and only if the loader was shown.
- When all steps finish, the page opens `./play.html`, which has the game's own loader. The game's loader is the source of truth.

## Verified (see the report for exact commands and results)

- Type check, lint, prototype unit tests, and full `npm run check`.
- Browser: desktop and mobile landing, showroom toggle, reduced motion, console errors, entry into `play.html`, the loader's real steps, the WebGL-disabled error panel, and save-file integrity across a full entry.

## Not done / limitations

- No career or world-select UI. Career and the in-game garage are reached from inside the game (C and V).
- No settings screen. Quality, time of day, and weather are keyboard-cycled in the game.
- The hero is not the in-game city. It is a procedural road stand-in that uses the real car.
- The hero car is one original hatchback silhouette for every saved car. The save's car name and class are shown in the status text, but the hero does not change shape with the selected car model. Only the paint changes.
- The hero is a procedural model. It reads as a rounded, bubble-like hatch, not a sleek or aggressive car. It has no door seams, no interior, and no fine detail such as a diffuser or badging.
- Quality gap: the reference image is a photoreal render. Procedural geometry with standard materials and the studio environment does not reach that. The route is still open. Options are a generated original still, a licensed or original 3D model, or a sustained procedural rebuild. Each needs your decision.
- The showroom uses the existing `GaragePreview`, which is unchanged. At this size it crops the car at the canvas edge in the turn view.
- The light trails are flat boxes. They read as lane lines more than as motion streaks. Real motion blur would need post-processing, which this prototype avoids.
- The far skyline is still faint. The near walls take up much of the upper frame at desktop size.
- Compared with the reference (a photoreal render): the car and the scene are procedural, so the render is clearly stylised. Matching it closely needs an original hero model or still, which is an open decision.
- Save-corruption and newer-build paths are covered by the existing save tests. They are not browser-tested here.
- Keyboard-only input. No touch controls in the game.
- Not measured on real hardware: frame rate, GPU memory, and the first-paint time of the hero.
