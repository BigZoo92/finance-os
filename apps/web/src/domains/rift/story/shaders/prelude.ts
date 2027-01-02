/** Inputs, noise and splash sampling shared by every page. `uv` starts at the bottom left. */
export const PRELUDE = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

out vec4 fragColor;

uniform vec2 uResolution;
uniform bool uPortrait;
uniform float uTime;
uniform vec2 uPointer;
/** Spring of the scroll gesture, about -1 to 1. */
uniform float uLean;

uniform sampler2D uSplash0;
uniform sampler2D uSplash1;
uniform sampler2D uSplash2;
uniform sampler2D uSplash3;
/** Point of each splash kept in frame, from its top left corner. */
uniform vec2 uFocus[4];
uniform vec3 uAccents[4];

const float SPLASH_ASPECT = 1.6946;
const float PI = 3.14159265;
const float TAU = 6.2831853;
const vec3 INK = vec3(.043, .039, .047);
const vec3 PAPER = vec3(.961, .957, .937);

float aspectRatio() {
  return uResolution.x / uResolution.y;
}
/** Screen space where one unit is the height of the page. */
vec2 square(vec2 uv) {
  return uv * vec2(aspectRatio(), 1.);
}
/** Pixel of a page 900 high, so printed dots keep their size on every screen. */
vec2 printPixel(vec2 uv) {
  return uv * uResolution / (uResolution.y / 900.);
}
vec2 rotate(vec2 v, float angle) {
  float c = cos(angle), s = sin(angle);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}
float bell(float x) {
  return exp(-x * x);
}

float hash(float x) {
  return fract(sin(x * 127.1) * 43758.5453);
}
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec2 hash2(vec2 p) {
  return vec2(hash(p), hash(p + 17.7));
}
float valueNoise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  float low = mix(hash(cell), hash(cell + vec2(1, 0)), f.x);
  float high = mix(hash(cell + vec2(0, 1)), hash(cell + vec2(1, 1)), f.x);
  return mix(low, high, f.y);
}
float cloudNoise(vec2 p) {
  return valueNoise(p) * .55 + valueNoise(p * 2.1 + 3.) * .3 + valueNoise(p * 4.3 + 7.) * .15;
}

/** Splash of a champion, mirrored past its edges. */
vec3 splash(int champion, vec2 at) {
  at = 1. - abs(1. - mod(at, 2.));
  if (champion == 0) return texture(uSplash0, at).rgb;
  if (champion == 1) return texture(uSplash1, at).rgb;
  if (champion == 2) return texture(uSplash2, at).rgb;
  return texture(uSplash3, at).rgb;
}
/** Full page splash: the focus stays in frame and near parts follow the pointer more. */
vec3 fullSplash(int champion, vec2 uv, float zoom) {
  float ratio = aspectRatio();
  vec2 focus = uFocus[champion];
  vec2 span = vec2(min(1., ratio / SPLASH_ASPECT), min(1., SPLASH_ASPECT / ratio)) / zoom;
  vec2 at = vec2(uv.x, 1. - uv.y) * span + (1. - span) * focus;
  float nearness = 1. - smoothstep(.1, .7, distance(at, focus));
  at += (uPointer - .5) * vec2(-1., 1.) * (.008 + .022 * nearness);
  return splash(champion, at);
}
/** Splash seen through a window centred on its focus. \`offset\` is in page heights. */
vec3 windowSplash(int champion, vec2 offset) {
  return splash(champion, uFocus[champion] + vec2(offset.x / SPLASH_ASPECT, -offset.y) * .92);
}
`
