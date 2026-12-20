import Matter from 'matter-js';
import { holdOnSlopes, returnSprings } from './physics.js';

const { Engine, Render, Runner, Composite, Bodies, Body, Events, Mouse, MouseConstraint, Query } = Matter;

/** Thickness of the invisible side walls and the floor, in CSS pixels. */
const WALL_THICKNESS = 120;
/** How much of the floor stays visible at the bottom of the stage. */
const FLOOR_INSET = 24;
/** Dynamic bodies that fall this far below the stage are removed. */
const OUT_OF_BOUNDS_MARGIN = 600;
/** How many quarter-height steps `place()` moves a body up looking for free space. */
const PLACE_ATTEMPTS = 80;

/**
 * @typedef {object} StageSize
 * @property {number} width   Stage width in CSS pixels.
 * @property {number} height  Stage height in CSS pixels.
 * @property {number} floorY  Y coordinate of the top of the floor.
 */

/**
 * Wires up a Matter.js engine, renderer, runner and mouse control inside `container`.
 * The canvas follows the container's size; the floor and walls move with it.
 *
 * @param {HTMLElement} container  Element the canvas is appended to.
 * @param {object} options
 * @param {(size: StageSize) => Matter.Composite | Array<Matter.Body | Matter.Constraint | Matter.Composite>} options.createScene
 *   Builds the bodies for the scene. Called at start and on every reset.
 * @param {string} [options.floorColor]
 */
export function createSimulation(container, { createScene, floorColor = '#2b303b' }) {
  const engine = Engine.create();
  const { world } = engine;

  /** @type {StageSize} */
  let size = measure();
  
  const render = Render.create({
    element: container,
    engine,
    options: {
      width: size.width,
      height: size.height,
      pixelRatio: window.devicePixelRatio || 1,
      background: 'transparent',
      wireframes: false,
    },
  });
  render.canvas.setAttribute('role', 'img');
  render.canvas.setAttribute(
    'aria-label',
    'Physics simulation. Drag the shapes with a mouse or finger.',
  );

  const runner = Runner.create();

  // Mouse.create reads the canvas pixel ratio, so it must come after Render.create.
  // Note: Matter's mouse cancels wheel and touch scrolling over the canvas.
  const mouse = Mouse.create(render.canvas);
  const mouseConstraint = MouseConstraint.create(engine, {
    mouse,
    constraint: { stiffness: 0.2, render: { visible: false } },
  });
  render.mouse = mouse;

  const boundaries = Composite.create({ label: 'boundaries' });
  const scene = Composite.create({ label: 'scene' });
  Composite.add(world, [boundaries, scene, mouseConstraint]);

  Composite.add(boundaries, createBoundaries(size, floorColor));
  Composite.add(scene, createScene(size));

  holdOnSlopes(engine);
  returnSprings(engine);

  // Drop bodies that were thrown out of the stage so they don't pile up forever.
  Events.on(engine, 'afterUpdate', () => {
    const limit = size.height + OUT_OF_BOUNDS_MARGIN;
    for (const body of Composite.allBodies(scene)) {
      if (!body.isStatic && body.position.y > limit) {
        Composite.remove(scene, body, true);
      }
    }
  });

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  // Removes the DOM listeners added by onEmptyPress() when the simulation is destroyed.
  const listeners = new AbortController();

  function measure() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    return { width, height, floorY: height - FLOOR_INSET };
  }

  function resize() {
    const next = measure();
    if (!next.width || !next.height) return;

    const pixelRatio = window.devicePixelRatio || 1;
    if (pixelRatio !== render.options.pixelRatio) {
      // Browser zoom or a move to another monitor changed the pixel density.
      render.options.pixelRatio = pixelRatio;
      mouse.pixelRatio = pixelRatio;
    }

    size = next;
    Render.setSize(render, size.width, size.height);
    Composite.clear(boundaries, false);
    Composite.add(boundaries, createBoundaries(size, floorColor));
  }

  return {
    engine,
    world,
    render,
    runner,
    mouseConstraint,

    /** Current stage size in CSS pixels. */
    get size() {
      return { ...size };
    },

    /** Whether the physics is stepping (rendering always continues). */
    get running() {
      return runner.enabled;
    },

    start() {
      Render.run(render);
      Runner.run(runner, engine);
    },

    /** @param {boolean} running */
    setRunning(running) {
      runner.enabled = running;
    },

    /** Removes everything in the scene and builds it again. */
    reset() {
      Composite.clear(scene, false, true);
      Composite.add(scene, createScene(size));
    },

    /**
     * Builds the scene again like reset(), but keeps the bodies `keep` returns true for.
     * They go back where they were, or to the nearest free spot above if the new scene
     * now fills that space, lowest first so stacks rebuild from the bottom.
     *
     * @param {(body: Matter.Body) => boolean} keep
     * @returns {number} How many kept bodies found no room and were left out.
     */
    rebuild(keep) {
      const kept = Composite.allBodies(scene)
        .filter(keep)
        .sort((a, b) => b.position.y - a.position.y);
      this.reset();
      return kept.filter((body) => !this.place(body)).length;
    },

    /** Adds bodies, constraints or composites to the scene. */
    add(objects) {
      Composite.add(scene, objects);
    },

    /**
     * Adds `body` to the scene at the nearest spot at or above its position where it
     * overlaps nothing, kept between the side walls and above the floor. A body spawned
     * inside another gets shoved out violently by Matter, so this never does that.
     *
     * @param {Matter.Body} body
     * @returns {boolean} `false`, with nothing added, if there was no free spot.
     */
    place(body) {
      const halfWidth = (body.bounds.max.x - body.bounds.min.x) / 2;
      const halfHeight = (body.bounds.max.y - body.bounds.min.y) / 2;
      if (halfWidth * 2 + 2 > size.width) return false;

      // Keep a 1 px gap from the walls and floor so touching edges don't count as overlap.
      Body.setPosition(body, {
        x: Math.min(Math.max(body.position.x, halfWidth + 1), size.width - halfWidth - 1),
        y: Math.min(body.position.y, size.floorY - halfHeight - 1),
      });

      const others = Composite.allBodies(world);
      const step = Math.max(2, halfHeight / 2);
      for (let attempt = 0; attempt < PLACE_ATTEMPTS; attempt += 1) {
        if (Query.collides(body, others).length === 0) {
          Composite.add(scene, body);
          return true;
        }
        Body.translate(body, { x: 0, y: -step });
      }
      return false;
    },

    /**
     * Calls `callback({ x, y })` when the user presses (mouse or touch) a part of the
     * stage with no body under the pointer. Pressing a body still drags it as before.
     *
     * @param {(point: { x: number, y: number }) => void} callback
     */
    onEmptyPress(callback) {
      render.canvas.addEventListener(
        'pointerdown',
        (event) => {
          if (!event.isPrimary || event.button !== 0) return;
          // The render bounds start at (0, 0) at 1:1 scale, so canvas CSS pixels are world units.
          const rect = render.canvas.getBoundingClientRect();
          const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
          if (Query.point(Composite.allBodies(world), point).length === 0) callback(point);
        },
        { signal: listeners.signal },
      );
    },

    /** Number of non-static bodies in the scene. */
    countBodies() {
      return Composite.allBodies(scene).filter((body) => !body.isStatic).length;
    },

    destroy() {
      listeners.abort();
      resizeObserver.disconnect();
      Runner.stop(runner);
      Render.stop(render);
      Mouse.clearSourceEvents(mouse);
      Composite.clear(world, false, true);
      Engine.clear(engine);
      render.canvas.remove();
      render.textures = {};
    },
  };
}

/**
 * A visible floor plus two walls just outside the left and right edges.
 * The walls are tall so bodies thrown upward still come back down inside the stage.
 *
 * @param {StageSize} size
 * @param {string} color
 */
function createBoundaries({ width, height, floorY }, color) {
  const t = WALL_THICKNESS;
  const wallHeight = height * 4;
  const options = { isStatic: true, render: { fillStyle: color } };

  return [
    Bodies.rectangle(width / 2, floorY + t / 2, width + t * 2, t, { ...options, label: 'floor' }),
    Bodies.rectangle(-t / 2, height - wallHeight / 2, t, wallHeight, { ...options, label: 'wall-left' }),
    Bodies.rectangle(width + t / 2, height - wallHeight / 2, t, wallHeight, { ...options, label: 'wall-right' }),
  ];
}
