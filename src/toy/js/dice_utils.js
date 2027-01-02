/**
 * dice_utils.js — shared helper namespace for die toy types.
 *
 */
var dice = {
  turn_handler: function (elem, maxFace, valueTspan) {
    const tspan = valueTspan || elem.querySelector('tspan')
    const current = parseInt(tspan.textContent, 10) || 0
    const value = (current % maxFace) + 1
    tspan.textContent = String(value)
    return value
  },

  roll_handler: function (elem, maxFace, valueTspan) {
    const tspan = valueTspan || elem.querySelector('tspan')
    const value = _randInt(1, maxFace)
    tspan.textContent = String(value)
    return value
  },


  // For dice rendered as a stack of <g class="face"> elements (one drawn
  // face per side, toggled via display)
  multiface_roll_handler: function (elem) {
    const faces = Array.from(elem.querySelectorAll('g.face'))
    if (!faces.length) return null
    faces.forEach(g => g.setAttribute('display', 'none'))
    const activeFace = faces[_randInt(1, faces.length) - 1]
    activeFace.removeAttribute('display')
    return faces.indexOf(activeFace) + 1
  },

  multiface_turn_handler: function (elem) {
    const faces      = Array.from(elem.querySelectorAll('g.face'))
    const activeFace = faces.find(g => g.getAttribute('display') !== 'none')
    if (!activeFace) return null
    const nextFace = faces[(faces.indexOf(activeFace) + 1) % faces.length]
    activeFace.setAttribute('display', 'none')
    nextFace.removeAttribute('display')
    return faces.indexOf(nextFace) + 1
  },

  getValue: function (elem) {
    // elem is expected to contain exactly one <svg> of its own
    const ownSvg = elem.tagName?.toLowerCase() === 'svg' ? elem : elem.querySelector('svg')
    let sum = 0
    elem.querySelectorAll('tspan').forEach(t => {
      // skipped so they're not double-counted once by their own getValue()
      // call and again by the container's.
      if (t.closest('svg') !== ownSvg) return
      const c   = t.textContent.trim()
      const num = parseInt(c, 10)
      if (!isNaN(num)) sum += num
      // FATE dice faces ('+' / '-') add/subtract 1.
      if (c === '+') sum += 1
      if (c === '-') sum -= 1
    })
    return sum
  },

  // Lean and tumble: a die's delight animations (TOY_ANIMATIONS.md). A die
  // type takes them with `get animations() { return globalThis.dice?.lean_and_tumble }`.
  // Pressing dips the die and pulling leans it along the string; near full
  // pull its number wobbles on its own, then the die shimmers. Release
  // tumbles it home, the face changes early, and it lands with a squash
  // and a puff. lengths are screen px; at values are fractions of full pull.
  LEAN_AND_TUMBLE: {
    pressScale: 0.9, pressMs: 90,
    leanPx: 55, leanAt: 400, wobbleDeg: 5, wobbleHz: 7,
    turns: 1, turnsPerPx: 0, tumbleMs: 240, msPerPx: 3, hop: 0.4, landAt: 0.15, squash: 0.15,
    textAt: 0.85, textDeg: 8, textPx: 1, textHz: 9.5,
    turbAt: 0.95, turbFreq: 0.05, turbOctaves: 5, turbPx: 4, turbDriftHz: 0.6,
  },

  lean_and_tumble: {
    '*': {
      init: function (stage) {
        const P = dice.LEAN_AND_TUMBLE
        stage.hideToy()
        Object.assign(stage.state, { dx: 0, dy: 0, rot: 0, s: 1 })
        return function (ms, direction, intensity) {
          stage.state.s = 1 - (1 - P.pressScale) * stage.ease.out(Math.min(1, ms / P.pressMs))
          dice._lean(stage, direction, intensity)
          stage.setPose(stage.state)
          return ms < P.pressMs
        }
      },
      hold: function (stage, direction, intensity, { heldMs, t }) {
        const P = dice.LEAN_AND_TUMBLE
        dice._lean(stage, direction, intensity)
        stage.state.rot = P.wobbleDeg * (0.3 + 0.7 * t) * Math.sin(heldMs / 1000 * P.wobbleHz * 2 * Math.PI)
        stage.setPose(stage.state)
        stage.state.heldMs = heldMs
        dice._wobbleText(stage, t >= P.textAt, heldMs)
        dice._turbulence(stage, Math.max(0, (t - P.turbAt) / (1 - P.turbAt)), heldMs)
      },
    },
    'menu:Roll': {
      down: function (stage, direction, intensity) {
        const P = dice.LEAN_AND_TUMBLE
        stage.hideToy()
        const from = { dx: 0, dy: 0, rot: 0, s: 1, ...stage.state }
        const held = stage.state.heldMs ?? 0
        const turbFrom = stage.state.turbAmount ?? 0
        const ms = P.tumbleMs + intensity * P.msPerPx
        const launch = (direction + 180) * Math.PI / 180
        const spin = (P.turns + intensity * P.turnsPerPx) * 360 * (Math.cos(launch) < 0 ? -1 : 1)
        // The held text wobble settles, and the shimmer fades, early in the tumble.
        const settle = (t, u) => {
          if (stage.state.textK) dice._wobbleText(stage, false, held + t)
          if (turbFrom) dice._turbulence(stage, turbFrom * (1 - Math.min(1, u / 0.35)), held + t)
        }
        settle(0, 0)
        let landed = false
        return function (t) {
          const u = Math.min(1, t / ms)
          settle(t, u)
          if (u < 1) {
            if (u >= P.landAt) stage.show('after')
            const k = stage.ease.back(u)
            stage.setPose({
              dx: from.dx * (1 - k), dy: from.dy * (1 - k),
              rot: from.rot + spin * stage.ease.out(u),
              s: from.s + (1 - from.s) * u + P.hop * Math.sin(Math.PI * u),
            })
            return true
          }
          if (!landed) {
            landed = true
            stage.show('after')
            stage.puff({ direction: launch, arc: Math.PI })
          }
          stage.setPose({ s: stage.spring.scaleFor(stage.spring.releaseDeform(t - ms, -P.squash)) })
          return t - ms < stage.spring.releaseMs()
        }
      },
    },
  },

  // The die leans along the pull, up to leanPx.
  _lean: function (stage, direction, intensity) {
    const P = dice.LEAN_AND_TUMBLE
    const d = stage.px(P.leanPx) * Math.min(1, intensity / P.leanAt)
    stage.state.dx = Math.cos(direction * Math.PI / 180) * d
    stage.state.dy = Math.sin(direction * Math.PI / 180) * d
  },

  // Each of the copy's <text>s turns about its own centre; eases in while on.
  _wobbleText: function (stage, on, ms) {
    const P = dice.LEAN_AND_TUMBLE
    const k = stage.state.textK = (stage.state.textK ?? 0) + ((on ? 1 : 0) - (stage.state.textK ?? 0)) * 0.18
    stage.state.texts ??= new WeakMap()
    let texts = stage.state.texts.get(stage.copy)
    if (!texts) {
      texts = [...stage.copy.querySelectorAll('text')].map(function (el) {
        const b = el.getBBox?.() ?? { x: 0, y: 0, width: 0, height: 0 }
        return { el, cx: b.x + b.width / 2, cy: b.y + b.height / 2 }
      })
      stage.state.texts.set(stage.copy, texts)
    }
    texts.forEach(function ({ el, cx, cy }, i) {
      if (k < 0.01) { el.removeAttribute('transform'); return }
      const w = ms / 1000 * P.textHz * 2 * Math.PI + i * 1.7
      const j = stage.px(P.textPx) * k
      el.setAttribute('transform', `translate(${j * Math.sin(w * 1.3 + 1)} ${j * Math.cos(w * 0.9)}) rotate(${P.textDeg * k * Math.sin(w)} ${cx} ${cy})`)
    })
  },

  // A feTurbulence → feDisplacementMap filter on the pose, made once per stage.
  _turbulence: function (stage, amount, ms) {
    const P = dice.LEAN_AND_TUMBLE
    stage.state.turbAmount = amount
    if (amount <= 0.001) { stage.pose.removeAttribute('filter'); return }
    let f = stage.state.turb
    if (!f) {
      const NS = 'http://www.w3.org/2000/svg'
      const id = `dice-shimmer-${Math.random().toString(36).slice(2, 8)}`
      const filter = document.createElementNS(NS, 'filter')
      for (const [k, v] of Object.entries({ id, x: '-25%', y: '-25%', width: '150%', height: '150%' })) filter.setAttribute(k, v)
      const noise = document.createElementNS(NS, 'feTurbulence')
      for (const [k, v] of Object.entries({ type: 'fractalNoise', numOctaves: P.turbOctaves, result: 'noise' })) noise.setAttribute(k, v)
      const disp = document.createElementNS(NS, 'feDisplacementMap')
      for (const [k, v] of Object.entries({ in: 'SourceGraphic', in2: 'noise', xChannelSelector: 'R', yChannelSelector: 'G' })) disp.setAttribute(k, v)
      filter.append(noise, disp)
      stage.fx.appendChild(filter)
      f = stage.state.turb = { id, noise, disp }
    }
    f.noise.setAttribute('baseFrequency', P.turbFreq * (1 + 0.35 * Math.sin(ms / 1000 * P.turbDriftHz * 2 * Math.PI)))
    f.disp.setAttribute('scale', stage.px(P.turbPx) * amount)
    stage.pose.setAttribute('filter', `url(#${f.id})`)
  },

}

function _randInt(min, max) {
  min = Math.ceil(min)
  max = Math.floor(max)
  return Math.floor(Math.random() * (max - min + 1)) + min
}
