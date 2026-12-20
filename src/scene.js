import Matter from 'matter-js';
import { newtonMetresPerDegreeToTorquePerRadian } from './units.js';

const { Bodies, Body, Composite, Constraint } = Matter;

/**
 * Demo content for the template: a seesaw balanced on a triangular pivot.
 * Replace `createScene` with your own world. Coordinates are CSS pixels with
 * (0, 0) at the top-left of the stage; `floorY` is the top of the floor.
 */

export const palette = ['#f4a261', '#2a9d8f', '#e9c46a', '#e76f51', '#8ab4f8'];

const FRAME_COLOR = '#4a5160';

/** The plank's default density: Matter's default, so cubes of similar density can tip it. */
export const DEFAULT_PLANK_DENSITY = 0.001;

/** Default return-spring stiffness at the pivot, in N·m per degree (0 = no spring). */
export const DEFAULT_PIVOT_SPRING = 10;

/**
 * @typedef {object} SeesawOptions
 * @property {number} [left] Length of the left arm, from the pivot to the plank's end, in
 *   CSS pixels. Omitted arms use the default length.
 * @property {number} [right] Length of the right arm.
 * @property {number} [density] The plank's density (mass per square pixel), which sets its
 *   weight. Defaults to DEFAULT_PLANK_DENSITY.
 * @property {number} [spring] Stiffness of the return spring at the pivot, in N·m per degree:
 *   the plank tilts 1° for every `spring` N·m of unbalanced torque. 0 lets it swing freely.
 *   Defaults to DEFAULT_PIVOT_SPRING.
 */

/**
 * @param {import('./simulation.js').StageSize} size
 * @param {SeesawOptions} [seesaw]
 */
export function createScene(size, seesaw = {}) {
  const unit = baseUnit(size);
  return [...createSeesaw(size, unit, seesaw)];
}

/**
 * The seesaw's plank, or undefined if the world has none.
 * @param {Matter.World | Matter.Composite} world
 */
export function findPlank(world) {
  return Composite.allBodies(world).find((body) => body.label === 'seesaw');
}

/**
 * Changes the plank's density, and so its mass, in place: it keeps its tilt and whatever
 * is on it. Matter scales the plank's moment of inertia along with the mass.
 * @param {Matter.Body} plank
 * @param {number} density
 */
export function setPlankDensity(plank, density) {
  if (!(density > 0)) throw new RangeError(`Plank density must be a positive number (got ${density}).`);
  Body.setDensity(plank, density);
}

/**
 * Changes the stiffness of the return spring at the pivot, in N·m per degree (0 = none).
 * @param {Matter.Body} plank
 * @param {number} newtonMetresPerDegree
 */
export function setPivotSpring(plank, newtonMetresPerDegree) {
  if (!(newtonMetresPerDegree >= 0)) {
    throw new RangeError(`Pivot spring stiffness must be 0 or more (got ${newtonMetresPerDegree}).`);
  }
  plank.plugin.returnSpring.stiffness = newtonMetresPerDegreeToTorquePerRadian(newtonMetresPerDegree);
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
 * A cube for the toolbar's cube tool.
 * `size` is the edge length in CSS pixels. `density` is Matter's mass per square pixel:
 * 0.001 is Matter's default and the seesaw plank's default density, so mass = density × size².
 *
 * @param {{ x: number, y: number, size: number, density: number }} options
 */
export function createCube({ x, y, size, density }) {
  if (!(size > 0) || !(density > 0)) {
    throw new RangeError(`Cube size and density must be positive numbers (got ${size}, ${density}).`);
  }
  return Bodies.rectangle(x, y, size, size, {
    label: 'cube',
    density,
    friction: 1, // with holdOnSlopes, a cube grips any slope up to atan(friction) = 45°
    restitution: 0.1,
    chamfer: { radius: Math.min(6, size * 0.12) },
    plugin: { holdOnSlopes: true }, // see holdOnSlopes() in simulation.js
    render: fill(cubeColor(density)),
  });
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
  // The plank's underside sits on the triangle's tip, and the pivot constraint (not a
  // collision) holds it there. The plank and triangle share a negative collision group,
  // so they never collide: whenever the plank overlapped the static tip, Matter's
  // overlap correction kept pushing anything on the plank upward and shapes hopped.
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

function createSeesaw(size, unit, { left, right, density = DEFAULT_PLANK_DENSITY, spring = DEFAULT_PIVOT_SPRING }) {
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
  const pivotGroup = Body.nextGroup(true);

  const pivotTriangle = Bodies.polygon(
    anchorX,
    anchorY,
    3,
    pivotRadius,
    {
      isStatic: true,
      label: "pivotTriangle",
      collisionFilter: { group: pivotGroup },
      render: fill(FRAME_COLOR),
      angle: -0.52
    }
  );

  const seesaw = Bodies.rectangle(
    plankCentreX,
    pivotY,
    seesawWidth,
    seesawHeight,
    {
      label: 'seesaw',
      density: density > 0 ? density : DEFAULT_PLANK_DENSITY,
      frictionAir: 0.002,
      friction: 1,
      // Let contacts overlap up to 0.5 px (default 0.05) before Matter pushes them apart.
      // Otherwise tiny corrections where the plank's end meets the floor fight the pivot,
      // the plank never quite settles, and cubes on it slowly creep.
      slop: 0.5,
      chamfer: { radius: unit * 0.15 },
      collisionFilter: { group: pivotGroup },
      plugin: {
        // Read by the on-screen labels (labels.js).
        seesaw: { leftArm, rightArm, thickness: seesawHeight },
        // A spring at the pivot that turns the plank back toward level (physics.js).
        returnSpring: {
          stiffness: newtonMetresPerDegreeToTorquePerRadian(spring >= 0 ? spring : DEFAULT_PIVOT_SPRING),
          pivot: { x: anchorX, y: pivotY },
          angle: 0,
          dampingRatio: 1,
        },
      },
      render: fill(palette[0]),
    },
  );

  const pivotConstrain = Constraint.create({
    label: "seesawPivot",
    pointA: { x: anchorX, y: pivotY },
    bodyB: seesaw,
    // Where the pivot is on the plank, relative to the plank's centre (Matter rotates
    // this point with the plank).
    pointB: { x: anchorX - plankCentreX, y: 0 },
    stiffness: 1
  });

  return [pivotTriangle, seesaw, pivotConstrain];
} 


function fill(color) {
  return { fillStyle: color, strokeStyle: 'rgba(0, 0, 0, 0.25)', lineWidth: 1 };
}
