# JS Seesaw: Matter.js template

A starter page for 2D physics in the browser with [Matter.js](https://brm.io/matter-js/) and [Vite](https://vite.dev/).
It opens with a working demo: a seesaw on a triangular pivot with adjustable arms. Add cubes of the
size and density you choose to tip it, and drag them around.

## Requirements

- Node.js 20.19+ or 22.12+ (needed by Vite 8)

## Getting started

```sh
npm install
npm run dev
```

Then open http://localhost:5173.

## Scripts

| Command                 | What it does                                                    |
| ----------------------- | --------------------------------------------------------------- |
| `npm run dev`           | Dev server with hot reload on port 5173                         |
| `npm run build`         | Production build into `dist/`                                   |
| `npm run preview`       | Serves the `dist/` build on port 4173                           |
| `npm run lint`          | ESLint on all JavaScript                                        |
| `npm run validate`      | HTML validation of `index.html` (html-validate)                 |
| `npm run validate:dist` | HTML validation of the built `dist/index.html`                  |
| `npm run check`         | Lint, validate, build, then validate the build: run before a commit |

## Deploying to GitHub Pages

`.github/workflows/deploy.yml` runs `npm run check` on every push to `main` and publishes `dist/`
to GitHub Pages. It only deploys when the checks pass. To run it by hand, use **Run workflow** on
the repository's **Actions** tab. Before the first deploy, set **Settings → Pages → Source** to
**GitHub Actions** in the repository on GitHub.

The site is served from `https://<user>.github.io/<repo>/`. Asset paths in the build are relative
(`base: './'` in `vite.config.js`), so it works under that sub-path or under a custom domain.

## Project layout

```
index.html          Page shell: header, the Seesaw and Cubes control boxes, and the #stage element
public/             Static files copied as-is to the build (favicon.svg, robots.txt)
src/main.js         Entry point: starts the simulation, wires the header buttons and both control boxes
src/simulation.js   Engine, renderer, runner, mouse control, resizing, floor, walls, safe placement
src/physics.js      Engine hooks Matter lacks: holding on slopes, return springs (also run in Node)
src/units.js        kg / N / m / N·m conversions for Matter's unitless values
src/scene.js        Demo content (the seesaw) and createCube(): replace it with your own world
src/labels.js       On-screen labels: plank angle, arm lengths and torques, cube masses
src/style.css       Page styles
```

## Making it your own

- **Change what's in the world:** edit `createScene` in `src/scene.js`. It gets the stage size
  (`width`, `height`, `floorY`) in CSS pixels and returns bodies, constraints or composites.
  It runs again on every **Reset**.
- **Change physics settings:** use `sim.engine` (for example `sim.engine.gravity.y = 0.5`)
  in `src/main.js`.
- **Seesaw arms:** the **Left arm** and **Right arm** sliders in the **Seesaw** box set how far the plank reaches on each
  side of the pivot (CSS px). Releasing a slider rebuilds the seesaw and keeps your cubes. With
  unequal arms the plank's own weight sits off the pivot, so it leans toward the longer arm until
  you balance it: torque is mass × distance from the pivot. Each arm is at least a little longer than
  the pivot is high (so its end can reach the floor) and the plank fits the stage; the slider range
  fits the stage size when the seesaw is rebuilt. In code: `createScene(size, { left, right })`.
- **Seesaw weight:** **Density** in the **Seesaw** box sets the plank's density (mass per px²; default
  0.001, Matter's default), and **Mass** shows the result. A change applies as you type, to the plank
  in place, so it keeps its tilt and the cubes on it. Mass also grows with longer arms, since the
  plank is uniform. In code: `createScene(size, { density })` or `setPlankDensity(plank, density)`.
- **Pivot spring:** **Spring** in the **Seesaw** box sets a return spring at the pivot, in N·m per
  degree (log scale, 1–1000, or off for a free seesaw; default 10). It pulls the plank toward level,
  so instead of tipping all the way the plank tilts by the unbalanced torque ÷ spring: one 1.9 kg
  cube 150 px out (27 N·m) tilts it 2.7° at 10 N·m/°. It's critically damped for the plank plus
  what rests on it, so it settles without swinging: within about 1 s at 100 N·m/°, about 4 s at
  5 N·m/° (Matter gives bodies 4× their physical inertia, so the plank turns slowly). The spring
  is capped at what the plank alone can keep stable: about 11 000 N·m/° for the default plank, far
  above the slider, but a short, very light plank (density 0.0001 on a phone) can reach it, and a
  stiffer setting then acts as the cap. Very heavy cubes (over ~10× the
  plank) on a plank pressed onto the floor make it chatter, spring or not. In code:
  `createScene(size, { spring })`, `setPivotSpring(plank, newtonMetresPerDegree)`, and
  `returnSprings()` in `src/physics.js` for any body with `plugin.returnSpring`.
- **Labels:** the pivot shows the plank's tilt, and each cube its mass, as in the **Cubes** box.
  Under each arm is its length and, in brackets, the torque its load puts on the plank about the
  pivot: each contact's push times its distance from the pivot, from Matter's contact forces,
  smoothed. The arm with more torque goes down (with the spring, by the difference ÷ spring), and a
  cube landing hard shows a brief spike. The plank's own weight isn't counted, so with unequal arms
  the longer one also has its own extra turning effect. Matter has no units, so the labels read its
  mass as kg and its default gravity (1000 px/s²) as 9.81 m/s², which makes 1 m ≈ 102 px for N·m.
  See `src/labels.js`.
- **Add cubes:** set **Size** (CSS px) and **Density** in the **Cubes** box, then press **Add cube** to drop
  one above the centre, or click an empty spot on the stage to put it right there (keep holding to
  drag it). The box shows the cube's mass, which is density × size². The plank's default density is
  0.001 (Matter's default). Cube colour runs from blue (light) to red (heavy).
- **Bodies that shouldn't slide:** Matter.js lets resting bodies creep down slopes whatever their
  friction. Set `plugin: { holdOnSlopes: true }` on a body (cubes have it) and it grips any slope
  up to `atan(friction)`, like real static friction. See `holdOnSlopes()` in `src/physics.js`.
- **Rebuild but keep some bodies:** `sim.rebuild((body) => body.label === 'cube')` rebuilds the
  scene like **Reset** and puts the kept bodies back (lifting any that would overlap).
- **Add bodies at runtime:** `sim.place(body)` puts a body at the nearest free spot at or above its
  position and returns `false` if there's no room, for example
  `sim.place(createCube({ x, y, size: 60, density: 0.004 }))`. `sim.add(...)` adds without checking.
- **Debugging:** in dev mode the simulation is on `window.sim`, so the DevTools console can reach
  `sim.engine`, `sim.world`, `sim.reset()` and so on.

Matter.js is CommonJS, so import the default export and destructure from it:

```js
import Matter from 'matter-js';
const { Bodies, Composite } = Matter;
```
