/**
 * Nine ways to turn a page. `turnPage` says where a pixel reads the leaving page (`from`) or the
 * arriving one (`to`). `side`: 0 leaving, 1 arriving, 2 the gap between them. `edge` is a flat
 * colour laid on the seam. The indices are those of `PAGE_TURNS` in `model/pages.ts`.
 */
export const pageTurns = /* glsl */ `
uniform float uTurn, uAmount, uTour[64];
uniform vec2 uOrigin, uResolution;
uniform sampler2D uQueen;

struct Turned { vec2 from; vec2 to; float side; float shade; vec4 edge; };

const float PI = 3.14159;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 17.7)); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(
    mix(hash(i), hash(i + vec2(1, 0)), f.x),
    mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x),
    f.y);
}
vec2 rotate(vec2 v, float angle) {
  float c = cos(angle), s = sin(angle);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}
/* cell centre in xy, distance to the nearest border in z */
vec3 voronoi(vec2 p) {
  vec2 cell = floor(p), best = cell;
  float first = 9., second = 9.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = cell + vec2(i, j);
    c += .5 + (hash2(c) - .5) * .9;
    float d = distance(p, c);
    if (d < first) { second = first; first = d; best = c; }
    else if (d < second) second = d;
  }
  return vec3(best, second - first);
}
float jagged(float x) {
  return (noise(vec2(x * 4., 3.)) - .5) * .2 + (noise(vec2(x * 17., 8.)) - .5) * .05;
}

/* struck pane: it bursts from the point of impact */
void turnPane(vec2 u, vec2 aspect, float m, inout Turned p) {
  const float CELLS = 4.4;
  vec2 q = u * aspect * CELLS;
  vec3 cell = voronoi(q);
  float reach = distance(cell.xy / CELLS, uOrigin * aspect);
  float l = clamp((m * 1.8 - reach * .7) / .7, 0., 1.);
  l = l * l * (1.6 - .6 * l);
  if (l >= 1.) { p.side = 1.; return; }
  vec2 local = rotate((q - cell.xy) / (1. - l), (hash(cell.xy) - .5) * l * 3.4);
  vec3 source = voronoi(cell.xy + local);
  if (distance(source.xy, cell.xy) > .01) {
    p.side = 1.;
    p.edge = vec4(0., 0., 0., .28 * (1. - l));
    return;
  }
  p.from = (cell.xy + local) / CELLS / aspect + vec2(0., l * l * .3);
  p.shade = 1. - .5 * l * hash(cell.xy + 3.);
  p.edge = vec4(.95, .62, .27,
    smoothstep(.07, .02, source.z) * smoothstep(0., .06, l + step(reach, m * 1.9) * .03));
}

/* toppled like a pawn, on its corner */
void turnTopple(vec2 u, vec2 aspect, float m, inout Turned p) {
  float angle = m * m * (1. + .6 * m) / 1.6 * 1.95;
  vec2 pivot = vec2(1., 0.);
  p.from = rotate((u - pivot) * aspect, angle) / aspect + pivot;
  vec2 outside = (abs(p.from - .5) - .5) * aspect;
  float d = max(outside.x, outside.y);
  if (d > 0.) { p.side = 1.; p.edge = vec4(.03, .02, .1, .5 * exp(-d * 9.)); }
  else p.shade = 1. - .25 * m;
}

/* twenty-four hours, one after the other */
void turnHours(vec2 u, vec2 aspect, float m, inout Turned p) {
  vec2 r = (u - uOrigin) * aspect;
  float hour = floor(fract(atan(r.x, r.y) / 6.2831853) * 24.);
  float l = clamp((m - hour / 24. * .66) / .34, 0., 1.), radius = l * l * 2.;
  p.side = step(length(r), radius);
  p.edge = vec4(1., .93, .6,
    smoothstep(.07 * (.3 + radius), 0., abs(length(r) - radius)) * step(.001, l) * step(l, .999));
}

/* a knight visits the 64 squares, each one flips */
void turnKnight(vec2 u, float m, inout Turned p) {
  vec2 square = floor(u * 8.), local = fract(u * 8.) - .5;
  float order = uTour[int(square.y) * 8 + int(square.x)] / 63.;
  float l = clamp((m - order * .74) / .26, 0., 1.), c = cos(l * PI);
  local.x /= max(abs(c), .001);
  if (abs(local.x) > .5) { p.side = 2.; return; }
  vec2 source = (square + .5 + local) / 8.;
  p.shade = l <= 0. || l >= 1. ? 1. : .3 + .7 * abs(c);
  if (l < .5) p.from = source;
  else { p.to = source; p.side = 1.; }
}

/* veins run first, stone follows */
void turnVeins(vec2 u, vec2 centered, float m, inout Turned p) {
  vec2 q = centered * 2.1;
  float n1 = noise(q * 1.2 + 4.), n2 = noise(q * 2.6 + n1 * 2.4);
  float ridge = pow(1. - abs(2. * noise(q * 1.05 + vec2(n1, n2) * 1.5) - 1.), 6.);
  float front = m * 1.22 - (u.x * .62 + .46 * (1. - ridge) + .07 * noise(q * 13.));
  p.side = step(0., front);
  p.edge = vec4(.66, .35, .1, smoothstep(.022, 0., abs(front)));
}

/* one golden crack, two halves */
void turnCrack(vec2 centered, vec2 aspect, float m, inout Turned p) {
  vec2 normal = normalize(vec2(-.62, 1.)), along = vec2(normal.y, -normal.x);
  float move = clamp((m - .3) / .7, 0., 1.), offset = move * move * 1.45;
  vec2 upper = centered - normal * offset, lower = centered + normal * offset, half_ = centered;
  float s1 = dot(upper, normal) + jagged(dot(upper, along));
  float s2 = dot(lower, normal) + jagged(dot(lower, along));
  float gap = 1.;
  p.side = 1.;
  if (s1 > 0.) { half_ = upper; p.side = 0.; gap = s1; }
  else if (s2 < 0.) { half_ = lower; p.side = 0.; gap = -s2; }
  if (p.side < .5) p.from = half_ / aspect + .5;
  if (p.side < .5 && max(abs(p.from.x - .5), abs(p.from.y - .5)) > .5) p.side = 1.;
  if (p.side < .5) p.edge = vec4(.95, .64, .28,
    smoothstep(.013, .006, gap) * step(dot(half_, along) / aspect.x + .62, m / .28 * 1.25));
}

/* the queen comes straight at you */
void turnQueen(vec2 centered, float m, inout Turned p) {
  float enter = clamp(m / .34, 0., 1.), grow = clamp((m - .34) / .66, 0., 1.);
  float size = .78 * (1. - pow(1. - enter, 3.)) * exp(grow * grow * 3.1) + .001;
  float focus = mix(.5, .09, smoothstep(0., .5, grow));
  vec2 q = rotate(centered, (1. - enter) * 1.2) / size;
  vec2 source = vec2(.5 + q.x / .4828, focus + q.y);
  if (source.x > 0. && source.x < 1. && source.y > 0. && source.y < 1.)
    p.side = step(.5, texture(uQueen, source).a);
}

/* the page is a fluted column and it turns */
void turnFlutes(vec2 u, float m, inout Turned p) {
  float count = uResolution.x > uResolution.y ? 15. : 8., flute = floor(u.x * count);
  float l = clamp((m - abs(flute + .5 - count * .5) / (count * .5) * .42) / .58, 0., 1.);
  l = l * l * (3. - 2. * l);
  float c = cos(l * PI), x = (fract(u.x * count) - .5) / max(abs(c), .001);
  if (abs(x) > .5) { p.side = 2.; return; }
  float slide = sin(l * PI) * .12 * (mod(flute, 2.) * 2. - 1.);
  vec2 source = vec2((flute + .5 + x) / count, u.y + slide);
  p.shade = l <= 0. || l >= 1. ? 1. : (.28 + .72 * abs(c)) * (1. - .7 * abs(x) * sin(l * PI));
  if (l < .5) p.from = source;
  else { p.to = source; p.side = 1.; }
}

/* carved away, stroke by stroke */
void turnChisel(vec2 centered, float m, inout Turned p) {
  vec2 q = rotate(centered, .62);
  float y = q.y * 12. + (noise(vec2(q.x * 2.5, 1.)) - .5) * .8, stroke = floor(y);
  float x = mod(stroke, 2.) < 1. ? q.x : -q.x;
  float reach = mix(-1.6, 1.7, clamp(m * 1.75 - hash(vec2(stroke, 2.)) * .75, 0., 1.));
  float front = reach - x - (noise(vec2(y * 7., q.x * 5.)) - .5) * .5 - abs(fract(y) - .5) * .5;
  p.side = step(0., front);
  p.edge = vec4(1., .8, .97, smoothstep(.05, 0., abs(front)));
}

Turned turnPage(vec2 u) {
  Turned p = Turned(u, u, 0., 1., vec4(0.));
  float m = uAmount;
  if (m <= 0.) return p;
  if (m >= 1.) { p.side = 1.; return p; }
  vec2 aspect = vec2(uResolution.x / uResolution.y, 1.), centered = (u - .5) * aspect;
  if (uTurn < .5) turnPane(u, aspect, m, p);
  else if (uTurn < 1.5) turnTopple(u, aspect, m, p);
  else if (uTurn < 2.5) turnHours(u, aspect, m, p);
  else if (uTurn < 3.5) turnKnight(u, m, p);
  else if (uTurn < 4.5) turnVeins(u, centered, m, p);
  else if (uTurn < 5.5) turnCrack(centered, aspect, m, p);
  else if (uTurn < 6.5) turnQueen(centered, m, p);
  else if (uTurn < 7.5) turnFlutes(u, m, p);
  else turnChisel(centered, m, p);
  return p;
}
`
