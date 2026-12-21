import RAPIER from '@dimforge/rapier2d-compat';
import { newtonMetresPerDegreeToTorquePerRadian } from './units.js';

const { RigidBodyDesc, ColliderDesc, JointData, MotorModel } = RAPIER;

/**
 * Demo content for the template: a seesaw balanced on a triangular pivot.
 * Replace `createScene` with your own world. Coordinates are CSS pixels with
 * (0, 0) at the top-left of the stage and y pointing down; `floorY` is the top of the floor.
 */

export const palette = ['#f4a261', '#2a9d8f', '#e9c46a', '#e76f51', '#8ab4f8'];

const FRAME_COLOR = '#4a5160';

/** The plank's default density, in kg per px²: cubes of similar density can tip it. */
export const DEFAULT_PLANK_DENSITY = 0.001;

/** Default return-spring stiffness at the pivot, in N·m per degree (0 = no spring). */
export const DEFAULT_PIVOT_SPRING = 10;

/**
 * Collision groups for Rapier: the top 16 bits say which groups a collider is in, the
 * bottom 16 which groups it collides with. The plank and the pivot triangle leave each
 * other out; everything else (default 0xffffffff) collides with both.
 */
const PIVOT_GROUP = 0x0002;
const PLANK_GROUP = 0x0004;
const PIVOT_COLLISION_GROUPS = (PIVOT_GROUP << 16) | (0xffff & ~PLANK_GROUP);
const PLANK_COLLISION_GROUPS = (PLANK_GROUP << 16) | (0xffff & ~PIVOT_GROUP);

/**
 * @typedef {object} SeesawOptions
 * @property {number} [left] Length of the left arm, from the pivot to the plank's end, in
 *   CSS pixels. Omitted arms use the default length.
 * @property {number} [right] Length of the right arm.
 * @property {number} [density] The plank's density (kg per square pixel), which sets its
 *   weight. Defaults to DEFAULT_PLANK_DENSITY.
 * @property {number} [spring] Stiffness of the return spring at the pivot, in N·m per degree:
 *   the plank tilts 1° for every `spring` N·m of unbalanced torque. 0 lets it swing freely.
 *   Defaults to DEFAULT_PIVOT_SPRING.
 */

/**
 * @param {import('./simulation.js').Simulation} sim
 * @param {import('./simulation.js').StageSize} size
 * @param {SeesawOptions} [seesaw]
 */
export function createScene(sim, size, seesaw = {}) {
  const unit = baseUnit(size);
  createSeesaw(sim, size, unit, seesaw);
}

/**
 * The seesaw's plank, or undefined if the scene has none.
 * @param {import('./simulation.js').Simulation} sim
 */
export function findPlank(sim) {
  return sim.find('seesaw');
}

/**
 * Changes the plank's density, and so its mass, in place: it keeps its tilt and whatever
 * is on it. Its moment of inertia changes with the mass.
 * @param {import('./simulation.js').Entity} plank
 * @param {number} density
 */
export function setPlankDensity(plank, density) {
  if (!(density > 0)) throw new RangeError(`Plank density must be a positive number (got ${density}).`);
  for (const collider of plank.colliders) collider.setDensity(density);
  plank.body.recomputeMassPropertiesFromColliders();
}

/**
 * Changes the stiffness of the return spring at the pivot, in N·m per degree (0 = none).
 * @param {import('./simulation.js').Entity} plank
 * @param {number} newtonMetresPerDegree
 */
export function setPivotSpring(plank, newtonMetresPerDegree) {
  if (!(newtonMetresPerDegree >= 0)) {
    throw new RangeError(`Pivot spring stiffness must be 0 or more (got ${newtonMetresPerDegree}).`);
  }
  plank.data.returnSpring.stiffness = newtonMetresPerDegreeToTorquePerRadian(newtonMetresPerDegree);
}

/**
 * Shortest, longest and default seesaw arm for a stage of this size, in CSS pixels,
 * rounded to 10 px for the toolbar sliders.
 * @param {import('./simulation.js').StageSize} size
 */
export function seesawArmLimits(size) {
  const unit = baseUnit(size);
  const { min, max, standard } = armRange(size, unit);
  const roundedMax = Math.max(Math.floor(max / 10) * 10, Math.ceil(min / 10) * 10);
  const roundedMin = Math.min(Math.ceil(min / 10) * 10, roundedMax);
  const def = Math.min(roundedMax, Math.max(roundedMin, Math.round(standard / 10) * 10));
  return { min: roundedMin, max: roundedMax, default: def };
}

/**
 * A cube for the toolbar's cube tool, to pass to `sim.place()` or `sim.add()`.
 * `size` is the edge length in CSS pixels. `density` is kg per square pixel, so its mass is
 * density × size² (see cubeMass): 0.001 is the seesaw plank's default density.
 *
 * @param {{ x: number, y: number, size: number, density: number }} options
 * @returns {import('./simulation.js').BodySpec}
 */
export function createCube({ x, y, size, density }) {
  if (!(size > 0) || !(density > 0)) {
    throw new RangeError(`Cube size and density must be positive numbers (got ${size}, ${density}).`);
  }
  return {
    label: 'cube',
    // Continuous collision detection, so a small heavy cube dropped from high up can't
    // pass through the plank in one step.
    body: RigidBodyDesc.dynamic().setTranslation(x, y).setCcdEnabled(true),
    colliders: [
      ColliderDesc.cuboid(size / 2, size / 2)
        .setDensity(density)
        .setFriction(1) // grips any slope up to atan(friction) = 45°
        .setRestitution(0.1),
    ],
    style: { fill: cubeColor(density), cornerRadius: Math.min(6, size * 0.12) },
    data: { size },
  };
}

/** A cube's mass in kg: density × size². */
export function cubeMass(size, density) {
  return density * size * size;
}

/** The density range the cube colours span, on a log scale: blue is light, red is heavy. */
const CUBE_COLOR_DENSITY_RANGE = [0.0002, 0.02];

/** Fill colour for a cube, so heavier cubes are easy to tell apart on the seesaw. */
export function cubeColor(density) {
  const [light, heavy] = CUBE_COLOR_DENSITY_RANGE;
  const t = Math.min(1, Math.max(0, Math.log(density / light) / Math.log(heavy / light)));
  return `hsl(${Math.round(210 - 200 * t)}, 65%, 60%)`;
}

/** Shapes scale with the stage so the scene fits phones and wide screens. */
function baseUnit({ width, height }) {
  return Math.min(44, Math.max(18, Math.min(width, height) / 18));
}

/** Pivot position and frame sizes, shared by createSeesaw() and armRange(). */
function seesawFrame({ width, floorY }, unit) {
  const anchorX = width * 0.5;
  const anchorY = floorY - unit;
  const pivotRadius = unit * 2;
  const seesawHeight = unit / 2;
  // The plank's underside sits on the triangle's tip, and the pivot joint (not a collision)
  // holds it there: the plank and the triangle are in collision groups that skip each other.
  const pivotY = anchorY - pivotRadius - seesawHeight / 2;
  return { anchorX, anchorY, pivotRadius, seesawHeight, pivotY };
}

/**
 * Allowed arm lengths. Each arm must be longer than the pivot is high, or its end could
 * never reach the floor and the plank would swing right round; one extra unit keeps the
 * steepest tilt under about 50°. When level, the plank must fit between the side walls.
 */
function armRange(size, unit) {
  const { pivotY } = seesawFrame(size, unit);
  const min = size.floorY - pivotY + unit;
  const max = Math.max(min, size.width / 2 - unit / 2);
  return { min, max, standard: unit * 7.5 };
}

/**
 * @param {import('./simulation.js').Simulation} sim
 * @param {import('./simulation.js').StageSize} size
 * @param {number} unit
 * @param {SeesawOptions} options
 */
function createSeesaw(sim, size, unit, { left, right, density = DEFAULT_PLANK_DENSITY, spring = DEFAULT_PIVOT_SPRING }) {
  const { anchorX, anchorY, pivotRadius, seesawHeight, pivotY } = seesawFrame(size, unit);
  const { min, max, standard } = armRange(size, unit);
  const clampArm = (length) => Math.min(max, Math.max(min, Number.isFinite(length) ? length : standard));
  const leftArm = clampArm(left);
  const rightArm = clampArm(right);

  // The plank runs from leftArm px left of the pivot to rightArm px right of it, so its
  // centre (and centre of mass) sits off the pivot when the arms differ: the longer arm
  // is heavier and the seesaw leans that way, like a real uneven plank.
  const seesawWidth = leftArm + rightArm;
  const plankCentreX = anchorX + (rightArm - leftArm) / 2;
  const pivot = { x: anchorX, y: pivotY };
  // Where the pivot is on the plank, in the plank's own frame (its centre is the origin).
  const pivotOnPlank = { x: anchorX - plankCentreX, y: 0 };

  // An equilateral triangle, tip up, with its corners pivotRadius from its centre.
  const r = pivotRadius;
  const halfBase = r * Math.cos(Math.PI / 6);
  sim.add({
    label: 'pivotTriangle',
    body: RigidBodyDesc.fixed().setTranslation(anchorX, anchorY),
    colliders: [
      ColliderDesc.triangle({ x: 0, y: -r }, { x: halfBase, y: r / 2 }, { x: -halfBase, y: r / 2 })
        .setCollisionGroups(PIVOT_COLLISION_GROUPS),
    ],
    style: { fill: FRAME_COLOR },
    data: { radius: r },
  });

  // The fixed point the plank turns about. It has no shape, so nothing hits it.
  const anchor = sim.add({ label: 'seesawAnchor', body: RigidBodyDesc.fixed().setTranslation(pivot.x, pivot.y) });

  const plank = sim.add({
    label: 'seesaw',
    body: RigidBodyDesc.dynamic()
      .setTranslation(plankCentreX, pivotY)
      // Rapier lets bodies that barely move fall asleep, and a plank easing toward its
      // spring's rest tilt can move slowly enough to stop short of it.
      .setCanSleep(false)
      .setAngularDamping(0.12),
    colliders: [
      ColliderDesc.cuboid(seesawWidth / 2, seesawHeight / 2)
        .setDensity(density > 0 ? density : DEFAULT_PLANK_DENSITY)
        .setFriction(1)
        .setCollisionGroups(PLANK_COLLISION_GROUPS),
    ],
    style: { fill: palette[0], cornerRadius: unit * 0.15 },
  });

  const joint = sim.world.createImpulseJoint(JointData.revolute({ x: 0, y: 0 }, pivotOnPlank), anchor.body, plank.body, true);
  // ForceBased: the motor's stiffness is a torque per radian, so heavier planks tilt less.
  joint.configureMotorModel(MotorModel.ForceBased);

  // Read by the on-screen labels (labels.js).
  plank.data.seesaw = { leftArm, rightArm, thickness: seesawHeight, pivot, pivotOnPlank };
  // A spring at the pivot that turns the plank back toward level (physics.js).
  plank.data.returnSpring = {
    joint,
    stiffness: newtonMetresPerDegreeToTorquePerRadian(spring >= 0 ? spring : DEFAULT_PIVOT_SPRING),
    pivot,
    angle: 0,
    dampingRatio: 1,
  };
}
