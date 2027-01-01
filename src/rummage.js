/**
 * rummage.js — the local ghost of a container in rummage mode.
 *
 * A rummage never touches the toys layer until it ends. begin() clones the
 * container into #rummage-layer; the real one is hidden by the caller. The
 * person drags the clone's contents around (and out past the border), and
 * when the rummage is kept, plan() reads the clone back as the final state
 * and applyPlan() writes it to the real DOM inside one gesture. Throwing the
 * clone away is the whole of a cancel.
 *
 * Ghosts carry no data-id or data-module, so nothing that looks toys up by
 * id, or hit-tests the toys layer, can mistake one for the real toy. The
 * container's clone is marked data-rummage-container, and each toy directly
 * in its .tt_contents data-rummage-toy, both with the real id.
 *
 * Positions stay in the container's contents space throughout: the clone's
 * own <svg> and contents are left unclipped, so a toy dragged out past the
 * container's edge is still drawn, at x/y beyond its bounds.
 */

const DRAG_ROUND = 1;   // contents-space units a dragged toy's x/y snap to

/**
 * Clone realEl (a container's <g data-id>) into hostEl. Returns the state
 * the other functions take, or null if realEl has no .tt_contents.
 */
export function begin(realEl, hostEl) {
  const id = realEl.getAttribute('data-id');
  const clone = realEl.cloneNode(true);
  for (const s of clone.querySelectorAll('script')) s.remove();
  const contents = clone.querySelector(':scope > svg > .tt_contents');
  if (!contents) return null;

  for (const toy of contents.querySelectorAll(':scope > .toy')) {
    toy.setAttribute('data-rummage-toy', toy.getAttribute('data-id'));
  }
  for (const node of [clone, ...clone.querySelectorAll('[data-id], [data-module]')]) {
    node.removeAttribute('data-id');
    node.removeAttribute('data-module');
  }
  clone.setAttribute('data-rummage-container', id);
  clone.querySelector(':scope > svg')?.setAttribute('overflow', 'visible');
  contents.removeAttribute('clip-path');

  hostEl.appendChild(clone);
  return { id, clone, contents, drag: null };
}

/** Remove the clone. */
export function end(state) {
  state?.clone.remove();
}

/** The ghost of contained toy id, or null. */
export function ghostFor(state, id) {
  return state.contents.querySelector(`:scope > [data-rummage-toy="${id}"]`);
}

function svgOf(ghost) {
  return ghost.querySelector(':scope > svg');
}

function num(el, attr) {
  return parseFloat(el.getAttribute(attr)) || 0;
}

/**
 * Start dragging contained toy id from client point (cx, cy). The screen
 * transform of the contents group is read once, so a drag maps pointer
 * movement into contents space the same way throughout.
 */
export function press(state, id, cx, cy) {
  const ghost = ghostFor(state, id);
  const svg = ghost && svgOf(ghost);
  if (!svg) return false;
  const inv = state.contents.getScreenCTM()?.inverse();
  if (!inv) return false;
  state.drag = { ghost, svg, cx, cy, x: num(svg, 'x'), y: num(svg, 'y'), inv, moved: false, next: ghost.nextSibling };
  return true;
}

/**
 * Follow the pointer to client point (cx, cy). The first movement raises
 * the toy to the top of the contents.
 */
export function drag(state, cx, cy) {
  const d = state.drag;
  if (!d) return;
  if (!d.moved) {
    d.moved = true;
    state.contents.appendChild(d.ghost);
  }
  const dx = cx - d.cx, dy = cy - d.cy;
  const lx = d.inv.a * dx + d.inv.c * dy;
  const ly = d.inv.b * dx + d.inv.d * dy;
  d.svg.setAttribute('x', String(Math.round((d.x + lx) / DRAG_ROUND) * DRAG_ROUND));
  d.svg.setAttribute('y', String(Math.round((d.y + ly) / DRAG_ROUND) * DRAG_ROUND));
}

/** The dragged toy's centre in client space, or null when nothing is dragged. */
export function dragCentre(state) {
  const r = state.drag?.svg.getBoundingClientRect();
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
}

/**
 * Finish the drag. `outside` says whether it ended with the toy's centre
 * past the border; that is remembered on the ghost for plan(). With
 * `cancel`, the toy goes back to where, and how high, the press found it.
 */
export function release(state, { outside = false, cancel = false } = {}) {
  const d = state.drag;
  if (!d) return;
  state.drag = null;
  if (cancel) {
    d.svg.setAttribute('x', String(d.x));
    d.svg.setAttribute('y', String(d.y));
    if (d.moved) state.contents.insertBefore(d.ghost, d.next);
    return;
  }
  if (outside) d.ghost.setAttribute('data-rummage-outside', '');
  else d.ghost.removeAttribute('data-rummage-outside');
}

/**
 * The clone read back as the rummage's result, in contents order:
 *   inside:  [{ id, x, y }] — toys that stay, in their new stacking order
 *   ejected: [{ id, x, y }] — toys left outside the border, x/y still in
 *            contents space
 */
export function plan(state) {
  const inside = [], ejected = [];
  for (const ghost of state.contents.querySelectorAll(':scope > [data-rummage-toy]')) {
    const svg = svgOf(ghost);
    const entry = { id: ghost.getAttribute('data-rummage-toy'), x: num(svg, 'x'), y: num(svg, 'y') };
    (ghost.hasAttribute('data-rummage-outside') ? ejected : inside).push(entry);
  }
  return { inside, ejected };
}

/**
 * Write plan p to the real container realEl inside the caller's gesture.
 * Only what changed is written. Inside toys take their new x/y and order;
 * ejected toys take their x/y, then reparent(id) moves each to the top of
 * the toys layer (reparentEl turns contents-space x/y into canvas x/y).
 */
export function applyPlan(realEl, p, reparent) {
  const contents = realEl.querySelector(':scope > svg > .tt_contents');
  if (!contents) return;
  const toyEl = (id) => contents.querySelector(`:scope > [data-id="${id}"]`);

  for (const { id, x, y } of [...p.inside, ...p.ejected]) {
    const svg = toyEl(id)?.querySelector(':scope > svg');
    if (!svg) continue;
    if (num(svg, 'x') !== x) svg.setAttribute('x', String(x));
    if (num(svg, 'y') !== y) svg.setAttribute('y', String(y));
  }

  const order = p.inside.map(e => e.id);
  const current = [...contents.querySelectorAll(':scope > .toy')]
    .map(el => el.getAttribute('data-id'))
    .filter(id => order.includes(id));
  if (order.some((id, i) => current[i] !== id)) {
    for (const id of order) {
      const el = toyEl(id);
      if (el) contents.appendChild(el);
    }
  }

  for (const { id } of p.ejected) {
    if (toyEl(id)) reparent(id);
  }
}
