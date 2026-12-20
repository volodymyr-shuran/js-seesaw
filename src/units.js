/**
 * Real-world units for Matter.js values.
 *
 * Matter has no units. This project reads its mass unit as kilograms and its default
 * gravity (1 × scale 0.001 px/ms², i.e. 1000 px/s²) as 9.81 m/s². That fixes the rest:
 * a mass of 1.9 weighs 18.6 N, and 1 m is 1000 / 9.81 ≈ 102 px.
 */

export const STANDARD_GRAVITY = 9.81; // m/s²

/** Newtons in one Matter force unit (mass × px/ms²). */
export const NEWTONS_PER_FORCE_UNIT = STANDARD_GRAVITY / 0.001;

/** Pixels in one metre. */
export const PX_PER_METRE = 1000 / STANDARD_GRAVITY;

/** Newton-metres in one Matter torque unit (force unit × px). */
export const NEWTON_METRES_PER_TORQUE_UNIT = NEWTONS_PER_FORCE_UNIT / PX_PER_METRE;

/** A mass as shown on screen: "1.9 kg", "32 kg", "1300 kg" (2 significant digits by default). */
export function formatKilograms(mass, significantDigits = 2) {
  return `${Number(mass.toPrecision(significantDigits))} kg`;
}

/** A spring stiffness in N·m per degree, as Matter torque units per radian. */
export function newtonMetresPerDegreeToTorquePerRadian(newtonMetresPerDegree) {
  return (newtonMetresPerDegree * (180 / Math.PI)) / NEWTON_METRES_PER_TORQUE_UNIT;
}
