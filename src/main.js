import { createSimulation } from './simulation.js';
import { returnSprings } from './physics.js';
import {
  createScene,
  createCube,
  cubeMass,
  cubeColor,
  seesawArmLimits,
  findPlank,
  setPlankDensity,
  setPivotSpring,
  DEFAULT_PLANK_DENSITY,
} from './scene.js';
import { attachSeesawLabels } from './labels.js';
import { formatKilograms } from './units.js';

const stage = document.querySelector('#stage');
const toggleButton = document.querySelector('#toggle-run');
const resetButton = document.querySelector('#reset');
const bodyCount = document.querySelector('#body-count');
const fps = document.querySelector('#fps');

const cubeForm = document.querySelector('#cube-form');
const sizeInput = document.querySelector('#cube-size');
const sizeOutput = document.querySelector('#cube-size-value');
const densityInput = document.querySelector('#cube-density');
const massOutput = document.querySelector('#cube-mass');
const swatch = document.querySelector('#cube-swatch');
const cubeStatus = document.querySelector('#cube-status');
const CUBE_HINT = cubeStatus.textContent;
const seesawStatus = document.querySelector('#seesaw-status');
const SEESAW_HINT = seesawStatus.textContent;

const armControls = {
  left: { input: document.querySelector('#left-arm'), output: document.querySelector('#left-arm-value') },
  right: { input: document.querySelector('#right-arm'), output: document.querySelector('#right-arm-value') },
};

/** Seesaw arm lengths in CSS px; createScene reads them on every reset and rebuild. */
const arms = {
  left: armControls.left.input.valueAsNumber,
  right: armControls.right.input.valueAsNumber,
};

const plankDensityInput = document.querySelector('#plank-density');
const plankMassOutput = document.querySelector('#plank-mass');
/** The plank's density; createScene reads it on every reset and rebuild. */
let plankDensity = plankDensityInput.checkValidity() ? plankDensityInput.valueAsNumber : DEFAULT_PLANK_DENSITY;

const springInput = document.querySelector('#pivot-spring');
const springOutput = document.querySelector('#pivot-spring-value');
/** Pivot spring stiffness in N·m/°; createScene reads it on every reset and rebuild. */
let pivotSpring = springFromSlider(springInput.valueAsNumber);

// Rapier's WebAssembly loads first, so this waits for it.
const sim = await createSimulation(stage, {
  createScene: (simulation, size) => createScene(simulation, size, { ...arms, density: plankDensity, spring: pivotSpring }),
});
sim.canvas.setAttribute(
  'aria-label',
  'Physics simulation of a seesaw. Click an empty spot to add a cube, or drag a body to move it.',
);
returnSprings(sim);
attachSeesawLabels(sim);
sim.start();

toggleButton.addEventListener('click', () => {
  sim.setRunning(!sim.running);
  toggleButton.textContent = sim.running ? 'Pause' : 'Resume';
});

resetButton.addEventListener('click', () => {
  fitArmSliders();
  sim.reset();
  showPlankMass();
});

// Seesaw weight ---------------------------------------------------------------

/** Shows the live plank's mass (it changes with density and with the arm lengths). */
function showPlankMass() {
  const plank = findPlank(sim);
  plankMassOutput.value = plank ? formatKilograms(plank.body.mass(), 3) : '–';
}

// Applied as you type, to the plank in place: it keeps its tilt and the cubes on it.
plankDensityInput.addEventListener('input', () => {
  if (!plankDensityInput.checkValidity()) return; // keep the last valid density
  plankDensity = plankDensityInput.valueAsNumber;
  const plank = findPlank(sim);
  if (plank) setPlankDensity(plank, plankDensity);
  showPlankMass();
});
// On leaving the field with a value it can't use, say why.
plankDensityInput.addEventListener('change', () => plankDensityInput.reportValidity());

// Pivot spring ----------------------------------------------------------------

/**
 * Slider position to spring stiffness in N·m/°: 0 is off, then 1 to 1000 on a log scale
 * (10 steps per ×10), since loads here range from grams to over a tonne.
 */
function springFromSlider(position) {
  return position > 0 ? Number((10 ** ((position - 1) / 10)).toPrecision(2)) : 0;
}

function showSpring() {
  springOutput.value = pivotSpring ? `${pivotSpring} N·m/°` : 'off';
  springInput.setAttribute('aria-valuetext', pivotSpring ? `${pivotSpring} newton-metres per degree` : 'off');
}

// Applied while dragging, to the plank in place.
springInput.addEventListener('input', () => {
  pivotSpring = springFromSlider(springInput.valueAsNumber);
  showSpring();
  const plank = findPlank(sim);
  if (plank) setPivotSpring(plank, pivotSpring);
});
showSpring();

// Seesaw arms -----------------------------------------------------------------

/**
 * Sets the arm sliders' range for the current stage size (a phone has room for much
 * shorter arms than a desktop) and keeps their values, and `arms`, inside it.
 * @param {boolean} [useDefaults] Start both arms at the default length.
 * @returns {boolean} Whether either arm length changed.
 */
function fitArmSliders(useDefaults = false) {
  const limits = seesawArmLimits(sim.size);
  let changed = false;
  for (const [side, { input, output }] of Object.entries(armControls)) {
    const wanted = useDefaults ? limits.default : arms[side];
    const fitted = Math.min(limits.max, Math.max(limits.min, wanted));
    input.min = String(limits.min);
    input.max = String(limits.max);
    input.value = String(fitted);
    output.value = `${fitted} px`;
    changed ||= fitted !== arms[side];
    arms[side] = fitted;
  }
  return changed;
}

if (fitArmSliders(true)) sim.reset();
showPlankMass();

for (const [side, { input, output }] of Object.entries(armControls)) {
  // Update the label while dragging; rebuild the seesaw once the slider is released.
  input.addEventListener('input', () => {
    output.value = `${input.value} px`;
  });
  input.addEventListener('change', () => {
    arms[side] = input.valueAsNumber;
    fitArmSliders();
    const lost = sim.rebuild((entity) => entity.label === 'cube');
    showPlankMass();
    seesawStatus.textContent = lost
      ? `${lost} ${lost === 1 ? 'cube' : 'cubes'} had no room on the new seesaw.`
      : SEESAW_HINT;
  });
}

// Cube tool --------------------------------------------------------------------

/**
 * The cube settings from the toolbar, or `null` if an input is invalid
 * (with `report`, the browser also shows what's wrong next to the input).
 */
function readCubeSettings({ report = false } = {}) {
  const valid = report ? cubeForm.reportValidity() : cubeForm.checkValidity();
  return valid ? { size: sizeInput.valueAsNumber, density: densityInput.valueAsNumber } : null;
}

function updateCubePreview() {
  sizeOutput.value = `${sizeInput.value} px`;
  const settings = readCubeSettings();
  if (settings) {
    massOutput.value = formatKilograms(cubeMass(settings.size, settings.density));
    swatch.style.backgroundColor = cubeColor(settings.density);
  } else {
    massOutput.value = '–';
    swatch.style.backgroundColor = '';
  }
}

function addCube(x, y) {
  const settings = readCubeSettings({ report: true });
  if (!settings) return;
  const placed = sim.place(createCube({ x, y, ...settings }));
  cubeStatus.textContent = placed ? CUBE_HINT : 'No room for that cube there. Try another spot.';
}

cubeForm.addEventListener('input', updateCubePreview);

// "Add cube" drops the cube from just above the top of the stage, centred.
cubeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  addCube(sim.size.width / 2, -sizeInput.valueAsNumber);
});

// Pressing an empty spot puts the cube right there; keep holding to drag it.
sim.onEmptyPress(({ x, y }) => addCube(x, y));

updateCubePreview();

// Refresh the stats twice a second rather than every frame.
let frames = 0;
let windowStart = performance.now();

requestAnimationFrame(function updateStats(now) {
  frames += 1;
  const elapsed = now - windowStart;
  if (elapsed >= 500) {
    fps.textContent = String(Math.round((frames * 1000) / elapsed));
    bodyCount.textContent = String(sim.countBodies());
    frames = 0;
    windowStart = now;
  }
  requestAnimationFrame(updateStats);
});

// Handy in DevTools while developing: `sim.world`, `sim.entities`, `sim.reset()`, `sim.RAPIER`...
if (import.meta.env.DEV) {
  window.sim = sim;
}
