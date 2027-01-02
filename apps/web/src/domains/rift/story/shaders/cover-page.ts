/** The word RIFT cut out of paper, one champion per letter, under a halftone plate. */
export const COVER_PAGE = /* glsl */ `
uniform sampler2D uLetters;
/** Horizontal edges of the four letters, and the height of their middle. */
uniform float uLetterEdges[5];
uniform float uLetterMiddle;
uniform vec2 uPlate;

/** Rectangle with its top right and bottom left corners cut. */
float notchedPlate(vec2 p, vec2 halfSize, float cut) {
  vec2 q = abs(p) - halfSize;
  float edge = halfSize.x + halfSize.y - cut;
  float gap = max(q.x, q.y);
  gap = max(gap, (p.x + p.y - edge) * .7071);
  return max(gap, (-p.x - p.y - edge) * .7071);
}

vec3 coverPage(vec2 uv) {
  float ratio = aspectRatio(), effort = abs(uLean);
  vec2 bent = uv;
  bent.y += uLean * .05 * sin((uv.x + .2) * 4.);
  vec2 toPointer = square(uv - uPointer);
  bent += normalize(toPointer + 1e-4) * exp(-dot(toPointer, toPointer) * 26.) * .012 * (1. + effort * 3.);

  int letter = bent.x < uLetterEdges[1] ? 0 : bent.x < uLetterEdges[2] ? 1 : bent.x < uLetterEdges[3] ? 2 : 3;
  float left = uLetterEdges[letter], right = uLetterEdges[letter + 1];
  float inLetter = texture(uLetters, vec2(bent.x, 1. - bent.y)).r;
  vec2 offset = vec2((bent.x - (left + right) * .5) * ratio, bent.y - uLetterMiddle);
  vec3 art = windowSplash(letter, offset);

  float rule = min(abs(uv.x - left), abs(uv.x - right)) * uResolution.x;
  vec3 paper = mix(PAPER, vec3(.86, .84, .88), 1. - smoothstep(.6, 1.4, rule));
  vec3 page = mix(paper, art, inLetter);

  vec2 plateAt = rotate(square(uv - uPlate), uLean * .5 + .02);
  vec2 plateSize = vec2(.2, .27) * clamp(ratio * .95, .5, 1.) * (1. + effort * .4);
  float plate = notchedPlate(plateAt, plateSize, .07);
  float light = dot(art, vec3(.3, .55, .15));
  float screenDot = length(fract(rotate(printPixel(uv) / 7., .6)) - .5);
  float inkAmount = smoothstep(-.09, .09, sqrt(clamp(1. - light * 1.35, 0., 1.)) * .72 - screenDot);
  vec3 halftone = mix(uAccents[letter], INK, inkAmount);
  vec3 plated = mix(art * 1.02, halftone, inLetter);

  vec3 color = mix(page, plated, smoothstep(.0015, -.0015, plate));
  return mix(color, INK, smoothstep(.0035, .001, abs(plate)));
}
`
