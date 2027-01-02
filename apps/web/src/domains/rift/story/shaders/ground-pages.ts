/** Quiet grounds: the fog around the map, the lane of the game, the four splashes at night. */
export const GROUND_PAGES = /* glsl */ `
vec3 mapPage(vec2 uv) {
  vec2 p = square(uv) * 1.7 + vec2(uTime * .02, uLean * .2);
  float fog = cloudNoise(p + cloudNoise(p * 1.4 + uTime * .03) * 1.3);
  vec2 d = square(uv - uPointer);
  vec3 color = mix(vec3(.045, .04, .09), vec3(.16, .13, .33), smoothstep(.35, .8, fog));
  return color * (1. + .5 * exp(-dot(d, d) * 7.));
}

vec3 lastHitPage(vec2 uv) {
  float lane = smoothstep(.55, .0, abs(uv.y - .42 - uLean * .05 * sin(uv.x * 5.)));
  float size = .12 + .26 * lane;
  float inDot = smoothstep(size + .05, size - .05, length(fract(printPixel(uv) / 18.) - .5));
  return mix(vec3(.773, .902, .824), vec3(.60, .80, .70), inDot);
}

vec3 advicePage(vec2 uv) {
  float column = min(floor(uv.x * 4.), 3.);
  float slide = uLean * .05 * (mod(column, 2.) * 2. - 1.);
  float x = (fract(uv.x * 4.) - .5) / 4. * aspectRatio() * 1.5 + (uPointer.x - .5) * .05;
  vec3 art = windowSplash(int(column), vec2(x, (uv.y + slide - .5) * 1.02));
  return mix(vec3(dot(art, vec3(.33))) * vec3(.30, .26, .46), INK, .42);
}
`
