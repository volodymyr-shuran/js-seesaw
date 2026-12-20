import Matter from 'matter-js';

const { Composite, Events } = Matter;

/**
 * Engine hooks that add behaviour Matter.js lacks. Bodies opt in through `body.plugin`;
 * createSimulation() installs the hooks. They only need an engine, so they also run
 * headless (in Node) for tests.
 */

/**
 * Adds the static friction Matter.js is missing on slopes.
 *
 * In Matter, a resting body creeps down any slope however high its friction: each step
 * gravity moves it straight down into the surface, and the solver pushes it back out at
 * right angles to the surface, which leaves it slightly further downhill. Friction only
 * cancels velocity, so it never undoes that shift.
 *
 * For bodies with `plugin.holdOnSlopes` set, while the body rests on something at a slope
 * its friction can hold (tan θ ≤ friction of the contact), this cancels the part of gravity
 * that pulls it along the surface. Slopes steeper than that still make it slide, and
 * pushes, impacts and dragging work as before.
 *
 * @param {Matter.Engine} engine
 */
export function holdOnSlopes(engine) {
  Events.on(engine, 'beforeUpdate', () => {
    const gx = engine.gravity.x * engine.gravity.scale;
    const gy = engine.gravity.y * engine.gravity.scale;
    const g = Math.hypot(gx, gy);
    if (g === 0) return;

    // For each opted-in body, the contact that holds it up the most.
    const supports = new Map();
    for (const pair of engine.pairs.list) {
      if (!pair.isActive || pair.isSensor || pair.contactCount === 0) continue;
      const { parentA, parentB, normal } = pair.collision;

      for (const body of [parentA, parentB]) {
        if (!body.plugin.holdOnSlopes || body.isStatic || body.isSleeping) continue;

        // Point the contact normal from the support into the body.
        const contact = contactCentre(pair);
        const toBody = normal.x * (body.position.x - contact.x) + normal.y * (body.position.y - contact.y);
        const nx = toBody < 0 ? -normal.x : normal.x;
        const ny = toBody < 0 ? -normal.y : normal.y;
        const lift = -(nx * gx + ny * gy) / g; // 1 on flat ground, 0 against a wall

        const best = supports.get(body);
        if (lift > 0 && (!best || lift > best.lift)) {
          supports.set(body, { nx, ny, lift, friction: pair.friction });
        }
      }
    }

    for (const [body, { nx, ny, friction }] of supports) {
      const into = gx * nx + gy * ny; // gravity pressing into the surface (negative)
      const alongX = gx - into * nx;
      const alongY = gy - into * ny;
      if (Math.hypot(alongX, alongY) > friction * -into) continue; // too steep: let it slide
      body.force.x -= body.mass * alongX;
      body.force.y -= body.mass * alongY;
    }
  });
}

/** Average position of a collision pair's contact points. */
function contactCentre(pair) {
  let x = 0;
  let y = 0;
  for (let i = 0; i < pair.contactCount; i += 1) {
    x += pair.contacts[i].vertex.x;
    y += pair.contacts[i].vertex.y;
  }
  return { x: x / pair.contactCount, y: y / pair.contactCount };
}

/**
 * Torsion springs: for bodies with `plugin.returnSpring` set, a spring at their hinge turns
 * them back toward a rest angle, like a spring-loaded hinge.
 *
 * `plugin.returnSpring` is `{ stiffness, pivot, angle = 0, dampingRatio = 1 }`:
 * - `stiffness`: torque per radian of turn, in Matter units (0 switches the spring off);
 * - `pivot`: the world point the body turns about (where its hinge constraint is);
 * - `angle`: the rest angle, in radians;
 * - `dampingRatio`: 1 settles without overshooting.
 *
 * At rest the spring's torque is exactly −stiffness × turn, so the body tilts by the
 * unbalanced torque ÷ stiffness. The damping turns the body and everything resting on it
 * as one, so a heavy load settles as well as a light one, and has no effect at rest.
 *
 * For stability the spring is applied explicitly and the damping implicitly, with the
 * spring sized for the body alone (the worst case: a load only adds inertia). That caps
 * the stiffness at MAX_SPRING_PER_STEP2 × inertia / dt²; a stiffer setting acts as the cap.
 *
 * @param {Matter.Engine} engine
 */
export function returnSprings(engine) {
  // Each body's angle at the start of the previous step, to measure how far it really turned.
  // (Not angle − anglePrev: Matter stores contact pushes in anglePrev, so that is not 0 even
  // when a loaded body is at rest, and damping it would hold the body short of its rest tilt.)
  const lastAngles = new WeakMap();

  Events.on(engine, 'beforeUpdate', ({ delta }) => {
    const dt = delta || 1000 / 60;
    for (const body of Composite.allBodies(engine.world)) {
      const spring = body.plugin.returnSpring;
      if (!spring || body.isStatic || body.isSleeping) continue;
      const turn = body.angle - (spring.angle ?? 0);
      const spin = body.angle - (lastAngles.get(body) ?? body.angle); // radians per step
      lastAngles.set(body, body.angle);
      if (!(spring.stiffness > 0)) continue;

      // Matter turns a body by torque × dt² / inertia per step, so in per-step units:
      const perStep = body.inertia / (dt * dt);
      const k = Math.min(spring.stiffness / perStep, MAX_SPRING_PER_STEP2);
      body.torque -= k * turn * perStep;

      // Damping, sized for the body plus the bodies riding on it, applied to all of them.
      const { pivot, dampingRatio = 1 } = spring;
      const riders = ridersOf(engine, body);
      const inertia = [body, ...riders].reduce((sum, b) => sum + inertiaAbout(b, pivot), 0);
      const c = 2 * dampingRatio * Math.sqrt((k * perStep * dt * dt) / inertia);
      const slow = -(c / (1 + c)) * spin; // change of spin this step (implicit, so |slow| < |spin|)
      body.torque += slow * perStep;
      for (const rider of riders) {
        // Turn the rider about the pivot by `slow` too: velocity change slow × (−ry, rx).
        const rx = rider.position.x - pivot.x;
        const ry = rider.position.y - pivot.y;
        rider.force.x += (rider.mass * slow * -ry) / (dt * dt);
        rider.force.y += (rider.mass * slow * rx) / (dt * dt);
        rider.torque += (rider.inertia * slow) / (dt * dt);
      }
    }
  });
}

/**
 * Most spring a body may get per step², relative to its own inertia. The step
 * (spin' = spin / (1 + c) − k·turn) is stable for k < 2 + 2 / (1 + c), about 2.5 with
 * critical damping; 1 leaves a wide margin.
 */
const MAX_SPRING_PER_STEP2 = 1;

/** The moving bodies touching `body` (a cube stacked on a cube is not counted). */
function ridersOf(engine, body) {
  const riders = [];
  for (const pair of engine.pairs.list) {
    if (!pair.isActive || pair.isSensor) continue;
    const { parentA, parentB } = pair.collision;
    const other = parentA === body ? parentB : parentB === body ? parentA : null;
    if (other && !other.isStatic && !other.isSleeping && !riders.includes(other)) riders.push(other);
  }
  return riders;
}

/** Moment of inertia of a body about a point. */
function inertiaAbout(body, point) {
  return body.inertia + body.mass * ((body.position.x - point.x) ** 2 + (body.position.y - point.y) ** 2);
}
