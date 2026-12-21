/**
 * Real-world units for the simulation.
 *
 * Rapier has no fixed units: this project feeds it CSS pixels for lengths, seconds for
 * time and kilograms for mass, so the scene code can work in screen coordinates. Gravity
 * is 1000 px/s² and stands for 9.81 m/s², which fixes the scale: 1 m is 1000 / 9.81 ≈ 102 px.
 * Densities are kilograms per square pixel, so a 44 px cube at 0.001 weighs 1.9 kg.
 */

export const STANDARD_GRAVITY = 9.81; // m/s²

/** Pixels in one metre. */
export const PX_PER_METRE = 1000 / STANDARD_GRAVITY;

/** Gravity in px/s², pointing down the screen. */
export const GRAVITY = STANDARD_GRAVITY * PX_PER_METRE;

/** Newtons in one simulation force unit (kg·px/s²). */
export const NEWTONS_PER_FORCE_UNIT = 1 / PX_PER_METRE;

/** Newton-metres in one simulation torque unit (kg·px²/s²). */
export const NEWTON_METRES_PER_TORQUE_UNIT = 1 / PX_PER_METRE ** 2;

/** A mass as shown on screen: "1.9 kg", "32 kg", "1300 kg" (2 significant digits by default). */
export function formatKilograms(mass, significantDigits = 2) {
  return `${Number(mass.toPrecision(significantDigits))} kg`;
}

/** A spring stiffness in N·m per degree, as simulation torque units per radian. */
export function newtonMetresPerDegreeToTorquePerRadian(newtonMetresPerDegree) {
  return (newtonMetresPerDegree * (180 / Math.PI)) / NEWTON_METRES_PER_TORQUE_UNIT;
}
