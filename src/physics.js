/**
 * Behaviour added on top of Rapier. Bodies opt in through their entity's `data`;
 * main.js installs the hooks. They only need the simulation's world and bodies.
 */

/**
 * Return springs for hinged bodies: for entities with `data.returnSpring` set, the motor of
 * their revolute joint acts as a torsion spring that turns them back toward a rest angle.
 *
 * `data.returnSpring` is `{ joint, stiffness, pivot, angle = 0, dampingRatio = 1 }`:
 * - `joint`: the body's revolute joint, with `MotorModel.ForceBased` so the stiffness is a
 *   real torque per radian rather than an acceleration;
 * - `stiffness`: torque per radian of turn, in simulation units (kg·px²/s² per rad; see
 *   units.js), 0 for none;
 * - `pivot`: the world point the body turns about (where the joint is);
 * - `angle`: the rest angle, in radians;
 * - `dampingRatio`: 1 settles without overshooting.
 *
 * Rapier solves the spring inside its constraint solver, so it stays stable however stiff
 * it is. The damping is worked out again before every step for the body plus the bodies
 * resting on it, so a heavy load settles as smoothly as a light one.
 *
 * @param {import('./simulation.js').Simulation} sim
 * @returns {() => void} Removes the hook.
 */
export function returnSprings(sim) {
  return sim.onBeforeStep(() => {
    for (const entity of sim.entities) {
      const spring = entity.data.returnSpring;
      if (!spring) continue;
      if (!(spring.stiffness > 0)) {
        // Off: a motor with no stiffness and no damping still holds the joint back, so
        // give it no strength at all.
        spring.joint.setMotorMaxForce(0);
        continue;
      }
      const inertia = [entity, ...ridersOf(sim, entity)].reduce((sum, e) => sum + inertiaAbout(e.body, spring.pivot), 0);
      const damping = 2 * (spring.dampingRatio ?? 1) * Math.sqrt(spring.stiffness * inertia);
      spring.joint.setMotorMaxForce(UNLIMITED);
      spring.joint.configureMotorPosition(spring.angle ?? 0, spring.stiffness, damping);
    }
  });
}

/** Rapier's default motor strength: the largest 32-bit float. */
const UNLIMITED = 3.4e38;

/** How close, in px, a contact must be to count as touching. */
const TOUCHING = 1;

/**
 * The moving entities touching `entity` (a cube stacked on a cube is not counted).
 * @param {import('./simulation.js').Simulation} sim
 * @param {import('./simulation.js').Entity} entity
 */
export function ridersOf(sim, entity) {
  const riders = new Set();
  for (const collider of entity.colliders) {
    sim.world.contactPairsWith(collider, (other) => {
      const rider = sim.entityOf(other);
      if (!rider || rider === entity || riders.has(rider) || !rider.body.isDynamic() || rider.body.isSleeping()) return;
      sim.world.contactPair(collider, other, (manifold) => {
        for (let i = 0; i < manifold.numContacts(); i += 1) {
          if (manifold.contactDist(i) <= TOUCHING) {
            riders.add(rider);
            return;
          }
        }
      });
    });
  }
  return [...riders];
}

/** Moment of inertia of a body about a world point. */
function inertiaAbout(body, point) {
  const com = body.worldCom();
  return body.principalInertia() + body.mass() * ((com.x - point.x) ** 2 + (com.y - point.y) ** 2);
}
