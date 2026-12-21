import { NEWTON_METRES_PER_TORQUE_UNIT, formatKilograms } from './units.js';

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
 * @param {import('./simulation.js').Simulation} sim
 */
export function attachSeesawLabels(sim) {
  const fontFamily = getComputedStyle(sim.canvas).fontFamily || 'system-ui, sans-serif';

  // Smoothed torque on each arm, for the plank it was measured on.
  let torques = { plank: null, left: 0, right: 0 };

  sim.onAfterStep(() => {
    const seesaw = findSeesaw(sim);
    if (!seesaw) return;
    if (torques.plank !== seesaw.plank) torques = { plank: seesaw.plank, left: 0, right: 0 };

    const measured = measureArmTorques(sim, seesaw);
    const blend = 1 - Math.exp(-(sim.timestep * 1000) / LOAD_SMOOTHING_MS);
    torques.left += (measured.left - torques.left) * blend;
    torques.right += (measured.right - torques.right) * blend;
  });

  sim.onAfterRender((ctx) => {
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';

    const seesaw = findSeesaw(sim);
    if (seesaw) {
      const current = torques.plank === seesaw.plank ? torques : { left: 0, right: 0 };
      drawAngle(ctx, fontFamily, seesaw);
      drawArm(ctx, fontFamily, seesaw, 'left', current.left);
      drawArm(ctx, fontFamily, seesaw, 'right', current.right);
    }

    for (const entity of sim.entities) {
      if (entity.label === 'cube') drawCubeMass(ctx, fontFamily, entity);
    }
  });
}

/**
 * The seesaw's parts, or null if the scene has none.
 * @param {import('./simulation.js').Simulation} sim
 */
export function findSeesaw(sim) {
  const plank = sim.find('seesaw');
  const triangle = sim.find('pivotTriangle');
  if (!plank?.data.seesaw || !triangle) return null;
  return { plank, triangle, ...plank.data.seesaw };
}

/**
 * Torque, in N·m, that the moving bodies touching the plank put on each arm about the pivot
 * during the last step: each contact's push (Rapier's contact impulse ÷ step time) times its
 * distance from the pivot. Contacts are split by which side of the pivot they touch; the
 * floor, other fixed bodies and the plank's own weight are not counted.
 * Positive turns that arm's end down; negative would mean something is lifting the arm.
 *
 * The plank's collider must sit at its body's origin (as createSeesaw makes it), so
 * contact points in the collider's frame are also in the plank's frame.
 *
 * @param {import('./simulation.js').Simulation} sim
 * @param {NonNullable<ReturnType<typeof findSeesaw>>} seesaw
 * @returns {{ left: number, right: number }}
 */
export function measureArmTorques(sim, { plank, pivotOnPlank }) {
  const torques = { left: 0, right: 0 };
  const dt = sim.timestep;
  for (const collider of plank.colliders) {
    sim.world.contactPairsWith(collider, (other) => {
      if (other.parent()?.isFixed()) return;
      sim.world.contactPair(collider, other, (manifold, flipped) => {
        // When flipped, the manifold's "1" side is the other collider and "2" is the plank.
        const normal = flipped ? manifold.localNormal2() : manifold.localNormal1(); // out of the plank
        for (let i = 0; i < manifold.numContacts(); i += 1) {
          const impulse = manifold.contactImpulse(i);
          if (!impulse) continue;
          const point = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i);
          const push = impulse / dt; // force on the plank, pointing into it
          const forceX = -normal.x * push;
          const forceY = -normal.y * push;
          const offsetX = point.x - pivotOnPlank.x;
          const offsetY = point.y - pivotOnPlank.y;
          // Clockwise on screen (y points down) turns the right end down.
          const clockwise = (offsetX * forceY - offsetY * forceX) * NEWTON_METRES_PER_TORQUE_UNIT;
          const side = offsetX < 0 ? 'left' : 'right';
          torques[side] += side === 'left' ? -clockwise : clockwise;
        }
      });
    });
  }
  return torques;
}

/** The plank's tilt, in the lower part of the pivot triangle. */
function drawAngle(ctx, fontFamily, { plank, triangle }) {
  const { radius } = triangle.data;
  const centre = triangle.body.translation();
  const fontSize = clamp(radius * 0.3, 10, 14);
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = TEXT_COLOR;
  const degrees = Math.abs((plank.body.rotation() * 180) / Math.PI);
  ctx.fillText(`${degrees.toFixed(1)}°`, centre.x, centre.y + radius * 0.2);
}

/** "length px (torque … N·m)" under the middle of one arm, turned with the plank. */
function drawArm(ctx, fontFamily, { plank, pivot, leftArm, rightArm, thickness }, side, torque) {
  const length = side === 'left' ? leftArm : rightArm;
  const offset = (side === 'left' ? -length : length) / 2;
  const angle = plank.body.rotation();
  ctx.save();
  ctx.translate(pivot.x + Math.cos(angle) * offset, pivot.y + Math.sin(angle) * offset);
  ctx.rotate(angle);
  ctx.textBaseline = 'top';
  ctx.font = `500 12px ${fontFamily}`;
  const text = `${Math.round(length)} px (torque ${formatNewtonMetres(torque)})`;
  outlinedText(ctx, text, 0, thickness / 2 + 5, TEXT_COLOR);
  ctx.restore();
}

/** The cube's mass on its face, or just above it when the cube is too small for the text. */
function drawCubeMass(ctx, fontFamily, cube) {
  const text = formatKilograms(cube.body.mass());
  const edge = cube.data.size;
  const { x, y } = cube.body.translation();
  const fontSize = 11;
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  // Text that fits inside the cube's inscribed circle stays on the face however it turns.
  const halfDiagonal = Math.hypot(ctx.measureText(text).width / 2, fontSize / 2);
  if (halfDiagonal + 2 <= edge / 2) {
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ON_CUBE_COLOR;
    ctx.fillText(text, x, y);
  } else {
    // Just above the turned cube's highest corner.
    const angle = cube.body.rotation();
    const top = y - ((Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle))) * edge) / 2;
    ctx.textBaseline = 'bottom';
    outlinedText(ctx, text, x, top - 3, TEXT_COLOR);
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
