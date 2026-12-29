/** The four splashes, each one played with the champion's own power. */
export const CHAMPION_PAGES = /* glsl */ `
/** Jax: charge of the counter-attack where it is held, then its shock waves (x, y, start). */
uniform float uCharge;
uniform vec2 uChargeAt;
uniform vec3 uWaves[3];

vec3 jaxPage(vec2 uv) {
  float ratio = aspectRatio(), glow = 0.;
  vec2 bent = uv;
  for (int i = 0; i < 3; i++) {
    float age = uTime - uWaves[i].z;
    if (age < 0. || age > 2.6) continue;
    vec2 d = square(uv - uWaves[i].xy);
    float r = length(d);
    float front = bell((r - age * .95) * 8.) * exp(-age * 1.5);
    bent -= d / max(r, .001) / vec2(ratio, 1.) * front * .09;
    float spokes = abs(fract(atan(d.y, d.x) * 3.8197 + age * 2.) - .5);
    glow += front * smoothstep(.35, .0, spokes);
  }
  vec2 d = square(uv - uChargeAt);
  float r = length(d);
  float twist = uCharge * exp(-r * r * 20.) * 2.6;
  bent = uChargeAt + rotate(square(bent - uChargeAt), twist) / vec2(ratio, 1.);
  float turn = fract(atan(d.y, d.x) / TAU + uTime * .6);
  float ring = smoothstep(.006, .0, abs(r - .10 - .05 * uCharge)) * step(.02, uCharge) * step(turn, uCharge);
  return fullSplash(0, bent, 1.02 + uCharge * .05) + vec3(1., .42, .1) * (glow * .55 + ring);
}

/** Gwen: cuts across the picture (point, normal) and how far each one is open. */
uniform vec4 uCuts[6];
uniform float uCutWidths[6];

vec3 gwenPage(vec2 uv) {
  vec2 p = square(uv);
  float seam = 0.;
  // Last cut first: each one moves the paper already cut by the previous ones.
  for (int i = 5; i >= 0; i--) {
    float width = uCutWidths[i];
    if (width <= .0001) continue;
    vec2 normal = uCuts[i].zw, tangent = vec2(normal.y, -normal.x);
    float side = dot(p - square(uCuts[i].xy), normal);
    if (abs(side) < width) {
      float stripe = abs(fract((uv.x * aspectRatio() + uv.y) * 46.) - .5);
      return mix(vec3(.294, .361, 1.), vec3(.56, .914, .97), step(.32, stripe));
    }
    p += sign(side) * (tangent * width * .35 - normal * width);
    seam = max(seam, smoothstep(width + .0035, width + .0015, abs(side)));
  }
  return mix(fullSplash(1, p / vec2(aspectRatio(), 1.), 1.), vec3(1.), seam);
}

/** Qiyana: the ring turns what it covers into an element, her ultimate spreads it. */
uniform vec2 uLens;
uniform int uElementFrom;
uniform int uElementTo;
uniform float uElementMix;
uniform float uBurstAt;

vec2 nearestShard(vec2 p) {
  vec2 cell = floor(p), nearest = cell;
  float best = 9.;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 candidate = cell + vec2(i, j);
      candidate += .5 + (hash2(candidate) - .5) * .9;
      float d = distance(p, candidate);
      if (d < best) {
        best = d;
        nearest = candidate;
      }
    }
  }
  return nearest;
}
vec3 riverSplash(vec2 uv) {
  vec2 p = square(uv);
  vec2 ripple = vec2(sin(uv.y * 42. + uTime * 2.6), cos(p.x * 34. - uTime * 2.2)) * .0065;
  float caustic = pow(valueNoise(p * 13. + vec2(uTime * .5, -uTime * .35) + ripple * 50.), 3.);
  return fullSplash(2, uv + ripple, 1.16) * vec3(.72, .98, 1.18) + vec3(.35, .75, .9) * caustic * .75;
}
vec3 brushSplash(vec2 uv) {
  vec2 p = rotate(square(uv) * 15., .7 + .25 * sin(uTime * 1.3 + uv.x * 7.));
  vec2 f = fract(p) - .5;
  float leaf = smoothstep(.02, -.02, length(vec2(f.x * 2.1, f.y)) - .42 + abs(f.x) * .5);
  float vein = .6 + .4 * smoothstep(.03, .0, abs(f.x));
  vec3 art = fullSplash(2, uv + (hash2(floor(p)) - .5) * .035 * leaf, 1.16);
  return mix(art * vec3(.62, .92, .5), art * vec3(.95, 1.35, .6) + vec3(.05, .13, 0.), leaf * vein);
}
vec3 wallSplash(vec2 uv) {
  vec2 shard = nearestShard(square(uv) * 8.5);
  vec2 shardUv = shard / 8.5 / vec2(aspectRatio(), 1.);
  vec3 art = fullSplash(2, mix(uv, shardUv, .55), 1.2);
  return art * (.72 + .55 * hash(shard)) * vec3(1.16, .9, .68) + vec3(.10, .04, 0.);
}
vec3 elementSplash(int element, vec2 uv) {
  if (element == 0) return riverSplash(uv);
  if (element == 1) return brushSplash(uv);
  return wallSplash(uv);
}

/** Blade of the ring blade: three swellings turning around it. */
float ringSwelling(float angle) {
  return smoothstep(.5, .95, abs(fract(angle / TAU * 3.) - .5) * 2.);
}

vec3 qiyanaPage(vec2 uv) {
  vec2 d = square(uv - uLens);
  float r = length(d), radius = uPortrait ? .17 : .235;
  float sinceBurst = uTime - uBurstAt;
  bool isBursting = sinceBurst > 0. && sinceBurst < 2.4;
  float burst = sinceBurst * 1.5;

  vec3 color = fullSplash(2, uv, 1.);
  color = mix(color, vec3(dot(color, vec3(.33))) * .62, .34);

  float inLens = smoothstep(.002, -.002, r - radius), inBurst = 0.;
  if (isBursting) {
    float torn = (valueNoise(vec2(atan(d.y, d.x) * 4., 1.)) - .5) * .12;
    inBurst = smoothstep(.0, -.02, r - burst - torn) * (1. - smoothstep(1.6, 2.4, sinceBurst));
  }
  float covered = max(inLens, inBurst);
  if (covered > 0.) {
    float front = uElementMix * 1.6 * radius;
    vec3 element = elementSplash(r < front || inBurst > inLens ? uElementTo : uElementFrom, uv);
    element += smoothstep(.02, .0, abs(r - front)) * .6 * inLens * step(uElementMix, 1.);
    color = mix(color, element, covered);
  }

  float angle = atan(d.y, d.x) + uTime * .35 + uLean * 2.;
  float thickness = .014 + .018 * ringSwelling(angle);
  vec3 gold = mix(vec3(1., .76, .1), vec3(1., .93, .62), smoothstep(-.4, .6, sin(angle * 3. + 1.)));
  color = mix(color, gold, smoothstep(.002, -.002, abs(r - radius - .012) - thickness * .5));
  if (isBursting) color += vec3(1., .8, .3) * bell((r - burst) * 14.) * exp(-sinceBurst) * .9;
  return color;
}

/** Twitch: venom spots (x, y, start) melting together, then the burst that ends them. */
uniform vec3 uSpots[6];
uniform float uVenomBurstAt;

/** Metaball field of the spots and of the three drips under each of them. */
float venomField(vec2 uv) {
  float field = 0.;
  for (int i = 0; i < 6; i++) {
    float age = uTime - uSpots[i].z;
    if (uSpots[i].z < 0. || age < 0.) continue;
    vec2 d = square(uv - uSpots[i].xy);
    float growth = 1. - exp(-age * 9.);
    float edge = (.085 + .03 * valueNoise(vec2(atan(d.y, d.x) * 2. + float(i) * 9., 2.))) * growth;
    field += edge * edge / (dot(d, d) + .0006);
    for (int k = 0; k < 3; k++) {
      float x = (float(k) - 1.) * .052 + .01 * hash(float(i * 3 + k));
      float drip = (.10 + .16 * hash(float(i * 7 + k))) * (1. - exp(-age * .9));
      vec2 e = vec2(d.x - x, d.y + clamp(-d.y, 0., drip));
      float width = .012 * growth;
      field += width * width * .77 / (dot(e, e) + .00002);
    }
  }
  return field;
}

vec3 twitchPage(vec2 uv) {
  float field = venomField(uv), covered = smoothstep(.85, 1.05, field);
  vec2 bent = uv;
  if (field > .2) {
    bent += vec2(valueNoise(uv * 22. + uTime * .4) - .5, valueNoise(uv * 22. + 9.) - .5) * .03 * covered;
  }
  vec3 art = fullSplash(3, bent, 1.03);
  float light = dot(art, vec3(.3, .5, .2));

  vec2 d = square(uv - uPointer);
  float flicker = .94 + .06 * sin(uTime * 11.) * sin(uTime * 7.3);
  float torch = exp(-dot(d, d) * (9. / flicker));
  vec3 night = mix(vec3(light), art, .35) * vec3(.16, .24, .13);
  vec3 color = mix(night, art * 1.12, clamp(torch * 1.25, 0., 1.));

  color = mix(color, light * vec3(.95, 1.55, .28) + vec3(.20, .34, 0.), covered * .92);
  float rim = smoothstep(.12, .0, abs(field - .95)) * step(.5, field);
  color = mix(color, vec3(.9, 1., .55), rim * .75);

  float sinceBurst = uTime - uVenomBurstAt;
  if (sinceBurst > 0. && sinceBurst < 2.) {
    float front = bell((length(d) - sinceBurst * 1.6) * 6.);
    color += vec3(.6, 1., .1) * exp(-sinceBurst * 3.) * (.5 + .8 * front);
  }
  return color;
}
`
