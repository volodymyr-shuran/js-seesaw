import RAPIER from '@dimforge/rapier2d-compat';
import { GRAVITY, PX_PER_METRE } from './units.js';

const { World, RigidBodyDesc, ColliderDesc, ShapeType } = RAPIER;

/** Thickness of the invisible side walls and the floor, in CSS pixels. */
const WALL_THICKNESS = 120;
/** How much of the floor stays visible at the bottom of the stage. */
const FLOOR_INSET = 24;
/** Dynamic bodies that fall this far below the stage are removed. */
const OUT_OF_BOUNDS_MARGIN = 600;
/** How many quarter-height steps `place()` moves a body up looking for free space. */
const PLACE_ATTEMPTS = 80;
/** Physics steps per second. Each step advances the world by 1/STEP_RATE s. */
const STEP_RATE = 60;
/** Most steps run in one animation frame, so a slow frame can't snowball into a slower one. */
const MAX_STEPS_PER_FRAME = 4;
/**
 * A dragged body's grab point closes the gap to the pointer with this time constant, in
 * seconds, however heavy the body is.
 */
const DRAG_TIME_CONSTANT = 0.05;
/** How fast a dragged body's swing about the grab point dies away, per second. */
const DRAG_SWING_DAMPING = 8;
/** Outline drawn round every shape unless its style says otherwise. */
const DEFAULT_STROKE = 'rgba(0, 0, 0, 0.25)';

/**
 * @typedef {object} StageSize
 * @property {number} width   Stage width in CSS pixels.
 * @property {number} height  Stage height in CSS pixels.
 * @property {number} floorY  Y coordinate of the top of the floor.
 */

/**
 * What `sim.add()` and `sim.place()` create: a rigid body, its colliders, and how to draw it.
 * Positions are CSS pixels with (0, 0) at the top-left of the stage and y pointing down.
 *
 * @typedef {object} BodySpec
 * @property {string} label  A name to find the body by, e.g. 'cube'.
 * @property {RAPIER.RigidBodyDesc} body  Where the body starts and how it moves.
 * @property {RAPIER.ColliderDesc[]} [colliders]  Its shapes; their density sets its mass.
 * @property {BodyStyle} [style]  How to draw it. Without one the body is invisible.
 * @property {Record<string, any>} [data]  Anything else to keep with the body.
 */

/**
 * @typedef {object} BodyStyle
 * @property {string} fill
 * @property {string | null} [stroke]  Outline colour; null for none.
 * @property {number} [cornerRadius]  Rounds the corners of cuboids when drawn, in px.
 */

/**
 * A body in the simulation, as `sim.add()` returns it.
 *
 * @typedef {object} Entity
 * @property {string} label
 * @property {RAPIER.RigidBody} body
 * @property {RAPIER.Collider[]} colliders
 * @property {BodyStyle | undefined} style
 * @property {Record<string, any>} data
 * @property {BodySpec} spec  What it was made from (used to put it back on `rebuild()`).
 * @property {boolean} removed  True once it has left the simulation: its body and colliders
 *   are then freed and must not be used.
 */

/**
 * Sets up a Rapier world, a canvas that draws it, a fixed-step loop and pointer dragging
 * inside `container`. The canvas follows the container's size; the floor and walls move
 * with it. Rapier's WebAssembly loads first, so this is async.
 *
 * @param {HTMLElement} container  Element the canvas is appended to.
 * @param {object} options
 * @param {(sim: Simulation, size: StageSize) => void} options.createScene
 *   Adds the scene's bodies with `sim.add()` (and any joints on `sim.world`). Called at
 *   start and on every reset.
 * @param {string} [options.floorColor]
 */
export async function createSimulation(container, { createScene, floorColor = '#2b303b' }) {
  await RAPIER.init();

  const world = new World({ x: 0, y: GRAVITY });
  world.timestep = 1 / STEP_RATE;
  // Lengths are pixels: scale Rapier's tolerances (contact distances, sleep speeds) to match.
  world.lengthUnit = PX_PER_METRE;

  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Physics simulation. Drag the shapes with a mouse or finger.');
  container.append(canvas);
  const ctx = canvas.getContext('2d');

  /** @type {StageSize} */
  let size = measure();
  let pixelRatio = window.devicePixelRatio || 1;

  /** Scene bodies, in the order they are drawn. @type {Entity[]} */
  const entities = [];
  /** The floor and walls. @type {Entity[]} */
  const boundaries = [];
  /** @type {Map<number, Entity>} */
  const entityByCollider = new Map();

  const hooks = { beforeStep: new Set(), afterStep: new Set(), afterRender: new Set() };
  const emptyPressCallbacks = new Set();

  // Pointer dragging: before each step the grabbed point of the body is sped toward the
  // pointer (see pullTowardPointer()).
  /** @type {{ entity: Entity, local: { x: number, y: number }, pointerId: number } | null} */
  let drag = null;
  let pointer = { x: 0, y: 0 };

  let running = true;
  let rafId = 0;
  let lastTime;
  let accumulator = 0;

  // Removes the DOM listeners when the simulation is destroyed.
  const listeners = new AbortController();
  const { signal } = listeners;

  function measure() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    return { width, height, floorY: height - FLOOR_INSET };
  }

  function resize() {
    const next = measure();
    if (!next.width || !next.height) return;
    size = next;
    // Browser zoom or a move to another monitor can change the pixel density.
    pixelRatio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * pixelRatio);
    canvas.height = Math.round(size.height * pixelRatio);
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    createBoundaries();
  }

  /** A visible floor plus two tall walls just outside the left and right edges. */
  function createBoundaries() {
    for (const entity of [...boundaries]) removeEntity(entity, boundaries);
    const { width, height, floorY } = size;
    const t = WALL_THICKNESS;
    const wallHeight = height * 4;
    const box = (label, x, y, w, h, style) =>
      addEntity({ label, body: RigidBodyDesc.fixed().setTranslation(x, y), colliders: [ColliderDesc.cuboid(w / 2, h / 2)], style }, boundaries);
    box('floor', width / 2, floorY + t / 2, width + t * 2, t, { fill: floorColor });
    // Tall, so bodies thrown upward still come back down inside the stage.
    box('wall-left', -t / 2, height - wallHeight / 2, t, wallHeight);
    box('wall-right', width + t / 2, height - wallHeight / 2, t, wallHeight);
  }

  /**
   * Creates the spec's body and colliders. With `entity`, refills that removed entity
   * instead of making a new one, so references to it stay good (see rebuild()).
   * @param {BodySpec} spec @param {Entity[]} list @param {Entity} [entity]
   */
  function addEntity(spec, list, entity) {
    const body = world.createRigidBody(spec.body);
    const colliders = (spec.colliders ?? []).map((desc) => world.createCollider(desc, body));
    const data = entity?.data ?? spec.data ?? {};
    spec.data = data;
    /** @type {Entity} */
    const added = Object.assign(entity ?? {}, { label: spec.label, body, colliders, style: spec.style, data, spec, removed: false });
    for (const collider of colliders) entityByCollider.set(collider.handle, added);
    list.push(added);
    return added;
  }

  /** @param {Entity} entity @param {Entity[]} list */
  function removeEntity(entity, list) {
    // Removing the body also removes its colliders and joints.
    if (drag?.entity === entity) endDrag();
    for (const collider of entity.colliders) entityByCollider.delete(collider.handle);
    world.removeRigidBody(entity.body);
    list.splice(list.indexOf(entity), 1);
    entity.removed = true;
  }

  /**
   * Adds the spec's body at the nearest spot at or above its position where it overlaps
   * nothing (see sim.place()). With `entity`, refills that removed entity.
   * @param {BodySpec} spec @param {Entity} [entity]
   */
  function placeSpec(spec, entity) {
    const { x, y } = spec.body.translation;
    const bounds = specBounds(spec, x, y);
    const halfHeight = (bounds.maxY - bounds.minY) / 2;
    if (bounds.maxX - bounds.minX + 2 > size.width) return null;

    // Keep a 1 px gap from the walls and floor so touching edges don't count as overlap.
    const dx = Math.max(1 - bounds.minX, Math.min(0, size.width - 1 - bounds.maxX));
    const dy = Math.min(0, size.floorY - 1 - bounds.maxY);
    const px = x + dx;
    let py = y + dy;
    const stepUp = Math.max(2, halfHeight / 2);
    for (let attempt = 0; attempt < PLACE_ATTEMPTS; attempt += 1) {
      if (!overlapsAnything(spec, px, py)) {
        spec.body.setTranslation(px, py);
        return addEntity(spec, entities, entity);
      }
      py -= stepUp;
    }
    return null;
  }

  function stepWorld() {
    for (const hook of hooks.beforeStep) hook();
    if (drag) pullTowardPointer();
    world.step();

    // Drop bodies that were thrown out of the stage so they don't pile up forever.
    const limit = size.height + OUT_OF_BOUNDS_MARGIN;
    for (const entity of [...entities]) {
      if (entity.body.isDynamic() && entity.body.translation().y > limit) removeEntity(entity, entities);
    }
    for (const hook of hooks.afterStep) hook();
  }

  function frame(now) {
    rafId = requestAnimationFrame(frame);
    if ((window.devicePixelRatio || 1) !== pixelRatio) resize();

    // Fixed steps: as many as the time since the last frame holds, carrying the remainder.
    const stepMs = 1000 / STEP_RATE;
    const elapsed = lastTime === undefined ? stepMs : Math.min(now - lastTime, 250);
    lastTime = now;
    if (running) {
      accumulator += elapsed;
      let steps = 0;
      while (accumulator >= stepMs && steps < MAX_STEPS_PER_FRAME) {
        stepWorld();
        accumulator -= stepMs;
        steps += 1;
      }
      if (steps === MAX_STEPS_PER_FRAME) accumulator = Math.min(accumulator, stepMs);
    } else {
      accumulator = 0;
    }
    draw();
  }

  function draw() {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    for (const entity of boundaries) drawEntity(ctx, entity);
    for (const entity of entities) drawEntity(ctx, entity);
    // Hooks draw in CSS pixels, on top of the bodies.
    for (const hook of hooks.afterRender) {
      ctx.save();
      hook(ctx);
      ctx.restore();
    }
  }

  // Picking and overlap tests go over the colliders directly rather than through Rapier's
  // scene queries, which only see bodies added before the last step. There are few bodies.

  /** The topmost entity with a collider under `point` that `test` accepts, or null. */
  function entityAt(point, test = () => true) {
    for (const list of [entities, boundaries]) {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const entity = list[i];
        if (test(entity) && entity.colliders.some((collider) => collider.containsPoint(point))) return entity;
      }
    }
    return null;
  }

  /** Whether the spec's colliders, with its body at (x, y), would overlap any collider. */
  function overlapsAnything(spec, x, y) {
    const angle = spec.body.rotation;
    for (const desc of spec.colliders ?? []) {
      const pose = colliderPose(desc, x, y, angle);
      for (const handle of entityByCollider.keys()) {
        if (world.getCollider(handle).intersectsShape(desc.shape, pose.position, pose.rotation)) return true;
      }
    }
    return false;
  }

  /** The point on the stage under a pointer event, in CSS pixels. */
  function stagePoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  /** @param {Entity} entity @param {{ x: number, y: number }} point @param {number} pointerId */
  function startDrag(entity, point, pointerId) {
    const { body } = entity;
    pointer = point;
    drag = { entity, local: toLocal(body, point), pointerId };
    body.wakeUp();
    canvas.classList.add('is-dragging');
  }

  function endDrag() {
    if (!drag) return;
    drag = null;
    canvas.classList.remove('is-dragging');
  }

  /**
   * Gives the grabbed point the velocity that would close its gap to the pointer within
   * DRAG_TIME_CONSTANT, through an impulse at that point sized by the body's mass and
   * inertia: heavy and light bodies follow alike, a body held off-centre swings to hang
   * below the grab point, and one let go keeps the speed it was thrown at. Then the swing
   * about the grab point is damped, keeping that point's velocity.
   */
  function pullTowardPointer() {
    const { body } = drag.entity;
    const grab = toWorld(body, drag.local);
    const com = body.worldCom();
    const rx = grab.x - com.x;
    const ry = grab.y - com.y;
    const v = body.linvel();
    const spin = body.angvel();
    // The grab point's velocity, and the change that would make it head for the pointer.
    const pointX = v.x - spin * ry;
    const pointY = v.y + spin * rx;
    const dvx = (pointer.x - grab.x) / DRAG_TIME_CONSTANT - pointX;
    const dvy = (pointer.y - grab.y) / DRAG_TIME_CONSTANT - pointY;
    // An impulse J at r changes the point's velocity by K·J, K = 1/m + [r⊥][r⊥]ᵀ / inertia.
    const invMass = 1 / body.mass();
    const invInertia = 1 / body.principalInertia();
    const k11 = invMass + ry * ry * invInertia;
    const k12 = -rx * ry * invInertia;
    const k22 = invMass + rx * rx * invInertia;
    const det = k11 * k22 - k12 * k12;
    if (!(det > 0)) return;
    const jx = (k22 * dvx - k12 * dvy) / det;
    const jy = (k11 * dvy - k12 * dvx) / det;
    const newSpin = (spin + (rx * jy - ry * jx) * invInertia) / (1 + world.timestep * DRAG_SWING_DAMPING);
    body.setAngvel(newSpin, true);
    body.setLinvel({ x: pointX + dvx + newSpin * ry, y: pointY + dvy - newSpin * rx }, true);
  }

  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isPrimary || event.button !== 0 || drag) return;
      const point = stagePoint(event);
      const isMovable = (entity) => entity.body.isDynamic();
      let target = entityAt(point, isMovable);
      if (!target && !entityAt(point)) {
        for (const callback of emptyPressCallbacks) callback(point);
        target = entityAt(point, isMovable); // a callback may have put a body here: drag it straight away
      }
      if (!target) return;
      event.preventDefault();
      canvas.setPointerCapture(event.pointerId);
      startDrag(target, point, event.pointerId);
    },
    { signal },
  );
  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (drag?.pointerId === event.pointerId) pointer = stagePoint(event);
    },
    { signal },
  );
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(
      type,
      (event) => {
        if (drag?.pointerId === event.pointerId) endDrag();
      },
      { signal },
    );
  }

  const resizeObserver = new ResizeObserver(resize);

  /** The simulation's public interface, also handed to `createScene`. */
  const sim = {
    RAPIER,
    world,
    canvas,

    /** Current stage size in CSS pixels. */
    get size() {
      return { ...size };
    },

    /** Seconds of simulated time per step. */
    get timestep() {
      return world.timestep;
    },

    /** The scene's bodies, in drawing order (the floor and walls are not included). */
    get entities() {
      return [...entities];
    },

    /** Whether the physics is stepping (drawing always continues). */
    get running() {
      return running;
    },

    start() {
      if (!rafId) rafId = requestAnimationFrame(frame);
    },

    /** @param {boolean} value */
    setRunning(value) {
      running = value;
    },

    /** Advances the physics by one step, also while paused (the next frame draws it). */
    step() {
      stepWorld();
    },

    /** Removes everything in the scene and builds it again. */
    reset() {
      endDrag();
      for (const entity of [...entities]) removeEntity(entity, entities);
      createScene(sim, { ...size });
    },

    /**
     * Builds the scene again like reset(), but keeps the bodies `keep` returns true for.
     * They go back where they were, moving as they were, or to the nearest free spot above
     * if the new scene now fills that space, lowest first so stacks rebuild from the bottom.
     * A kept entity stays the same object, with a new body; one left out is `removed`.
     *
     * @param {(entity: Entity) => boolean} keep
     * @returns {number} How many kept bodies found no room and were left out.
     */
    rebuild(keep) {
      const kept = entities
        .filter(keep)
        .sort((a, b) => b.body.translation().y - a.body.translation().y)
        .map((entity) => {
          const { body, spec } = entity;
          const { x, y } = body.translation();
          const velocity = body.linvel();
          spec.body.setTranslation(x, y).setRotation(body.rotation()).setLinvel(velocity.x, velocity.y).setAngvel(body.angvel());
          return entity;
        });
      sim.reset();
      return kept.filter((entity) => !placeSpec(entity.spec, entity)).length;
    },

    /**
     * Adds a body to the scene as described, without checking for room.
     * @param {BodySpec} spec
     * @returns {Entity}
     */
    add(spec) {
      return addEntity(spec, entities);
    },

    /** Removes a body (and its joints) from the scene. @param {Entity} entity */
    remove(entity) {
      if (entities.includes(entity)) removeEntity(entity, entities);
    },

    /** The first scene body with this label, or undefined. @param {string} label */
    find(label) {
      return entities.find((entity) => entity.label === label);
    },

    /** The entity a collider belongs to, or undefined. @param {RAPIER.Collider} collider */
    entityOf(collider) {
      return entityByCollider.get(collider.handle);
    },

    /**
     * Adds a body at the nearest spot at or above its position where it overlaps nothing,
     * kept between the side walls and above the floor. A body spawned inside another gets
     * shoved out violently, so this never does that.
     *
     * @param {BodySpec} spec
     * @returns {Entity | null} The new body, or null, with nothing added, if there was no free spot.
     */
    place(spec) {
      return placeSpec(spec);
    },

    /**
     * Calls `callback({ x, y })` when the user presses (mouse or touch) a part of the
     * stage with no body under the pointer. Pressing a body drags it. If the callback adds
     * a body under the pointer, that body is dragged straight away.
     *
     * @param {(point: { x: number, y: number }) => void} callback
     */
    onEmptyPress(callback) {
      emptyPressCallbacks.add(callback);
      return () => emptyPressCallbacks.delete(callback);
    },

    /** Runs `hook()` before every physics step. Returns a function that removes it. */
    onBeforeStep(hook) {
      hooks.beforeStep.add(hook);
      return () => hooks.beforeStep.delete(hook);
    },

    /** Runs `hook()` after every physics step. Returns a function that removes it. */
    onAfterStep(hook) {
      hooks.afterStep.add(hook);
      return () => hooks.afterStep.delete(hook);
    },

    /** Runs `hook(ctx)` after the bodies are drawn, with ctx scaled to CSS pixels. */
    onAfterRender(hook) {
      hooks.afterRender.add(hook);
      return () => hooks.afterRender.delete(hook);
    },

    /** Number of moving bodies in the scene. */
    countBodies() {
      return entities.filter((entity) => entity.body.isDynamic()).length;
    },

    destroy() {
      cancelAnimationFrame(rafId);
      rafId = 0;
      listeners.abort();
      resizeObserver.disconnect();
      world.free();
      canvas.remove();
    },
  };

  resize();
  resizeObserver.observe(container);
  createScene(sim, { ...size });
  return sim;
}

/** @typedef {Awaited<ReturnType<typeof createSimulation>>} Simulation */

/** A point in the body's own frame, in world coordinates. */
function toWorld(body, local) {
  const { x, y } = body.translation();
  const angle = body.rotation();
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: x + local.x * cos - local.y * sin, y: y + local.x * sin + local.y * cos };
}

/** A world point in the body's own frame (the frame joint anchors use). */
function toLocal(body, point) {
  const { x, y } = body.translation();
  const angle = body.rotation();
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - x;
  const dy = point.y - y;
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

/** Where a collider described by `desc` sits when its body is at (x, y), turned by `angle`. */
function colliderPose(desc, x, y, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const { x: ox, y: oy } = desc.translation;
  return { position: { x: x + ox * cos - oy * sin, y: y + ox * sin + oy * cos }, rotation: angle + desc.rotation };
}

/** The axis-aligned box round a spec's colliders with its body at (x, y). */
function specBounds(spec, x, y) {
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const desc of spec.colliders ?? []) {
    const { position, rotation } = colliderPose(desc, x, y, spec.body.rotation);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const { points, radius } = outline(desc.shape);
    for (const p of points) {
      const wx = position.x + p.x * cos - p.y * sin;
      const wy = position.y + p.x * sin + p.y * cos;
      bounds.minX = Math.min(bounds.minX, wx - radius);
      bounds.maxX = Math.max(bounds.maxX, wx + radius);
      bounds.minY = Math.min(bounds.minY, wy - radius);
      bounds.maxY = Math.max(bounds.maxY, wy + radius);
    }
  }
  if (bounds.minX === Infinity) return { minX: x, minY: y, maxX: x, maxY: y };
  return bounds;
}

/**
 * A shape as polygon corners in its own frame plus a rounding radius around them
 * (a ball is one point with its radius). Unsupported shapes give no points.
 */
function outline(shape) {
  switch (shape.type) {
    case ShapeType.Ball:
      return { points: [{ x: 0, y: 0 }], radius: shape.radius };
    case ShapeType.Cuboid:
    case ShapeType.RoundCuboid: {
      const { x: hx, y: hy } = shape.halfExtents;
      const points = [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }];
      return { points, radius: shape.borderRadius ?? 0 };
    }
    case ShapeType.Triangle:
    case ShapeType.RoundTriangle:
      return { points: [shape.a, shape.b, shape.c], radius: shape.borderRadius ?? 0 };
    case ShapeType.ConvexPolygon:
    case ShapeType.RoundConvexPolygon: {
      const points = [];
      for (let i = 0; i < shape.vertices.length; i += 2) points.push({ x: shape.vertices[i], y: shape.vertices[i + 1] });
      return { points, radius: shape.borderRadius ?? 0 };
    }
    default:
      return { points: [], radius: 0 };
  }
}

/** Draws an entity's colliders with its style. */
function drawEntity(ctx, entity) {
  const { style } = entity;
  if (!style) return;
  for (const collider of entity.colliders) {
    const { points, radius } = outline(collider.shape);
    if (points.length === 0) continue;
    const { x, y } = collider.translation();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(collider.rotation());
    ctx.beginPath();
    if (points.length === 1) {
      ctx.arc(points[0].x, points[0].y, radius, 0, Math.PI * 2);
    } else if (points.length === 4 && (collider.shape.type === ShapeType.Cuboid || collider.shape.type === ShapeType.RoundCuboid)) {
      const { x: hx, y: hy } = collider.shape.halfExtents;
      const corner = Math.min(radius || style.cornerRadius || 0, hx + radius, hy + radius);
      ctx.roundRect(-hx - radius, -hy - radius, (hx + radius) * 2, (hy + radius) * 2, corner);
    } else {
      ctx.moveTo(points[0].x, points[0].y);
      for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.closePath();
    }
    ctx.fillStyle = style.fill;
    ctx.fill();
    if (style.stroke !== null) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = style.stroke ?? DEFAULT_STROKE;
      ctx.stroke();
    }
    ctx.restore();
  }
}
