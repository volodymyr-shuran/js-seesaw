# JS Seesaw: Rapier 2D template

A starter page for 2D physics in the browser with [Rapier](https://rapier.rs/) (2D, WebAssembly) and [Vite](https://vite.dev/).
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
src/simulation.js   Rapier world, fixed-step loop, canvas drawing, dragging, resizing, floor, walls, safe placement
src/physics.js      Return springs at hinges, damped for the load they carry
src/units.js        kg / N / m / N·m for a world measured in CSS pixels
src/scene.js        Demo content (the seesaw) and createCube(): replace it with your own world
src/labels.js       On-screen labels: plank angle, arm lengths and torques, cube masses
src/style.css       Page styles
```

## Making it your own

- **Change what's in the world:** edit `createScene` in `src/scene.js`. It gets the simulation and
  the stage size (`width`, `height`, `floorY`) in CSS pixels, and adds bodies with `sim.add()`,
  each described by a Rapier body and its colliders plus how to draw it:

  ```js
  sim.add({
    label: 'ball',
    body: RigidBodyDesc.dynamic().setTranslation(200, 100),
    colliders: [ColliderDesc.ball(30).setDensity(0.001).setRestitution(0.6)],
    style: { fill: '#8ab4f8' },
  });
  ```

  Joints go on `sim.world` (see `createSeesaw()`). It runs again on every **Reset**. Cuboids,
  balls, triangles and convex polygons are drawn; a body without a `style` is invisible.
- **Change physics settings:** use `sim.world` (for example `sim.world.gravity = { x: 0, y: 500 }`)
  in `src/main.js`.
- **Seesaw arms:** the **Left arm** and **Right arm** sliders in the **Seesaw** box set how far the plank reaches on each
  side of the pivot (CSS px). Releasing a slider rebuilds the seesaw and keeps your cubes. With
  unequal arms the plank's own weight sits off the pivot, so it leans toward the longer arm until
  you balance it: torque is mass × distance from the pivot. Each arm is at least a little longer than
  the pivot is high (so its end can reach the floor) and the plank fits the stage; the slider range
  fits the stage size when the seesaw is rebuilt. In code: `createScene(sim, size, { left, right })`.
- **Seesaw weight:** **Density** in the **Seesaw** box sets the plank's density (kg per px²; default
  0.001), and **Mass** shows the result. A change applies as you type, to the plank in place, so it
  keeps its tilt and the cubes on it. Mass also grows with longer arms, since the plank is uniform.
  In code: `createScene(sim, size, { density })` or `setPlankDensity(plank, density)`.
- **Pivot spring:** **Spring** in the **Seesaw** box sets a return spring at the pivot, in N·m per
  degree (log scale, 1–1000, or off for a free seesaw; default 10). It pulls the plank toward level,
  so instead of tipping all the way the plank tilts by the unbalanced torque ÷ spring: one 1.9 kg
  cube 150 px out (28 N·m) tilts it 2.8° at 10 N·m/°. The spring is the motor of the plank's
  revolute joint, which Rapier solves together with the contacts, so any stiffness is stable. Its
  damping is worked out every step for the plank plus what rests on it, so it settles without
  swinging: within about 0.4 s at 100 N·m/°, 2 s at 10 N·m/° and 3 s at 5 N·m/°. Cubes many times
  heavier than the plank rest on it without chattering. In code: `createScene(sim, size, { spring })`,
  `setPivotSpring(plank, newtonMetresPerDegree)`, and `returnSprings(sim)` in `src/physics.js`
  for any body whose entity has `data.returnSpring`.
- **Labels:** the pivot shows the plank's tilt, and each cube its mass, as in the **Cubes** box.
  Under each arm is its length and, in brackets, the torque its load puts on the plank about the
  pivot: each contact's push times its distance from the pivot, from Rapier's contact impulses,
  smoothed. The arm with more torque goes down (with the spring, by the difference ÷ spring), and a
  cube landing hard shows a brief spike. The plank's own weight isn't counted, so with unequal arms
  the longer one also has its own extra turning effect. Rapier takes whatever units it is given:
  here lengths are CSS px, masses kg and gravity 1000 px/s², which stands for 9.81 m/s², so
  1 m ≈ 102 px for N·m. See `src/units.js` and `src/labels.js`.
- **Add cubes:** set **Size** (CSS px) and **Density** in the **Cubes** box, then press **Add cube** to drop
  one above the centre, or click an empty spot on the stage to put it right there (keep holding to
  drag it). The box shows the cube's mass, which is density × size². The plank's default density is
  0.001. Cube colour runs from blue (light) to red (heavy).
- **Dragging:** press any moving body to drag it. The point you hold follows the pointer at the same
  pace however heavy the body is, a body held off-centre swings to hang below that point, and a body
  let go keeps the speed it was thrown at. Tune it with `DRAG_TIME_CONSTANT` and
  `DRAG_SWING_DAMPING` in `src/simulation.js`.
- **Friction:** a resting body stays put on any slope up to `atan(friction)`. Cubes have friction 1,
  so they hold up to 45°. Set it with `ColliderDesc.setFriction()`.
- **Rebuild but keep some bodies:** `sim.rebuild((entity) => entity.label === 'cube')` rebuilds the
  scene like **Reset** and puts the kept bodies back (lifting any that would overlap). Kept entities
  stay the same objects, with new Rapier bodies.
- **Add bodies at runtime:** `sim.place(spec)` puts a body at the nearest free spot at or above its
  position and returns `null` if there's no room, for example
  `sim.place(createCube({ x, y, size: 60, density: 0.004 }))`. `sim.add(spec)` adds without
  checking. Both return the new entity (`{ label, body, colliders, style, data }`).
- **Run code with the physics:** `sim.onBeforeStep(fn)` and `sim.onAfterStep(fn)` run every step
  (60 a second), and `sim.onAfterRender((ctx) => …)` draws over the bodies in CSS pixels.
  `sim.step()` advances one step, also while paused.
- **Debugging:** in dev mode the simulation is on `window.sim`, so the DevTools console can reach
  `sim.world`, `sim.entities`, `sim.reset()` and `sim.RAPIER` (the library).

Rapier is WebAssembly, so it has to load before anything else: `createSimulation()` awaits
`RAPIER.init()`. To use it in another module, import the default export:

```js
import RAPIER from '@dimforge/rapier2d-compat';
const { RigidBodyDesc, ColliderDesc } = RAPIER;
```

The `-compat` package has the WebAssembly inlined, so Vite needs no plugin for it. That makes the
page's script about 1.3 MB gzipped. `@dimforge/rapier2d` loads a separate `.wasm` file and is
smaller, but needs `vite-plugin-wasm`.
