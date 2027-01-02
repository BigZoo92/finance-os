import { PAGE_TURNS, PAGES, type PageId, type PageTurn } from '../story-scenes'
import { BOARD_PAGE } from './board-page'
import { CHAMPION_PAGES } from './champion-pages'
import { COVER_PAGE } from './cover-page'
import { GROUND_PAGES } from './ground-pages'
import { PAGE_TURN_FUNCTIONS } from './page-turns'
import { PRELUDE } from './prelude'

/** One fragment shader prints every page and turns it: a single program, a single triangle. */

const TURN_CALLS: Record<PageTurn, string> = {
  blinds: 'turnBlinds',
  shockwave: 'turnShockwave',
  scissors: 'turnScissors',
  ring: 'turnRing',
  venom: 'turnVenom',
  smoke: 'turnSmoke',
  blades: 'turnBlades',
  coins: 'turnCoins',
}

/** Champion pictures breathe with the gesture. */
const CHAMPION_PAGE_IDS: readonly PageId[] = ['jax', 'gwen', 'qiyana', 'twitch']

const pageCases = PAGES.map((page, index) => {
  const at = CHAMPION_PAGE_IDS.includes(page) ? 'breathing' : 'uv'
  return `    case ${index}: return ${page}Page(${at});`
}).join('\n')

const turnCases = PAGE_TURNS.map(
  (turn, index) => `    case ${index}: ${TURN_CALLS[turn]}(uv, uAmount, turn); break;`
).join('\n')

const MAIN = /* glsl */ `
/** Pages in reading order, and how far the turn is: 0 shows the first one. */
uniform int uPageBefore;
uniform int uPageAfter;
uniform float uAmount;
uniform int uTurn;
/** Photographed words of the leaving page: 1 on the page before, 2 on the page after, 0 none. */
uniform sampler2D uWords;
uniform int uWordsSide;

vec3 printPage(int page, vec2 uv) {
  vec2 breathing = uv + vec2(0., uLean * .035 * sin(uv.x * PI));
  switch (page) {
${pageCases}
  }
  return PAPER;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  Turn turn = Turn(uv, uv, uAmount >= 1., 1., vec4(0.));
  if (uAmount > 0. && uAmount < 1.) {
    switch (uTurn) {
${turnCases}
    }
  }
  vec2 at = turn.showsAfter ? turn.after : turn.before;
  vec3 color = printPage(turn.showsAfter ? uPageAfter : uPageBefore, at);
  if (uWordsSide == (turn.showsAfter ? 2 : 1) && all(greaterThan(at, vec2(0.))) && all(lessThan(at, vec2(1.)))) {
    vec4 words = texture(uWords, vec2(at.x, 1. - at.y));
    color = color * (1. - words.a) + words.rgb;
  }
  fragColor = vec4(mix(color * turn.shade, turn.edge.rgb, clamp(turn.edge.a, 0., 1.)), 1.);
}
`

export const PAGE_VERTEX_SHADER = /* glsl */ `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0., 1.);
}
`

export const PAGE_FRAGMENT_SHADER = [
  PRELUDE,
  COVER_PAGE,
  BOARD_PAGE,
  CHAMPION_PAGES,
  GROUND_PAGES,
  PAGE_TURN_FUNCTIONS,
  MAIN,
].join('\n')
