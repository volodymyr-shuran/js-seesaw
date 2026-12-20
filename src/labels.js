import Matter from 'matter-js';
import { NEWTONS_PER_FORCE_UNIT, PX_PER_METRE, formatKilograms } from './units.js';

const { Composite, Events } = Matter;

/**
 * Live text drawn over the seesaw demo:
 * - the plank's tilt, on the pivot triangle;
 * - each arm's length and, in brackets, the torque its load puts on the plank about the pivot;
 * - each cube's mass.
 *
 * Units are kg and N·m as defined in units.js (1 m ≈ 102 px).
 */

/** Time constant for smoothing the arm torques, which jitter a little from step to step. */
const LOAD_SMOOTHING_MS = 200;

const TEXT_COLOR = '#e6e8eb';
const OUTLINE_COLOR = '#14171c';
const ON_CUBE_COLOR = '#14171c';

/**
 * @param {ReturnType<typeof import('./simulation.js').createSimulation>} sim
 */
export function attachSeesawLabels(sim) {
  const { engine, render } = sim;
  const fontFamily = getComputedStyle(render.canvas).fontFamily || 'system-ui, sans-serif';

  // Smoothed torque on each arm, for the plank it was measured on.
  let torques = { plank: null, left: 0, right: 0 };

  Events.on(engine, 'afterUpdate', () => {
    const seesaw = findSeesaw(sim.world);
    if (!seesaw) return;
    if (torques.plank !== seesaw.plank) torques = { plank: seesaw.plank, left: 0, right: 0 };

    const measured = measureArmTorques(engine, seesaw);
    const blend = 1 - Math.exp(-engine.timing.lastDelta / LOAD_SMOOTHING_MS);
    torques.left += (measured.left - torques.left) * blend;
    torques.right += (measured.right - torques.right) * blend;
  });

  Events.on(render, 'afterRender', () => {
    const ctx = render.context;
    const ratio = render.options.pixelRatio;
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';

    const seesaw = findSeesaw(sim.world);
    if (seesaw) {
      const current = torques.plank === seesaw.plank ? torques : { left: 0, right: 0 };
      drawAngle(ctx, fontFamily, seesaw);
      drawArm(ctx, fontFamily, seesaw, 'left', current.left);
      drawArm(ctx, fontFamily, seesaw, 'right', current.right);
    }

    for (const body of Composite.allBodies(sim.world)) {
      if (body.label === 'cube') drawCubeMass(ctx, fontFamily, body);
    }
    ctx.restore();
  });
}

/**
 * The seesaw's parts, or null if the scene has none.
 * @param {Matter.World | Matter.Composite} world
 */
export function findSeesaw(world) {
  const bodies = Composite.allBodies(world);
  const plank = bodies.find((body) => body.label === 'seesaw');
  const triangle = bodies.find((body) => body.label === 'pivotTriangle');
  const pivot = Composite.allConstraints(world).find((constraint) => constraint.label === 'seesawPivot');
  if (!plank || !triangle || !pivot || !plank.plugin.seesaw) return null;
  return { plank, triangle, pivot: pivot.pointA, ...plank.plugin.seesaw };
}

/**
 * Torque, in N·m, that the moving bodies touching the plank put on each arm about the pivot
 * during the last step: each contact's push (from the solver's contact impulse ÷ step time²)
 * times its distance from the pivot. Contacts are split by which side of the pivot they
 * touch; the floor, other static bodies and the plank's own weight are not counted.
 * Positive turns that arm's end down; negative would mean something is lifting the arm.
 *
 * @param {Matter.Engine} engine
 * @param {NonNullable<ReturnType<typeof findSeesaw>>} seesaw
 * @returns {{ left: number, right: number }}
 */
export function measureArmTorques(engine, { plank, pivot }) {
  const torques = { left: 0, right: 0 };
  const dt = engine.timing.lastDelta;
  if (!dt) return torques;
  const axisX = Math.cos(plank.angle);
  const axisY = Math.sin(plank.angle);

  for (const pair of engine.pairs.list) {
    if (!pair.isActive || pair.isSensor) continue;
    const { parentA, parentB, normal } = pair.collision;
    const other = parentA === plank ? parentB : parentB === plank ? parentA : null;
    if (!other || other.isStatic) continue;
    // The normal points from parentB to parentA; the push on the plank is towards the plank.
    const towardPlank = parentA === plank ? 1 : -1;

    for (let i = 0; i < pair.contactCount; i += 1) {
      const { vertex, normalImpulse } = pair.contacts[i];
      const push = (-normalImpulse / (dt * dt)) * NEWTONS_PER_FORCE_UNIT;
      const forceX = normal.x * towardPlank * push;
      const forceY = normal.y * towardPlank * push;
      const offsetX = vertex.x - pivot.x;
      const offsetY = vertex.y - pivot.y;
      // Clockwise on screen (y points down) turns the right end down.
      const clockwise = (offsetX * forceY - offsetY * forceX) / PX_PER_METRE;

      const side = offsetX * axisX + offsetY * axisY < 0 ? 'left' : 'right';
      torques[side] += side === 'left' ? -clockwise : clockwise;
    }
  }
  return torques;
}

/** The plank's tilt, in the lower part of the pivot triangle. */
function drawAngle(ctx, fontFamily, { plank, triangle }) {
  const radius = Math.max(...triangle.vertices.map((v) => Math.hypot(v.x - triangle.position.x, v.y - triangle.position.y)));
  const fontSize = clamp(radius * 0.3, 10, 14);
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = TEXT_COLOR;
  const degrees = Math.abs((plank.angle * 180) / Math.PI);
  ctx.fillText(`${degrees.toFixed(1)}°`, triangle.position.x, triangle.position.y + radius * 0.2);
}

/** "length px (torque … N·m)" under the middle of one arm, turned with the plank. */
function drawArm(ctx, fontFamily, { plank, pivot, leftArm, rightArm, thickness }, side, torque) {
  const length = side === 'left' ? leftArm : rightArm;
  const offset = (side === 'left' ? -length : length) / 2;
  ctx.save();
  ctx.translate(pivot.x + Math.cos(plank.angle) * offset, pivot.y + Math.sin(plank.angle) * offset);
  ctx.rotate(plank.angle);
  ctx.textBaseline = 'top';
  ctx.font = `500 12px ${fontFamily}`;
  const text = `${Math.round(length)} px (torque ${formatNewtonMetres(torque)})`;
  outlinedText(ctx, text, 0, thickness / 2 + 5, TEXT_COLOR);
  ctx.restore();
}

/** The cube's mass on its face, or just above it when the cube is too small for the text. */
function drawCubeMass(ctx, fontFamily, cube) {
  const text = formatKilograms(cube.mass);
  const edge = Math.sqrt(cube.area);
  const fontSize = 11;
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  // Text that fits inside the cube's inscribed circle stays on the face however it turns.
  const halfDiagonal = Math.hypot(ctx.measureText(text).width / 2, fontSize / 2);
  if (halfDiagonal + 2 <= edge / 2) {
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ON_CUBE_COLOR;
    ctx.fillText(text, cube.position.x, cube.position.y);
  } else {
    ctx.textBaseline = 'bottom';
    outlinedText(ctx, text, cube.position.x, cube.bounds.min.y - 3, TEXT_COLOR);
  }
}

/** Light text with a dark outline, readable over the plank, the cubes or the background. */
function outlinedText(ctx, text, x, y, color) {
  ctx.lineWidth = 3;
  ctx.strokeStyle = OUTLINE_COLOR;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function formatNewtonMetres(newtonMetres) {
  return formatQuantity(newtonMetres, 'N·m');
}

/** 1 decimal below 100, whole numbers to 9999, then thousands ("12.6 kN"). */
function formatQuantity(value, unit) {
  const size = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (size < 0.05) return `0 ${unit}`;
  if (size >= 10000) return `${sign}${(size / 1000).toFixed(1)} k${unit}`;
  if (size >= 100) return `${sign}${Math.round(size)} ${unit}`;
  return `${sign}${size.toFixed(1)} ${unit}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
