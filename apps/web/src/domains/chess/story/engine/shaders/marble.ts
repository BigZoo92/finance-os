import { CRACK_MAP_HEIGHT, CRACK_MAP_SPAN, CRACK_MAP_WIDTH } from '../crack-map'

/** Chunks spliced into three's physical material: veins, golden breaks and the king's cracks. */

export const marbleVertexHead = /* glsl */ `#include <common>
attribute float aEdge;
varying vec3 vStone, vLocal;
varying float vEdge;`

/** Instances sample the stone at their own place, so no two pawns share their veins. */
export const marbleVertexBody = /* glsl */ `#include <begin_vertex>
vLocal = position;
vStone = position;
vEdge = aEdge;
#ifdef USE_INSTANCING
vStone = (instanceMatrix * vec4(position, 1.)).xyz * .55 + instanceMatrix[3].xyz * 3.1;
#endif`

export const marbleFragmentHead = /* glsl */ `#include <common>
precision highp sampler3D;
varying vec3 vStone, vLocal;
varying float vEdge;
uniform sampler3D uNoise;
uniform sampler2D uCracks;
uniform float uCrackReveal, uCrackSelected, uStoneTime;
float gBronze, gGlow;
float stoneNoise(vec3 p) {
  return texture(uNoise, p * .125).r + .22 * (texture(uNoise, p * .51 + .3).r - .5);
}`

const crackLayer = /* glsl */ `
vec2 crackAt = vec2(fract(atan(-vLocal.z, vLocal.x) / 6.2831853), vLocal.y / ${CRACK_MAP_SPAN.toFixed(2)});
vec4 crack = texture(uCracks, crackAt);
gBronze = max(gBronze, crack.g * uCrackReveal);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.025, .02, .025), smoothstep(.25, .7, crack.r * uCrackReveal));
vec4 crackTexel = texelFetch(uCracks, ivec2(crackAt * vec2(${CRACK_MAP_WIDTH}., ${CRACK_MAP_HEIGHT}.)), 0);
float crackGame = floor(crackTexel.b * 255. + .5) + 256. * floor(crackTexel.a * 255. + .5);
if (uCrackSelected > 0. && abs(crackGame - uCrackSelected) < .5)
  gGlow = uCrackReveal * max(smoothstep(.1, .5, crack.r), smoothstep(.1, .5, crack.g));`

export const marbleColor = ({ cracks, shard }: { cracks: boolean; shard: boolean }) => /* glsl */ `
#include <color_fragment>
gBronze = ${shard ? 'step(vEdge, 0.)' : '0.'};
gGlow = 0.;
vec3 stone = vStone * 1.15;
float warp = stoneNoise(stone * 1.4 + stoneNoise(stone * 2.1) * 2.2);
float wide = pow(1. - abs(sin((stone.x * .9 + stone.y * 1.35 + stone.z * .7 + warp * 4.6) * 1.55)), 16.);
float fine = pow(1. - abs(sin((stone.x * -1.6 + stone.y * 2.1 + warp * 7.) * 2.3)), 26.);
float luminance_ = dot(diffuseColor.rgb, vec3(.33));
bool isBlack = luminance_ < .25;
vec3 veinColor = isBlack ? vec3(.62, .56, .5) : vec3(.31, .32, .37);
diffuseColor.rgb *= mix(1., .86, smoothstep(.35, .75, stoneNoise(stone * 2.4 + warp)));
diffuseColor.rgb = mix(diffuseColor.rgb, veinColor,
  clamp(wide * .9 * smoothstep(.28, .58, warp) + fine * .45, 0., 1.) * (isBlack ? .75 : 1.));
${cracks ? crackLayer : ''}
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.93, .55, .24), smoothstep(.3, .6, gBronze));
diffuseColor.rgb *= mix(1., abs(vEdge), .75);`

export const marbleRoughness = /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor + .1 * texture(uNoise, vStone * 1.3).r, .25, smoothstep(.3, .6, gBronze));`

export const marbleMetalness = /* glsl */ `#include <metalnessmap_fragment>
metalnessFactor = .82 * smoothstep(.3, .6, gBronze);`

export const marbleEmissive = /* glsl */ `#include <emissivemap_fragment>
float rim = pow(1. - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.6);
totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .74, .62) * rim * .15 * (1. - smoothstep(.3, .6, gBronze));
totalEmissiveRadiance += vec3(1., .35, .85) * gGlow * (1.3 + .5 * sin(uStoneTime * 5.));`

/** Shadow printed with the same halftone screen as the page. */
export const halftoneShadow = /* glsl */ `
float shadow = (1. - getShadowMask()) * mix(1., .1, smoothstep(.12, 1., distance(vWorld, uCentre) / uFade));
vec2 grid = mat2(.819, -.574, .574, .819) * gl_FragCoord.xy / uDot;
float radius = sqrt(shadow) * .72, dotDistance = length(fract(grid) - .5);
gl_FragColor = vec4(color, opacity * (1. - smoothstep(radius - .07, radius + .05, dotDistance)) * step(.004, shadow));`
