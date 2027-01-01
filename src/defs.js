/**
 * defs.js — shared SVG <defs> fragments
 *
 * Single source of truth for filter and gradient definitions used by both
 * the production canvas (index.html) and the visual stories (stories.html).
 *
 * Usage:
 *   import { DRAG_PLACEHOLDER_FILTER_ID, dragPlaceholderFilterSVG } from './defs.js';
 *
 *   // inject into an existing <defs> element:
 *   defsEl.insertAdjacentHTML('beforeend', dragPlaceholderFilterSVG);
 *
 *   // reference in markup:
 *   useEl.setAttribute('filter', `url(#${DRAG_PLACEHOLDER_FILTER_ID})`);
 */

/**
 * Desaturates and dims a shape to indicate "committed position" while it is
 * being dragged. Applied via <use href="#{id}" filter="url(#...)"> in
 * #selection_local or #awareness — the native layer element is never
 * touched.
 */
export const DRAG_PLACEHOLDER_FILTER_ID = 'drag-placeholder-filter';

export const dragPlaceholderFilterSVG = `\
<filter id="drag-placeholder-filter" color-interpolation-filters="sRGB">
  <!-- Branch 1: desaturated fill at reduced opacity -->
  <feColorMatrix type="saturate" values="0" result="grey"/>
  <feComponentTransfer in="grey" result="dim-fill">
    <feFuncA type="linear" slope="0.99"/>
  </feComponentTransfer>

  <!-- Branch 2: outline ring at full opacity -->
  <feMorphology in="SourceGraphic" operator="erode" radius="3" result="eroded"/>
  <feComposite in="SourceGraphic" in2="eroded" operator="out" result="outline-color"/>
  <feColorMatrix in="outline-color" type="saturate" values="100" result="outline"/>

  <!-- Merge: fill behind, outline on top -->
  <feMerge>
    <feMergeNode in="dim-fill"/>
    <feMergeNode in="outline"/>
  </feMerge>
</filter>
`;



/**
 * toy-outline: a hollow white silhouette of whatever it's applied to, for
 * the add-cursor preview. Thresholding SourceAlpha drops translucent
 * shadows (anything composited below ~0.95 alpha); dilating the result and
 * cutting the undilated mask back out leaves a ring along the outer edge,
 * which is then flooded white. radius is in the filtered element's user
 * space, so apply it to an unscaled wrapper for a constant stroke width.
 */
export const TOY_OUTLINE_FILTER_ID = 'toy-outline';

export const toyOutlineFilterSVG = `\
<filter id="${TOY_OUTLINE_FILTER_ID}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
  <feComponentTransfer in="SourceAlpha" result="solid">
    <feFuncA type="linear" slope="20" intercept="-18"/>
  </feComponentTransfer>
  <feMorphology in="solid" operator="dilate" radius="1.5" result="fat"/>
  <feComposite in="fat" in2="solid" operator="out" result="ring"/>
  <feFlood flood-color="white"/>
  <feComposite in2="ring" operator="in"/>
</filter>
`;

export const SNAP_POINT_GRADIENT_ID = 'snap-point-gradient';

/**
 * local-action-filter: recolors the action-mode affordance icons (kebab +
 * asterisk square backgrounds) to the local player's own color, using the
 * same feColorMatrix trick layer_toys.js's colorMatrixValues() builds for toy
 * artwork recoloring — a white source pixel becomes the target color, a
 * black source pixel stays black, so icon glyphs drawn in black on top of
 * a white square background stay visible once tinted.
 * The `values` attribute is overwritten once at boot by Overlay.init, via
 * layer_toys.js's colorMatrixValues(). The identity-ish default below is just a
 * placeholder until that first call.
 */
export const LOCAL_ACTION_FILTER_ID = 'local-action-filter';

export const localActionFilterSVG = `\
<filter id="${LOCAL_ACTION_FILTER_ID}" color-interpolation-filters="sRGB">
  <feColorMatrix type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 1 0"/>
</filter>
`;

/**
 * glow: a soft blur merged behind the source graphic. Used by the bowstring
 * handle's rect and its spark particles (see layer_delight.js) for a subtle
 * halo.
 */
export const GLOW_FILTER_ID = 'glow';

export const glowFilterSVG = `\
<filter id="${GLOW_FILTER_ID}" x="-50%" y="-50%" width="200%" height="200%">
  <feGaussianBlur stdDeviation="1.5" result="blur"/>
  <feMerge>
    <feMergeNode in="blur"/>
    <feMergeNode in="SourceGraphic"/>
  </feMerge>
</filter>
`;

/**
 * Radial gradient for position-set snap point circles.
 * Centre: white 22% opacity. Edge: white 6% opacity.
 * Inject into the canvas <defs> at boot alongside the drag filter.
 */
export const snapPointGradientSVG = `<radialGradient id="${SNAP_POINT_GRADIENT_ID}" cx="50%" cy="50%" r="50%" gradientUnits="objectBoundingBox">
  <stop offset="0%"   stop-color="white" stop-opacity="0.22"/>
  <stop offset="100%" stop-color="white" stop-opacity="0.06"/>
</radialGradient>`;

/**
 * Presentation shared by every boundary / position-set instance of a kind —
 * not per-instance data, so it lives here rather than on each Y.XmlElement.
 * Scoped under #boun_pos-layer and keyed on
 * [data-bounpos-type=…] so it can't leak onto anything else on the page.
 * Label rules skip the layer prefix so they also reach the <use> drag
 * ghost's shadow copy in #selection_local.
 * Sitting inside the SVG <defs>, it rides along into an exported file for
 * free via buildExportSvg's clone of the live canvas element.
 */
export const boundariesPositionsStylesheetSVG = `\
<style>
#boun_pos-layer [data-bounpos-type="boundary"] > path {
  fill: none;
  stroke: white;
  stroke-width: 2;
}
[data-bounpos-type="boundary"] > text {
  text-anchor: end;
  font-family: ui-monospace, monospace;
  font-size: 12px;
  fill: white;
}
#boun_pos-layer [data-bounpos-type="pos-set"] > path {
  fill: none;
  stroke: rgba(255,255,255,0.5);
  stroke-dasharray: 4 2;
  stroke-width: 1;
}
[data-bounpos-type="pos-set"] > text {
  text-anchor: end;
  font-family: ui-monospace, monospace;
  font-size: 12px;
  fill: rgba(255,255,255,0.7);
}
#boun_pos-layer [data-bounpos-type="pos-set"] > circle {
  fill: url(#${SNAP_POINT_GRADIENT_ID});
}
</style>
`;

/*
 * Fonts and centring for the numbers and letters on dice, chips and playing
 * cards. The toys set their fonts inline, hence !important. A note_card is
 * left to its players' choice of font.
 *
 * The centring moves numbers authored left-anchored to the middle of the
 * face: the d6's from x 24 of 80, a card's large rank from x 33 of 100. The
 * cards inside a poker_deck share one <text> between rank and suit, and keep
 * theirs.
 *
 * It rides along into an exported file too, so it keeps to what Inkscape
 * reads:
 *   - no CSS comments; Inkscape can drop the rules along with them
 *   - no :is or :not in the font rule
 *   - the centring inside @supports, which Inkscape skips; it would apply
 *     the text-anchor and not the transform
 */
export const toyTextStylesheetSVG = `\
<style>
svg.dice text, svg.dice tspan,
svg.polyhedron text, svg.polyhedron tspan,
svg.chip text, svg.chip tspan,
svg.single_poker_card text, svg.single_poker_card tspan,
svg.poker_deck svg.card text, svg.poker_deck svg.card tspan {
  font-family: 'Literata', serif !important;
}
@supports (transform: translate(0px)) {
  svg.d6_die text {
    text-anchor: middle;
    transform: translate(16px, 0);
  }
  svg.single_poker_card text:has(> .tspan_rank:only-child) {
    text-anchor: middle;
    transform: translate(17px, 0);
  }
}
</style>`
