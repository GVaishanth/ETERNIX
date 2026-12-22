# ETERNIX

ETERNIX is a browser 3D open-world street racer. You drive a procedurally built car through a looping city, race rival
drivers, and try to outrun the police. It runs in the browser, with no server and no account.

![ETERNIX front page](docs/assets/screenshots/front-page.png)

![Garage](docs/assets/screenshots/garage.png)

![Gameplay with the HUD](docs/assets/screenshots/gameplay.png)

## Race maps

Where each career race starts, its checkpoints, and its lap line or finish, on the city map. Every race in these maps
passes a checkpoint-teleport test: each gate is crossed in order, every lap is completed, and the race finishes on its
last gate. A skipped checkpoint stops the race from finishing.

**Division 1: Street Origins**

![Division 1 race map](docs/assets/maps/division-1-races.png)

**Division 2: Urban Syndicate**

![Division 2 race map](docs/assets/maps/division-2-races.png)

**Division 3: Highway Collective**

![Division 3 race map](docs/assets/maps/division-3-races.png)

> **Status: development preview.** Some systems are complete and tested. Others are planned and not built. See
> [Known limitations](#known-limitations).

## Features

- **Driving.** A fixed-step simulation of one car with throttle, brake, steering, handbrake, drift, and wheel spin, and a
  chase camera. The car is controlled with the keyboard.
- **Open world.** The default world loops at its edges (`?world=loop`). A finite city is also available (`?world=city`).
  Roads have four 3.6 m lanes.
- **Traffic and rivals.** Traffic cars and rival drivers share the roads.
- **Races.** Free-roam races with checkpoints. A race start needs confirmation.
- **Career.** Race progression. Division 1 is populated. Divisions 2 to 5 are planned only.
- **Police pursuit.** The police detect the car, pursue it, and lose it after an escape and a cooldown.
- **Garage.** Buy from 20 catalogue cars with credits, upgrade in tiers, change the paint, and choose the car you drive.
  Some cars need a career rank before they can be bought. Cars cannot be sold.
- **Minimap.** Shows the route to the next checkpoint or destination.
- **Settings.** Time of day, weather, and a quality setting (keys `N`, `M`, and `U`).
- **Front page.** The ETERNIX front page has the garage showroom, and a loader that checks real readiness before it opens
  the game.
- **Confirmations.** Leaving the game and buying anything in the garage both ask first.

## Technology

Versions are taken from `package.json` and the lockfile.

| Area | Used |
| --- | --- |
| Language | TypeScript 5.9.3, strict mode |
| UI | React 19.3.1 |
| 3D rendering | three.js 0.186.1 with @react-three/fiber 9.8.2 |
| State | zustand 5.0.15 |
| Build | Vite 8.3.4 with @vitejs/plugin-react 6.1.2 |
| Tests | Vitest 4.1.11 |
| Lint | ESLint 10.12.0 with typescript-eslint 8.71.2 |
| Audio | Web Audio API, synthesized in code. No audio files. |

The browser scripts in `tools/` are Python with Playwright. They are used for manual regression checks and are not needed to
play the game.

## Prerequisites

- Node.js 20 or newer (checked with Node 20.20.2; the deployment workflow uses Node 22).
- npm.
- A browser with WebGL.

## Installation and local development

```bash
git clone <repository-url>
cd eternix
npm ci
npm run dev
```

Then open `http://localhost:5173/` for the front page, or `http://localhost:5173/play.html` for the game.

## Build, test, and check

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on port 5173. Includes the diagnostics panel and development-only hooks. |
| `npm run build` | Type-checks, then builds the static site into `dist/`. |
| `npm run preview` | Serves `dist/` on port 4173. |
| `npm run typecheck` | TypeScript check only. |
| `npm run lint` | ESLint over the repository. |
| `npm test` | Unit and integration tests. |
| `npm run check` | Type check, lint, tests, and build. Run it before you push. |

More detail is in [docs/development/SETUP.md](docs/development/SETUP.md).

## Deployment

The game is a static site, and it is set up for GitHub Pages. The workflow in `.github/workflows/deploy-pages.yml` publishes
`dist/` when changes are pushed to `main`. The repository owner must first set **Settings > Pages > Source** to
**GitHub Actions**. See [docs/deployment/GITHUB_PAGES.md](docs/deployment/GITHUB_PAGES.md).

## Controls

These are the controls in the game. The Info panel in the game and on the front page shows the same list.

| Key | Action |
| --- | --- |
| `W` or `↑` | Throttle |
| `S` or `↓` | Brake |
| `A` / `D` or `←` / `→` | Steer |
| `Space` | Handbrake |
| `Esc` | Pause |
| `R` | Reset the car |
| `E` | Confirm a race start |
| `Q` | Cancel a race start |
| `V` | Open the garage |
| `C` | Open the career |
| `N` | Change the time of day |
| `M` | Change the weather |
| `U` | Change the quality setting |
| `Shift` + `` ` `` | Show or hide the diagnostics panel |

The game uses the keyboard only. There is no touch or gamepad input.

## Save data

The game saves to the browser's local storage. No data is sent anywhere.

| Key | What it holds |
| --- | --- |
| `street-racer.save` | The save file: credits, owned cars, upgrades, paint, the active car, and career progress. |
| `street-racer.save.backup` | A backup copy of the save file. |
| `street-racer.settings` | Quality settings. |

The save changes when the garage or career state changes. The position of the car in the current drive is not saved.
Clearing the site's data in the browser removes the save. The keys keep their original names, so existing saves still load.

## Project structure

```
index.html          front page (landing, garage showroom, loader)
play.html           the game page
src/
  prototype/eternix/  front-page code (landing, loader, showroom)
  engine/ simulation/ fixed-step driving simulation (no React)
  render/             three.js renderer and render loop
  world/ traffic/ ai/ pursuit/ race/ career/ garage/ vehicles/ navigation/ audio/
  ui/                 HUD, garage, career, minimap, and the confirmation popup
  state/ config/      zustand stores and tuning values
  save/ input/ diagnostics/ core/
public/             favicon, icons, web manifest, .nojekyll
tools/              Python browser scripts (Playwright)
docs/               architecture, development, deployment, plans, history, assets
```

The architecture overview is in [docs/architecture/OVERVIEW.md](docs/architecture/OVERVIEW.md).

## Known limitations

- **Keyboard only.** There is no touch or gamepad input. A phone or tablet cannot drive the car.
- **Career.** Divisions 2 to 5 are planned, not built.
- **Garage.** Cars cannot be sold.
- **Front page.** The car on the front page is the same procedural model for every save.
- **Driving model.** The handling is tuned for playability. It is not a realistic physics simulation.
- **Performance.** Frame rate has been checked only with software WebGL in headless Chromium. It has not been measured on
  real hardware.
- **Multiplayer.** There is none.
- **Development preview.** Some systems are still being tuned. Expect rough edges.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

Released under the MIT License. See [LICENSE](LICENSE).

## Suggested repository settings

These are not set by the repository. The owner can set them on GitHub:

- **Description:** "ETERNIX: a browser 3D open-world street racer built with TypeScript, React, Three.js, and react-three-fiber."
- **Topics:** `racing-game`, `open-world`, `typescript`, `react-three-fiber`, `threejs`, `webgl`, `browser-game`
- **Social preview:** upload `docs/assets/social-preview.png`.
