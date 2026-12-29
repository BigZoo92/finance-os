/** A globe set in type, on a halo of printed dots that answers each choice with a wave. */
export const BOARD_PAGE = /* glsl */ `
/** Red: letters. Green: champion of the row, 50 per champion. */
uniform sampler2D uGlobe;
uniform vec2 uGlobeRotation;
uniform float uPulseAt;
uniform float uSelectedRow;
uniform vec3 uBoardAccent;

/** Letter coverage and champion of the row at a point of the unit sphere. */
vec2 globePrint(vec3 normal) {
  normal.yz = rotate(normal.yz, uGlobeRotation.y);
  normal.xz = rotate(normal.xz, uGlobeRotation.x);
  vec2 at = vec2(atan(normal.x, normal.z) / TAU + .5, .5 - asin(clamp(normal.y, -1., 1.)) / PI);
  return texture(uGlobe, at).rg;
}

vec3 boardPage(vec2 uv) {
  float ratio = aspectRatio(), radius = uPortrait ? .165 : .315;
  vec2 center = vec2(.5, uPortrait ? .585 : .555);
  float sincePulse = uTime - uPulseAt;

  vec2 p = square(uv - center);
  p.y *= 1. - uLean * .25;
  p.x += uLean * .1 * p.y;
  float r = length(p);

  vec2 grid = printPixel(uv) / 15.;
  vec2 dotCenter = square((floor(grid) + .5) * 15. * (uResolution.y / 900.) / uResolution - center);
  float dotDistance = length(dotCenter);
  float wave = bell((dotDistance - radius - sincePulse * .55) * 9.) * exp(-sincePulse * 1.3);
  float halo = .34 * smoothstep(radius + .17, radius + .02, dotDistance) * step(radius, dotDistance);
  // The halo stops before the side columns.
  float gutter = uPortrait ? 1. : smoothstep(.01, -.05, abs(dotCenter.x) - (.5 * ratio - .445));
  float size = (halo + wave * .6) * gutter;
  float inDot = smoothstep(size + .06, size - .06, length(fract(grid) - .5)) * step(.02, size);
  vec3 color = mix(PAPER, mix(vec3(1., .55, .3), uBoardAccent, .6), min(.92, inDot));

  float bounce = radius * (1. + .035 * sin(sincePulse * 14.) * exp(-sincePulse * 4.));
  if (r < bounce) {
    float depth = sqrt(1. - r * r / (bounce * bounce));
    vec2 back = globePrint(vec3(p / bounce, -depth));
    vec2 front = globePrint(vec3(p / bounce, depth));
    color = mix(PAPER, vec3(.99), .6);
    color = mix(color, vec3(.80, .72, .94), back.r * .75);
    float isSelected = step(abs(front.g * 255. - (uSelectedRow + 1.) * 50.), 12.);
    color = mix(color, mix(INK, mix(uBoardAccent * .86, INK, .08), isSelected), front.r);
    color = mix(color, INK, smoothstep(1. - 2.2 / (bounce * uResolution.y), 1., r / bounce));
  }
  return color;
}
`
