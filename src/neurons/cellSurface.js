import { NOISE } from '../gfx/glsl.js';
import { PART } from './morphology.js';

// All samples use cell coordinates. The pattern stays attached when the
// brain moves, the camera rolls or the lesson tracks a pulse down the axon.
export const CELL_SURFACE = /* glsl */ `
${NOISE}
in vec3 vLocal;
in vec4 vSurface;
in float vScale;
uniform mat3 normalMatrix;
uniform float uPixel;
uniform float uDetail;

vec3 cellSurface(int part, vec3 plain, vec3 N, vec3 V, float amount, out float stain) {
  bool soma = part == ${PART.soma};
  bool nucleus = part == ${PART.nucleus};
  bool sheath = part == ${PART.myelin};
  bool fiber = !soma && !nucleus && part != ${PART.bouton} && part != ${PART.spine};
  vec3 p = vLocal / vSurface.w;
  if (nucleus) p.y -= .05 / .45;
  if (fiber) p = vec3(vSurface.xy, vDist * (sheath ? 245. : 490.));
  // Derivatives must be evaluated before branching on pixel coverage.
  vec3 dx = dFdx(p), dy = dFdy(p);
  float footprint = max(length(dx),length(dy));
  float fine = 1. - smoothstep(.018,.11,footprint);
  float micro = (1. - smoothstep(.004,.027,footprint)) * (.25 + .75 * uDetail);
  stain = 0.;
  if (amount <= 0.) return plain;

  vec3 largeScale = sheath ? vec3(3.,3.,1.74) : fiber ? vec3(3.7,3.7,.94) : vec3(4.6);
  vec3 grainScale = sheath ? vec3(19.,19.,14.) : fiber ? vec3(17.,17.,7.) : vec3(23.);
  vec4 broad = noised(p * largeScale);
  vec4 grain = vec4(0.);
  vec4 speck = vec4(0.);
  if (fine > 0.) grain = noised(p * grainScale + broad.x*1.8) * fine;
  if (micro > 0.) speck = noised(p * 81. + grain.x * 1.6) * micro;
  vec3 slope = .046 * broad.yzw + .095 * grain.yzw + .074 * speck.yzw;
  vec3 n = mat3(viewMatrix) * N;
  vec3 v = mat3(viewMatrix) * V;
  n = normalize(n + vec3(dot(normalize(dx),slope),dot(normalize(dy),slope),0.));
  vec3 light = normalize(vec3(-.55,.75,.55));
  float diffuse = max(0., .35 + .65 * dot(n, light));
  float sculpt = pow(clamp(dot(n,v),0.,1.),1.7);
  float rim = pow(1. - clamp(dot(n,v),0.,1.),2.);
  float shine = pow(max(0.,dot(n,normalize(light + v))), 36.);
  float tissue = clamp(.47 + .91*broad.x + .65*grain.x + .5*speck.x,0.,1.);
  vec3 tint = pow(uColor,vec3(2.3));
  vec3 pigment = mix(tint*tint*.088 + vec3(.006,.009,.034), tint*.68, tissue);
  vec3 glow = tint * 1.18;
  vec3 inner = vec3(0.);
  if (nucleus) {
    // Project an off-center nucleolus through the envelope. Its parallax
    // follows the view in local space without a volume ray march.
    vec3 ray = normalize(transpose(normalMatrix) * v);
    vec3 offset = p - vec3(.18,.12,-.14);
    vec3 crossSection = offset - ray * dot(offset,ray);
    float r = length(crossSection) + .032 * grain.x;
    float core = 1. - smoothstep(.23,.36,r);
    float chromatin = smoothstep(.06,.46,abs(broad.x + .32*grain.x));
    pigment = mix(vec3(.043,.025,.14),vec3(.43,.34,1.14),tissue);
    pigment *= 1. - chromatin * .61;
    float pores = smoothstep(.33,.53,grain.x);
    pigment += vec3(.41,.61,1.) * pores * (1. - smoothstep(.48,.57,grain.x));
    pigment = mix(pigment,vec3(.115,.014,.12) * (1. + grain.x),core*.95);
    inner = vec3(.75,.43,1.) * (.28*exp(-18.*abs(r-.3)) + .11*chromatin);
    glow = vec3(.49,.78,1.6);
  } else if (sheath) {
    // Lamellar edges at each paranode follow the length of this sheath.
    float edge = vSurface.z * 1000.;
    float collar = 1. - smoothstep(2.,6.,edge);
    float layers = .5 + .5*cos(edge*7.6 + broad.x * 1.55);
    pigment = mix(vec3(.18,.14,.14),vec3(1.14,.92,.58),tissue);
    pigment *= 1. - collar * (.24 + .38*layers*fine);
    pigment += vec3(.39,.42,.47)*smoothstep(.27,.53,grain.x);
    inner = vec3(.95,.73,.39) * collar * fine * pow(1.-layers,4.) * .38;
    glow = vec3(1.3,1.04,.71);
  } else if (fiber) {
    // Seamless longitudinal striations around a parallel-transported frame.
    float a = atan(p.y,p.x);
    float bundle = .5 + .5*cos(21.*a + 2.8*broad.x + .56*sin(p.z*2.));
    pigment *= .85 + .37 * bundle;
    inner = tint * (.025 + .17*fine*pow(bundle,6.));
    inner += vec3(.42,.79,.94)*smoothstep(.35,.56,grain.x + .64*speck.x);
    if (part == ${PART.node}) {
      float clusters = smoothstep(.14,.42,grain.x);
      inner += vec3(.27,1.07,1.37) * clusters;
    }
  } else if (soma) {
    stain = amount * tissue;
    inner = tint * (.04 + .36*smoothstep(.19,.51,grain.x + speck.x * .42));
  } else if (part == ${PART.bouton}) {
    pigment = mix(vec3(.25,.047,.038),vec3(1.35,.54,.19),tissue);
    glow = vec3(1.8,.65,.24);
  }
  vec3 shaded = pigment * (.16 + 1.38*diffuse) * (.36 + .8*sculpt)
    + vec3(.81,.86,1.) * shine * .68;
  vec3 color = shaded + glow * rim * rim * 1.18 + inner;
  float root = smoothstep(.48,1.,-vSurface.z);
  color = mix(color, tint * (.05 + .22 * tissue),root);
  return mix(plain,color,amount);
}
`;
