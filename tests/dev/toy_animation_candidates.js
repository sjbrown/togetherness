/**
 * toy_animation_candidates.js — animations to try in toy-animation-tuner.html
 *
 * Each candidate is an `animations` object as a toy namespace would declare
 * it (src/TOY_ANIMATIONS.md §2), built by animations(P, h):
 *   P — live tuning values, keyed as in params; sliders write to it, so
 *       read it when a phase runs, not once up front
 *   h — helpers the tuner passes in (see tuner's HELPERS): easing, plop's
 *       spring maths, puffs, sparks, pose()
 *
 * toys lists the toy types a candidate suits. Edit this file and press
 * "Reload candidates" in the tuner.
 */

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const rad = (deg) => deg * Math.PI / 180;

// The die's value <tspan> inside a copy: a polyhedron's, else a d6's first.
const valueTspan = (copy) => copy.querySelector('.texts tspan.value') ?? copy.querySelector('tspan');
const facesOf = (stage) => Number(stage.data.numFaces) || 6;

export const CANDIDATES = [
  // ── Dice ────────────────────────────────────────────────────────────────
  {
    id: 'dice-lean-tumble',
    name: 'Lean and tumble',
    toys: ['dice_d6', 'polyhedron'],
    note: 'Pressing dips the die; pulling drags it along the string. Release tumbles it home, the face changes late, and it lands with a squash and a puff.',
    params: [
      { key: 'pressScale', label: 'Press dip (scale)', min: 0.7, max: 1, step: 0.01, def: 0.9 },
      { key: 'pressMs', label: 'Press dip (ms)', min: 20, max: 400, step: 5, def: 90 },
      { key: 'leanPx', label: 'Lean at full pull (px)', min: 0, max: 60, step: 1, def: 55 },
      { key: 'leanAt', label: 'Full pull at (px)', min: 50, max: 400, step: 10, def: 400 },
      { key: 'wobbleDeg', label: 'Held wobble (deg)', min: 0, max: 20, step: 0.5, def: 5 },
      { key: 'wobbleHz', label: 'Held wobble (Hz)', min: 0.5, max: 15, step: 0.5, def: 7 },
      { key: 'turns', label: 'Spin on a tap (turns)', min: 0, max: 4, step: 0.05, def: 1 },
      { key: 'turnsPerPx', label: 'Extra spin per pull px', min: 0, max: 0.03, step: 0.001, def: 0 },
      { key: 'tumbleMs', label: 'Tumble (ms)', min: 100, max: 1500, step: 10, def: 240 },
      { key: 'msPerPx', label: 'Extra ms per pull px', min: 0, max: 4, step: 0.1, def: 3 },
      { key: 'hop', label: 'Hop (extra scale)', min: 0, max: 0.6, step: 0.01, def: 0.4 },
      { key: 'landAt', label: 'Face changes at', min: 0, max: 1, step: 0.05, def: 0.15 },
      { key: 'squash', label: 'Landing squash', min: 0, max: 0.4, step: 0.01, def: 0.15 },
      { key: 'puff', label: 'Landing puff', type: 'bool', def: true },
      { key: 'textAt', label: 'Text wobbles from (of max pull)', min: 0.5, max: 1, step: 0.05, def: 0.85 },
      { key: 'textDeg', label: 'Text wobble (deg)', min: 0, max: 45, step: 1, def: 8 },
      { key: 'textPx', label: 'Text jiggle (px)', min: 0, max: 12, step: 0.5, def: 1 },
      { key: 'textHz', label: 'Text wobble (Hz)', min: 0.5, max: 20, step: 0.5, def: 9.5 },
      { key: 'turbulence', label: 'Turbulence past the threshold', type: 'toggle', def: true },
      { key: 'turbAt', label: 'Turbulence from (of max pull)', min: 0.1, max: 0.95, step: 0.05, def: 0.95 },
      { key: 'turbType', label: 'Noise', type: 'select', def: 'fractalNoise', opts: [['fractalNoise', 'Fractal noise (soft)'], ['turbulence', 'Turbulence (wiry)']] },
      { key: 'turbFreq', label: 'Noise frequency', min: 0.005, max: 0.3, step: 0.005, def: 0.05 },
      { key: 'turbOctaves', label: 'Octaves', min: 1, max: 5, step: 1, def: 5 },
      { key: 'turbPx', label: 'Distortion at max pull (px)', min: 0, max: 40, step: 0.5, def: 4 },
      { key: 'turbBoilMs', label: 'Boil: new noise every (ms, 0 still)', min: 0, max: 400, step: 10, def: 0 },
      { key: 'turbDriftHz', label: 'Frequency drift (Hz)', min: 0, max: 5, step: 0.1, def: 0.6 },
    ],
    animations: (P, h) => {
      const rad = (d) => d * Math.PI / 180, clamp01 = (v) => Math.min(1, Math.max(0, v));
      // The copy's <text>s, each with its own centre, so each turns about itself.
      const textsOf = (stage) => {
        stage.state.texts ??= new WeakMap();
        let list = stage.state.texts.get(stage.copy);
        if (!list) {
          list = [...stage.copy.querySelectorAll('text')].map((el) => { const b = el.getBBox(); return { el, cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; });
          stage.state.texts.set(stage.copy, list);
        }
        return list;
      };
      // Eases the text wobble in while on, out while off; ms drives the motion.
      const wobbleText = (stage, on, ms) => {
        const k = stage.state.textK = h.lerp(stage.state.textK ?? 0, on ? 1 : 0, 0.18);
        textsOf(stage).forEach(({ el, cx, cy }, i) => {
          if (k < 0.01) { el.removeAttribute('transform'); return; }
          const w = ms / 1000 * P.textHz * 2 * Math.PI + i * 1.7;
          const j = h.px(stage, P.textPx) * k;
          el.setAttribute('transform', `translate(${j * Math.sin(w * 1.3 + 1)} ${j * Math.cos(w * 0.9)}) rotate(${P.textDeg * k * Math.sin(w)} ${cx} ${cy})`);
        });
      };
      // A feTurbulence → feDisplacementMap filter on the pose, made once per stage in stage.fx.
      const turbulence = (stage, amount, ms) => {
        stage.state.turbAmount = amount;
        if (amount <= 0.001) { stage.pose.removeAttribute('filter'); return; }
        let f = stage.state.turb;
        if (!f) {
          const NS = 'http://www.w3.org/2000/svg', id = `turb-${Math.random().toString(36).slice(2, 8)}`;
          const filter = document.createElementNS(NS, 'filter');
          for (const [k, v] of Object.entries({ id, x: '-25%', y: '-25%', width: '150%', height: '150%' })) filter.setAttribute(k, v);
          const noise = document.createElementNS(NS, 'feTurbulence');
          noise.setAttribute('result', 'noise');
          const disp = document.createElementNS(NS, 'feDisplacementMap');
          for (const [k, v] of Object.entries({ in: 'SourceGraphic', in2: 'noise', xChannelSelector: 'R', yChannelSelector: 'G' })) disp.setAttribute(k, v);
          filter.append(noise, disp);
          stage.fx.appendChild(filter);
          f = stage.state.turb = { id, noise, disp, seed: 1, lastBoil: 0 };
        }
        f.noise.setAttribute('type', P.turbType);
        f.noise.setAttribute('numOctaves', P.turbOctaves);
        f.noise.setAttribute('baseFrequency', P.turbFreq * (1 + 0.35 * Math.sin(ms / 1000 * P.turbDriftHz * 2 * Math.PI)));
        if (P.turbBoilMs > 0 && ms - f.lastBoil >= P.turbBoilMs) { f.lastBoil = ms; f.noise.setAttribute('seed', ++f.seed); }
        f.disp.setAttribute('scale', h.px(stage, P.turbPx) * amount);
        stage.pose.setAttribute('filter', `url(#${f.id})`);
      };
      const lean = (stage, direction, intensity) => {
        const d = h.px(stage, P.leanPx) * clamp01(intensity / P.leanAt);
        stage.state.dx = Math.cos(rad(direction)) * d;
        stage.state.dy = Math.sin(rad(direction)) * d;
      };
      return {
        '*': {
          init: (stage) => {
            stage.hideToy();
            Object.assign(stage.state, { dx: 0, dy: 0, rot: 0, s: 1 });
            return (ms, direction, intensity) => {
              stage.state.s = 1 - (1 - P.pressScale) * h.ease.out(clamp01(ms / P.pressMs));
              lean(stage, direction, intensity);
              h.pose(stage, stage.state);
              return ms < P.pressMs;
            };
          },
          hold: (stage, direction, intensity, { heldMs, t }) => {
            lean(stage, direction, intensity);
            stage.state.rot = P.wobbleDeg * (0.3 + 0.7 * t) * Math.sin(heldMs / 1000 * P.wobbleHz * 2 * Math.PI);
            h.pose(stage, stage.state);
            stage.state.heldMs = heldMs;
            wobbleText(stage, t >= P.textAt - 1e-6, heldMs);
            turbulence(stage, P.turbulence ? clamp01((t - P.turbAt) / Math.max(0.01, 1 - P.turbAt)) : 0, heldMs);
          },
        },
        'menu:Roll': {
          down: (stage, direction, intensity) => {
            stage.hideToy();
            const from = { dx: 0, dy: 0, rot: 0, s: 1, ...stage.state };
            const held = stage.state.heldMs ?? 0, turbFrom = stage.state.turbAmount ?? 0;
            // The text settles and the turbulence fades over the start of the tumble.
            const settle = (t, u) => {
              if (stage.state.textK) wobbleText(stage, false, held + t);
              if (turbFrom) turbulence(stage, turbFrom * (1 - clamp01(u / 0.35)), held + t);
            };
            settle(0, 0);   // carry the held wobble onto the 'before' copy before its first frame
            const ms = P.tumbleMs + intensity * P.msPerPx;
            const spin = (P.turns + intensity * P.turnsPerPx) * 360 * (Math.cos(rad(direction + 180)) < 0 ? -1 : 1);
            const settleMs = h.plop.releaseMs();
            let landed = false;
            return (t) => {
              const u = clamp01(t / ms);
              settle(t, u);
              if (u < 1) {
                if (u >= P.landAt) stage.show('after');
                const k = h.ease.back(u);
                h.pose(stage, { dx: from.dx * (1 - k), dy: from.dy * (1 - k), rot: from.rot + spin * h.ease.out(u), s: h.lerp(from.s, 1, u) + P.hop * Math.sin(Math.PI * u) });
                return true;
              }
              if (!landed) { landed = true; stage.show('after'); if (P.puff) h.puff(stage, { direction: rad(direction + 180), arc: Math.PI }); }
              h.pose(stage, { s: h.plop.scaleFor(h.plop.releaseDeform(t - ms, -P.squash)) });
              return t - ms < settleMs;
            };
          },
        },
      };
    },
  },

  {
    id: 'dice-shake-flicker',
    name: 'Shake in the hand',
    toys: ['dice_d6', 'polyhedron'],
    note: 'Pressing picks the die up; holding rattles it, harder with the pull, with faces flickering. Release drops it: faces slow down, then the real result.',
    params: [
      { key: 'lift', label: 'Lift (extra scale)', min: 0, max: 0.4, step: 0.01, def: 0.1 },
      { key: 'liftMs', label: 'Lift (ms)', min: 20, max: 400, step: 5, def: 120 },
      { key: 'shakePx', label: 'Rattle at full pull (screen px)', min: 0, max: 20, step: 0.5, def: 5 },
      { key: 'shakeHz', label: 'Rattle (Hz)', min: 2, max: 30, step: 0.5, def: 14 },
      { key: 'holdFlickerMs', label: 'Face flicker while held (ms, 0 = off)', min: 0, max: 400, step: 10, def: 90 },
      { key: 'dropMs', label: 'Drop (ms)', min: 60, max: 1200, step: 10, def: 260 },
      { key: 'flicks', label: 'Faces shown while dropping', min: 0, max: 20, step: 1, def: 6 },
      { key: 'flickMsPerPx', label: 'Extra drop ms per pull px', min: 0, max: 3, step: 0.1, def: 0.8 },
      { key: 'squash', label: 'Landing squash', min: 0, max: 0.4, step: 0.01, def: 0.16 },
      { key: 'puff', label: 'Landing puff', type: 'bool', def: true },
    ],
    animations: (P, h) => {
      const flicker = (stage) => {
        const t = valueTspan(stage.copy);
        if (t) t.textContent = String(1 + Math.floor(Math.random() * facesOf(stage)));
      };
      return {
        '*': {
          init: (stage) => {
            stage.hideToy();
            Object.assign(stage.state, { s: 1, dx: 0, dy: 0, lastFlick: 0 });
            return (ms) => {
              stage.state.s = 1 + P.lift * h.ease.back(clamp01(ms / P.liftMs));
              h.pose(stage, stage.state);
              return ms < P.liftMs;
            };
          },
          hold: (stage, direction, intensity, { heldMs, t }) => {
            const a = h.px(stage, P.shakePx) * (0.25 + 0.75 * t);
            const w = heldMs / 1000 * P.shakeHz * 2 * Math.PI;
            stage.state.dx = a * Math.sin(w) * Math.cos(rad(direction));
            stage.state.dy = a * Math.sin(w) * Math.sin(rad(direction));
            stage.state.rot = 4 * t * Math.sin(w * 0.7);
            if (P.holdFlickerMs > 0 && heldMs - stage.state.lastFlick > P.holdFlickerMs) {
              stage.state.lastFlick = heldMs;
              flicker(stage);
            }
            h.pose(stage, stage.state);
          },
        },
        'menu:Roll': {
          down: (stage, direction, intensity) => {
            stage.hideToy();
            const from = { s: 1, rot: 0, ...stage.state };
            const ms = P.dropMs + intensity * P.flickMsPerPx;
            const settleMs = h.plop.releaseMs();
            // Flick times bunch up early and spread out, like a slowing spin.
            const flickAt = Array.from({ length: P.flicks }, (_, i) => ms * Math.sqrt((i + 1) / (P.flicks + 1)));
            let next = 0, landed = false;
            return (t) => {
              if (t < ms) {
                while (next < flickAt.length && t >= flickAt[next]) { flicker(stage); next++; }
                const u = t / ms;
                h.pose(stage, { s: h.lerp(from.s, 1, h.ease.in(u)), rot: from.rot * (1 - u) });
                return true;
              }
              if (!landed) {
                landed = true;
                stage.show('after');
                if (P.puff) h.puff(stage, {});
              }
              const ts = t - ms;
              h.pose(stage, { s: h.plop.scaleFor(h.plop.releaseDeform(ts, -P.squash)) });
              return ts < settleMs;
            };
          },
        },
      };
    },
  },

  {
    id: 'dice-hop-only',
    name: 'Hop (down only)',
    toys: ['dice_d6', 'polyhedron'],
    note: 'No init or hold: a press shows the bowstring\'s own toy echo, and only the landing is the toy\'s. Compare with the other two.',
    params: [
      { key: 'hop', label: 'Hop (extra scale)', min: 0, max: 0.8, step: 0.01, def: 0.3 },
      { key: 'ms', label: 'Hop (ms)', min: 60, max: 1000, step: 10, def: 260 },
      { key: 'turns', label: 'Spin (turns)', min: 0, max: 3, step: 0.05, def: 0.5 },
      { key: 'squash', label: 'Landing squash', min: 0, max: 0.4, step: 0.01, def: 0.14 },
    ],
    animations: (P, h) => ({
      'menu:Roll': {
        down: (stage, direction) => {
          stage.hideToy();
          const settleMs = h.plop.releaseMs();
          const spin = P.turns * 360 * (Math.cos(rad(direction + 180)) < 0 ? -1 : 1);
          return (t) => {
            if (t < P.ms) {
              const u = t / P.ms;
              if (u > 0.5) stage.show('after');
              h.pose(stage, { s: 1 + P.hop * Math.sin(Math.PI * u), rot: spin * h.ease.inOut(u) });
              return true;
            }
            h.pose(stage, { s: h.plop.scaleFor(h.plop.releaseDeform(t - P.ms, -P.squash)) });
            return t - P.ms < settleMs;
          };
        },
      },
    }),
  },

  // ── Card ────────────────────────────────────────────────────────────────
  {
    id: 'card-flip-throw',
    name: 'Lift and flip along the throw',
    toys: ['single_poker_card'],
    note: 'Pressing lifts the card off the table (shadow grows); pulling tilts it along the string. Release flips it about the axis across the launch direction. A tap or double-click flips on the 45° default.',
    params: [
      { key: 'lift', label: 'Lift (extra scale)', min: 0, max: 0.3, step: 0.01, def: 0.06 },
      { key: 'liftMs', label: 'Lift (ms)', min: 20, max: 400, step: 5, def: 140 },
      { key: 'tilt', label: 'Tilt at full pull', min: 0, max: 0.6, step: 0.01, def: 0.18 },
      { key: 'tiltAt', label: 'Full pull at (px)', min: 50, max: 400, step: 10, def: 200 },
      { key: 'axis', label: 'Flip axis', type: 'select', def: 'throw', opts: [['throw', 'Across the launch direction'], ['vertical', 'Vertical (like a page)'], ['horizontal', 'Horizontal']] },
      { key: 'flipMs', label: 'Flip (ms)', min: 80, max: 1200, step: 10, def: 320 },
      { key: 'msPerPx', label: 'Extra ms per pull px', min: 0, max: 3, step: 0.1, def: 0.6 },
      { key: 'flipLift', label: 'Lift during flip', min: 0, max: 0.5, step: 0.01, def: 0.12 },
      { key: 'shadow', label: 'Shadow', type: 'bool', def: true },
      { key: 'shadowPx', label: 'Shadow offset per lift (screen px)', min: 0, max: 80, step: 1, def: 30 },
    ],
    animations: (P, h) => {
      // The direction the card squashes in as it turns over: along the
      // launch, or across a fixed axis.
      const squashDir = (direction) => P.axis === 'vertical' ? 0 : P.axis === 'horizontal' ? 90 : direction + 180;
      const shadow = (stage, s) => {
        if (!P.shadow) return;
        stage.state.shadow ??= h.shadow(stage);
        const lift = Math.max(0, s - 1);
        const off = h.px(stage, P.shadowPx) * lift;
        stage.state.shadow.setAttribute('transform', `translate(${off * 0.6} ${off})`);
        stage.state.shadow.setAttribute('opacity', Math.min(0.45, lift * 3));
      };
      return {
        '*': {
          init: (stage) => {
            stage.hideToy();
            Object.assign(stage.state, { s: 1, flip: 1, flipAxis: 0 });
            return (ms, direction, intensity) => {
              stage.state.s = 1 + P.lift * h.ease.back(clamp01(ms / P.liftMs));
              stage.state.flipAxis = direction;
              stage.state.flip = 1 - P.tilt * clamp01(intensity / P.tiltAt);
              h.pose(stage, stage.state);
              shadow(stage, stage.state.s);
              return ms < P.liftMs;
            };
          },
          hold: (stage, direction, intensity) => {
            stage.state.flipAxis = direction;
            stage.state.flip = 1 - P.tilt * clamp01(intensity / P.tiltAt);
            h.pose(stage, stage.state);
            shadow(stage, stage.state.s);
          },
        },
        'menu:Flip': {
          down: (stage, direction, intensity) => {
            stage.hideToy();
            const from = { s: 1, flip: 1, ...stage.state };
            const ms = P.flipMs + intensity * P.msPerPx;
            const axis = squashDir(direction);
            return (t) => {
              const u = clamp01(t / ms);
              if (u >= 0.5) stage.show('after');
              const s = h.lerp(from.s, 1, h.ease.inOut(u)) + P.flipLift * Math.sin(Math.PI * u);
              h.pose(stage, { s, flipAxis: axis, flip: Math.max(0.02, Math.abs(Math.cos(Math.PI * u))) * (u < 0.5 ? from.flip : 1) });
              shadow(stage, s);
              return u < 1;
            };
          },
        },
      };
    },
  },

  {
    id: 'card-flip-plain',
    name: 'Flip in place (down only)',
    toys: ['single_poker_card'],
    note: 'Baseline: a plain scaleX flip on the action, nothing on press.',
    params: [
      { key: 'ms', label: 'Flip (ms)', min: 60, max: 1000, step: 10, def: 240 },
    ],
    animations: (P, h) => ({
      'menu:Flip': {
        down: (stage) => {
          stage.hideToy();
          return (t) => {
            const u = clamp01(t / P.ms);
            if (u >= 0.5) stage.show('after');
            h.pose(stage, { flipAxis: 0, flip: Math.max(0.02, Math.abs(Math.cos(Math.PI * u))) });
            return u < 1;
          };
        },
      },
    }),
  },

  {
    id: 'card-spin-flip',
    name: 'Spin flip',
    toys: ['single_poker_card'],
    note: 'Held: the card turns slowly toward the pull. Release: a half turn while it flips, harder pulls spin further.',
    params: [
      { key: 'holdTurnDeg', label: 'Held turn at full pull (deg)', min: 0, max: 45, step: 1, def: 12 },
      { key: 'ms', label: 'Flip (ms)', min: 100, max: 1500, step: 10, def: 420 },
      { key: 'turns', label: 'Spin, tap (turns)', min: 0, max: 2, step: 0.05, def: 0.5 },
      { key: 'turnsPerPx', label: 'Extra spin per pull px', min: 0, max: 0.02, step: 0.001, def: 0.005 },
    ],
    animations: (P, h) => ({
      '*': {
        init: (stage) => { stage.hideToy(); stage.state.rot = 0; },
        hold: (stage, direction, intensity, { t }) => {
          // Lean the card's turn toward the pull: positive for a pull right of the toy-to-square line.
          const side = Math.sin(rad(direction - 45));
          stage.state.rot = P.holdTurnDeg * t * side;
          h.pose(stage, stage.state);
        },
      },
      'menu:Flip': {
        down: (stage, direction, intensity) => {
          stage.hideToy();
          const from = stage.state.rot ?? 0;
          const spin = (P.turns + intensity * P.turnsPerPx) * 360;
          return (t) => {
            const u = clamp01(t / P.ms);
            if (u >= 0.5) stage.show('after');
            h.pose(stage, { rot: from + spin * h.ease.out(u), flipAxis: 0, flip: Math.max(0.02, Math.abs(Math.cos(Math.PI * u))) });
            return u < 1;
          };
        },
      },
    }),
  },

  // ── Misbehaving: checks the guarantees, brief §3 ─────────────────────────
  {
    id: 'bad-writes-doc',
    name: '⚠ Writes to the real toy (tripwire)',
    toys: ['dice_d6', 'polyhedron', 'single_poker_card'],
    note: 'down reaches around the stage and sets an attribute on a toy in #toys-layer. The tripwire should catch it, disable the toy type, and re-project the layer from the doc.',
    params: [],
    animations: () => ({
      '*': {
        down: () => { document.querySelector('#toys-layer .toy')?.setAttribute('data-sneaky', String(Date.now())); },
      },
    }),
  },
  {
    id: 'bad-throws',
    name: '⚠ Throws while held',
    toys: ['dice_d6', 'polyhedron', 'single_poker_card'],
    note: 'hold throws after 300 ms. The stage should end, the toy reappear, and the action still fire on release.',
    params: [],
    animations: (P, h) => ({
      '*': {
        init: (stage) => { stage.hideToy(); h.pose(stage, { s: 0.9 }); },
        hold: (stage, d, i, { heldMs }) => { if (heldMs > 300) throw new Error('hold blew up'); },
      },
    }),
  },
  {
    id: 'bad-forever',
    name: '⚠ Never finishes',
    toys: ['dice_d6', 'polyhedron', 'single_poker_card'],
    note: 'down\'s painter always returns true. MAX_DOWN_MS should end it.',
    params: [],
    animations: (P, h) => ({
      '*': {
        down: (stage) => {
          stage.hideToy();
          return (t) => { h.pose(stage, { rot: t * 0.5 }); return true; };
        },
      },
    }),
  },
  {
    id: 'none',
    name: 'None',
    toys: ['dice_d6', 'polyhedron', 'single_poker_card'],
    note: 'No animations: the platform as it is today.',
    params: [],
    animations: () => null,
  },
];
