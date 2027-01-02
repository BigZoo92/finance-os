/**
 * Eight ways to turn a page, one per boundary. Each one fills a `Turn`: where to read the page
 * before and the page after, which one shows here, and the edge between them.
 */
export const PAGE_TURN_FUNCTIONS = /* glsl */ `
struct Turn {
  vec2 before;
  vec2 after;
  bool showsAfter;
  float shade;
  /** Color and opacity of the edge. */
  vec4 edge;
};

float ease(float t) {
  t = clamp(t, 0., 1.);
  return t * t * (3. - 2. * t);
}
vec2 pageScale() {
  return vec2(aspectRatio(), 1.);
}

/** Paper blinds with round heads, up and down in turn. */
void turnBlinds(vec2 uv, float amount, inout Turn turn) {
  float count = aspectRatio() > 1. ? 30. : 14., x = uv.x * count, blind = floor(x);
  bool rises = mod(blind, 2.) < .5;
  float y = rises ? uv.y : 1. - uv.y;
  float delay = .55 * hash(blind + 3.) + .45 * abs(blind / count - .5) * 2.;
  float progress = ease(amount * 1.7 - .7 * delay);
  float across = (fract(x) - .5) * 2.;
  float head = (1. - sqrt(max(0., 1. - across * across))) * aspectRatio() / count * .5;
  float edge = progress * 1.12 - head - y;
  float way = rises ? 1. : -1.;
  turn.showsAfter = edge >= 0.;
  turn.after.y += way * (1. - progress) * .3;
  turn.before.y -= way * progress * .12;
  turn.edge = vec4(INK, smoothstep(.012, .004, abs(edge)));
}

/** A counter-attack opens the page from its middle. */
void turnShockwave(vec2 uv, float amount, inout Turn turn) {
  vec2 d = square(uv - .5);
  float r = length(d), front = amount * amount * 2.3, push = exp(-abs(r - front) * 8.);
  vec2 way = d / max(r, .001) / pageScale();
  turn.showsAfter = r <= front;
  turn.before = uv + way * push * .16 * (1. - .6 * amount);
  turn.after = uv - way * push * .12;
  float sparks = step(.42, fract(atan(d.y, d.x) * 2.5465 + amount * 3.));
  float rim = smoothstep(.022, .008, abs(r - front)) + sparks * smoothstep(.012, .004, abs(r - front - .05));
  turn.edge = vec4(1., .42, .1, rim);
}

/** Pinking shears run across, then the two halves of the page fall apart. */
void turnScissors(vec2 uv, float amount, inout Turn turn) {
  vec2 p = square(uv - .5), normal = normalize(vec2(-.5, 1.)), tangent = vec2(normal.y, -normal.x);
  float fall = clamp((amount - .32) / .68, 0., 1.);
  fall *= fall;
  turn.showsAfter = true;
  for (int i = 0; i < 2; i++) {
    float side = i == 0 ? 1. : -1.;
    vec2 piece = rotate(p - normal * fall * 1.5 * side, side * fall * .35);
    float along = dot(piece, tangent);
    float teeth = (abs(fract(along * 13.) - .5) - .25) * .055;
    float inside = (dot(piece, normal) + teeth) * side;
    vec2 at = piece / pageScale() + .5;
    if (inside > 0. && max(abs(at.x - .5), abs(at.y - .5)) < .5) {
      turn.before = at;
      turn.showsAfter = false;
      float isCut = step(along / aspectRatio() + .62, amount / .3 * 1.25);
      turn.edge = vec4(1., 1., 1., smoothstep(.011, .006, inside) * isCut);
      return;
    }
  }
  turn.shade = .75 + .25 * sqrt(fall);
}

/** Qiyana's ring blade rolls across and leaves the next page behind it. */
void turnRing(vec2 uv, float amount, inout Turn turn) {
  float radius = aspectRatio() > 1. ? .36 : .22;
  float x = mix(-radius - .25, aspectRatio() + radius + .5, amount), y = uv.y - .5;
  vec2 p = vec2(uv.x * aspectRatio() - x, y);
  float r = length(p);
  turn.showsAfter = p.x <= -.55 * y * y;
  if (r < radius) {
    turn.showsAfter = true;
    vec2 rolled = rotate(p * .62, -x / radius * .35) - p;
    turn.after = uv + rolled / pageScale() * (1. - smoothstep(.2, 1., r / radius));
  } else {
    turn.before.x -= .05 * exp(-(r - radius) * 9.);
  }
  float swelling = ringSwelling(atan(p.y, p.x) + x / radius);
  turn.edge = vec4(1., .8, .2, smoothstep(.004, .0, abs(r - radius) - .016 - .02 * swelling));
}

/** The page melts and drips off the screen. */
void turnVenom(vec2 uv, float amount, inout Turn turn) {
  float x = uv.x * aspectRatio();
  float delay = valueNoise(vec2(x * 5., 1.)) * .55 + valueNoise(vec2(x * 17., 4.)) * .3
    + valueNoise(vec2(x * 47., 9.)) * .06;
  float progress = clamp((amount * 1.75 - delay) / .95, 0., 1.);
  float sway = (valueNoise(vec2(x * 9., uv.y * 3. + amount * 4.)) - .5) * .05 * progress;
  turn.before = uv + vec2(sway, progress * progress * 1.25);
  turn.showsAfter = turn.before.y >= 1.;
  float drip = smoothstep(.035, .0, 1. - turn.before.y) * step(turn.before.y, 1.) * step(.001, progress);
  turn.edge = vec4(.72, .95, .24, drip * .95);
  if (turn.showsAfter) turn.shade = mix(.55, 1., smoothstep(0., .25, turn.before.y - 1.));
}

/** Smoke grenades: seven clouds grow until they meet. */
void turnSmoke(vec2 uv, float amount, inout Turn turn) {
  float cloud = 9.;
  for (int i = 0; i < 7; i++) {
    float index = float(i), growth = ease((amount - index * .075) / .5);
    if (growth <= 0.) continue;
    vec2 center = vec2(.12 + .76 * hash(index + 2.3), .12 + .76 * hash(index * 3.7 + 1.));
    cloud = min(cloud, length(square(uv - center)) - growth * (.42 + amount * 1.1));
  }
  cloud += (cloudNoise(square(uv - .5) * 4.5 + amount * 2.) - .5) * .13;
  turn.showsAfter = cloud <= 0.;
  turn.shade = turn.showsAfter ? 1. : 1. - .6 * amount;
  turn.edge = vec4(.76, .62, 1., smoothstep(.05, .0, abs(cloud)) * .8);
}

/** Five slanted blades slide past each other. */
void turnBlades(vec2 uv, float amount, inout Turn turn) {
  const float SLANT = .62, WIDTH = .3;
  vec2 p = rotate(square(uv - .5), -SLANT);
  float blade = clamp(floor(p.y / WIDTH + .5), -2., 2.);
  float progress = ease((amount - abs(blade) * .13 - .05 * hash(blade)) / .7);
  float way = mod(blade, 2.) == 0. ? 1. : -1.;
  float edge = progress * 2.5 - 1.25 - p.x * way;
  turn.showsAfter = edge >= 0.;
  turn.before = rotate(p - vec2(way * progress * .5, 0.), SLANT) / pageScale() + .5;
  turn.after = rotate(p + vec2(way * (1. - progress) * .5, 0.), SLANT) / pageScale() + .5;
  float isMoving = step(.01, progress) * step(progress, .99);
  float gap = smoothstep(.006, .002, abs(abs(p.y - blade * WIDTH) - WIDTH * .5)) * isMoving;
  turn.edge = vec4(.02, .22, .17, smoothstep(.02, .006, abs(edge)) + .8 * gap);
}

/** The page is minted into coins that flip one after the other. */
void turnCoins(vec2 uv, float amount, inout Turn turn) {
  float count = aspectRatio() > 1. ? 9. : 15.;
  vec2 grid = square(uv) * count, center = floor(grid) + .5, p = grid - center;
  float delay = distance(center / count, square(vec2(.5, .45))) / 1.3 + .12 * hash(center);
  float progress = clamp(amount * 1.6 - .6 * delay, 0., 1.);
  float flip = progress * PI, face = abs(cos(flip)), radius = .5 + .25 * sin(flip);
  turn.showsAfter = progress >= .5;
  if (progress <= 0. || progress >= 1.) return;
  vec2 coin = vec2(p.x / max(face, .02), p.y);
  float r = length(coin);
  if (r >= radius) {
    turn.shade = .7;
    return;
  }
  turn.before = turn.after = (center + coin) / count / pageScale();
  turn.shade = .45 + .6 * face;
  turn.edge = vec4(1., .8, .25, .35 * sin(flip) + smoothstep(.07, .03, radius - r));
}
`
