/**
 * Printed page behind every scene: two flat inks through one halftone screen, a halo that
 * breathes, chisel strokes that stretch with the scroll and the grooves cut by the pointer.
 * The screen fades to plain paper under the text (`quiet`: centre and half size of each block).
 * Needs `noise`, `hash`, `rotate` and `uResolution` from the page turns.
 */
export const printedPage = /* glsl */ `
struct Page { vec3 ground; vec3 second; vec4 halo; float strokes; float slab; vec4 quiet[3]; float paper; };
uniform float uTime, uCell, uAngle, uLean;
uniform sampler2D uTrail, uSlab;

float chisel(vec2 u) {
  float aspect = uResolution.x / uResolution.y;
  vec2 q = rotate((u - .5) * vec2(aspect, 1.), uAngle);
  const float ROWS = 15.;
  float row = floor(q.x * ROWS), seed = hash(vec2(row, 1.));
  float y = q.y * (.55 + .4 * seed) / (1. + abs(uLean) * 2.4) + seed * 7. + uTime * (.03 + .05 * seed);
  float stroke = floor(y), along = fract(y), seed2 = hash(vec2(row, stroke * 17.3));
  float len = .3 + .5 * seed2;
  float presence = smoothstep(0., .05, along) * smoothstep(len, len * .35, along);
  float grain = noise(vec2(q.y * 38., row * 9.)) * .6 + .4 * noise(vec2(q.y * 130., row));
  float width = (.03 + .10 * seed2) * presence * (.5 + grain) * (1. + abs(uLean));
  float dx = abs(fract(q.x * ROWS) - .5 - (seed2 - .5) * .5 - (grain - .5) * .06);
  return smoothstep(width, width * .35, dx) * step(.001, presence);
}

float quietness(vec2 u, vec2 aspect, Page page) {
  float quiet = 0.;
  for (int i = 0; i < 3; i++) {
    vec4 block = page.quiet[i];
    if (block.z <= 0.) continue;
    float gap = length(max(abs(u - block.xy) - block.zw, 0.) * aspect);
    quiet = max(quiet, 1. - smoothstep(.004, .07, gap));
  }
  return quiet;
}

float density(vec2 u, Page page) {
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.);
  float d = distance(u * aspect, page.halo.xy * aspect);
  float g = clamp((d - page.halo.z) / (page.halo.w - page.halo.z), 0., 1.);
  g = g * g * (3. - 2. * g);
  g += (noise(u * aspect * 2.2 + vec2(uTime * .09, uTime * .05)) - .5) * .5 * g * (1. - g) * 4.;
  float groove = clamp((texture(uTrail, u).r - .1) / .8, 0., 1.);
  if (page.strokes > 0.) g = max(g, chisel(u) * page.strokes);
  g = clamp(mix(g, 1. - g, groove * .92), 0., 1.);
  return mix(g, page.paper, quietness(u, aspect, page));
}

vec3 halftone(vec2 pixel, Page page) {
  pixel.y += uLean * uResolution.y * .05 * sin(pixel.x / uResolution.x * 3.14159);
  mat2 screen = mat2(.819, -.574, .574, .819);
  vec2 grid = screen * pixel / uCell, centre = (floor(grid) + .5) * uCell * screen;
  float d = density(centre / uResolution, page);
  float radius = sqrt(d) * .735, distance_ = length(fract(grid) - .5);
  return mix(page.ground, page.second,
    1. - smoothstep(radius - .09, radius + .09, distance_ + (d < .004 ? 1. : 0.)));
}

vec3 printPage(vec2 u, Page page) {
  if (page.slab < .5) return halftone(u * uResolution, page);
  float ratio = uResolution.x / uResolution.y;
  vec2 cover = (u - .5) * vec2(min(1., ratio / 1.6), min(1., 1.6 / ratio)) + .5;
  return min(texture(uSlab, cover).rgb * 1.13, vec3(1.)) * vec3(1., .99, .975);
}
`
