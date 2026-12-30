// GLSL for the plan. Every vertex of the building is y * rise(phase): 0 is the drawing, 1 the building.

const RISE = /* glsl */ `
  uniform float uT;
  float riseOf(float phase) {
    float x = clamp((uT - phase * 0.62) / 0.38, 0.0, 1.0);
    return x * x * (3.0 - 2.0 * x) + 0.05 * sin(3.14159 * x) * x;
  }
  vec3 raised(vec3 p, float layer, float r) {
    return vec3(p.x, p.y * r + layer * 0.012 * (1.0 - min(r, 1.0)), p.z);
  }
`;

const NOISE = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
`;

// Light of the open sheet and of the sky above it. The page fades into this, so the paper has no edge.
const SKY = /* glsl */ `
  uniform vec3 uSunLight, uSkyLight, uNightSky, uZenith, uPaper;
  uniform float uNight, uStars;
  vec3 horizon() { return uPaper * (uSunLight + uSkyLight + uNightSky * uNight); }
  vec3 skyColour(vec3 d) { return mix(horizon(), uZenith, smoothstep(0.0, uStars > 0.0 ? 0.30 : 0.55, d.y)); }
`;

export const buildingVert = /* glsl */ `
  in vec4 meta;               // phase, layer, material
  in vec2 light;
  uniform float uMirror;
  uniform vec3 uPalette[7];
  flat out vec3 vAlbedo;
  out vec3 vPos, vWorld, vN; out vec2 vUv; out float vRise, vPhase; flat out int vMat; flat out float vLayer;
  ${RISE}
  void main() {
    float r = riseOf(meta.x);
    int matIdx = clamp(int(meta.z + 0.5), 0, 6);
    vRise = min(r, 1.0); vPhase = meta.x; vMat = matIdx; vLayer = meta.y;
    vAlbedo = uPalette[matIdx];
    vPos = position; vUv = light;
    vN = vec3(normal.x * r, normal.y, normal.z * r);
    vec3 w = raised(position, meta.y, r);
    vWorld = w;
    w.y *= uMirror;
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
  }
`;

export const depthVert = /* glsl */ `
  in vec4 meta;
  ${RISE}
  void main() { gl_Position = projectionMatrix * viewMatrix * vec4(raised(position, meta.y, riseOf(meta.x)), 1.0); }
`;
export const depthFrag = 'precision highp float; out vec4 outColour; void main() { outColour = vec4(0.0); }';

export const buildingFrag = /* glsl */ `
  precision highp float;
  precision highp sampler2DShadow;
  in vec3 vPos, vWorld, vN; in vec2 vUv; in float vRise, vPhase; flat in int vMat; flat in float vLayer;
  flat in vec3 vAlbedo;
  uniform sampler2D uDay, uNightMap, uSunMap, uInk, uRefl;
  uniform sampler2DShadow uShadow;
  uniform mat4 uShadowMatrix;
  uniform vec2 uScale, uRes, uCircle;
  uniform vec4 uInkRect;      // x0, z0, width, depth of the drawn sheet
  uniform vec4 uAxis;         // direction, origin
  uniform vec3 uToSun, uGlowColour, uEye, uWalker;
  uniform float uT, uBaked, uGlow, uWord, uDraw, uInkShow, uMirror, uWet, uDetail, uPulse;
  out vec4 outColour;
  ${NOISE}
  ${SKY}

  float line(float x, float period, float width) {
    float d = abs(fract(x / period + 0.5) - 0.5) * period, w = max(fwidth(x), 1e-4);
    return (1.0 - smoothstep(width - w * 0.5, width + w, d)) * min(1.0, width * 2.0 / w);
  }
  // Which moment of the drafting puts this point on paper.
  float drawnAt(vec2 p, vec2 ab) {
    if ((vMat == 3 && vLayer > 6.5 && vPhase > 0.6) || (vLayer > 4.5 && vLayer < 5.5)) return 0.68 + 0.32 * clamp((vPhase - 0.62) / 0.38, 0.0, 1.0);
    vec2 c = p - uCircle;
    if (length(c) < 7.7 && vMat != 3) return 0.14 + 0.18 * (atan(c.y, c.x) / 6.2832 + 0.5);
    if (vLayer == 3.0) return 0.12 * hash(floor((p + vec2(22.95, 12.65)) / 1.7) + 3.0);
    if (abs(ab.x) < 5.2 && vMat != 3) return 0.34 + 0.14 * (ab.y + 5.0) / 10.0;
    return 0.16 + 0.50 * (ab.x + 15.0) / 37.0;
  }
  float shadow() {
    vec4 s = uShadowMatrix * vec4(vWorld + normalize(vN) * 0.05, 1.0);
    float sum = 0.0, a = hash(gl_FragCoord.xy) * 6.2832;
    for (int i = 0; i < 12; i++) {
      float r = 0.0011 * sqrt((float(i) + 0.5) / 12.0), t = a + 2.39996 * float(i);
      sum += texture(uShadow, vec3(s.xy + r * vec2(cos(t), sin(t)), s.z - 0.0009));
    }
    return max(sum / 12.0, step(0.497, max(abs(s.x - 0.5), abs(s.y - 0.5))));
  }
  void main() {
    if (uMirror < 0.0 && vWorld.y < 0.03 && vN.y > 0.5) discard; // floors do not reflect themselves
    vec2 rel = vPos.xz - uAxis.zw;
    vec2 ab = vec2(dot(rel, uAxis.xy), dot(rel, vec2(-uAxis.y, uAxis.x)));
    bool ground = vLayer < 0.5 && vMat == 0;
    if (!ground && uDraw < 1.0 && drawnAt(vPos.xz, ab) > uDraw) discard;

    vec3 N = normalize(vN), V = normalize(uEye - vWorld);
    vec3 albedo = vAlbedo;
    float word = 0.0;            // "holds", written outside its door, lights up when she gets there
    float far = smoothstep(26.0, 33.0, max(abs(vPos.x), abs(vPos.z) * 1.45));

    if (ground) {
      vec4 ink = texture(uInk, (vPos.xz - uInkRect.xy) / uInkRect.zw);
      if (vPos.x < uInkRect.x || vPos.z < uInkRect.y || vPos.x > uInkRect.x + uInkRect.z || vPos.z > uInkRect.y + uInkRect.w) ink = vec4(0.0);
      vec3 c = ink.a > 0.001 ? pow(max(ink.rgb / max(ink.a, 1e-4), vec3(0.0)), vec3(2.2)) : vec3(0.0);
      albedo = mix(albedo, c, ink.a * uInkShow);
      if (vPos.x > 16.6 && vPos.x < 20.2 && vPos.z > -12.2 && vPos.z < -10.9) word = ink.a * uWord;
      albedo *= 1.0 + 0.030 * (noise(vPos.xz * 9.0) + noise(vPos.xz * 37.0) - 1.0) * (1.0 - far);
    } else if (vMat != 3) {
      // Fair-faced concrete: panels, shadow joints, tie holes, a little cloudiness. Only once it stands.
      float k = uDetail * vRise;
      if (abs(N.y) < 0.5) {
        vec2 t = normalize(vec2(-N.z, N.x) + 1e-5);
        vec2 c = vPos.xz - uCircle;
        float u = length(c) < 7.7 ? atan(c.y, c.x) * 4.95 : dot(rel, t);
        float dark = vMat == 2 || vMat == 5 ? 0.35 : 0.20;
        float joints = vLayer == 5.0 ? line(vPos.y, 0.6, 0.006) : max(line(u, 1.6, 0.007), line(vPos.y, 0.9, 0.007));
        vec2 cell = vec2(u / 1.6, vPos.y / 0.9);
        vec2 hole = (abs(fract(cell) - 0.5) - vec2(0.27, 0.24)) * vec2(1.6, 0.9);
        float px = fwidth(vPos.y) + fwidth(u);
        float holes = (vLayer == 8.0 || vLayer == 2.0) && vMat != 2 ? 1.0 - smoothstep(0.018, 0.026 + px, length(hole)) : 0.0;
        albedo *= 1.0 - k * (dark * joints + 0.32 * holes * smoothstep(0.12, 0.03, px));
        albedo *= 1.0 + k * (0.07 * (hash(floor(cell) + 7.0) - 0.5) + 0.09 * (noise(vec2(u * 1.3, vPos.y * 0.7)) - 0.5) + 0.05 * (noise(vec2(u, vPos.y) * 34.0) - 0.5));
      } else if (N.y > 0.9 && vPos.y < 0.03) {
        float joints = max(line(ab.x, 1.2, 0.005), line(ab.y, 1.2, 0.005));
        albedo *= 1.0 - k * 0.16 * joints;
        albedo *= 1.0 + k * (0.05 * (hash(floor(ab / 1.2) + 3.0) - 0.5) + 0.07 * (noise(ab * 60.0) - 0.5));
      }
    }

    vec3 baked = texture(uDay, vUv).rgb; baked = baked * baked * uScale.x;
    vec3 night = texture(uNightMap, vUv).rgb; night = night * night * uScale.y;
    float vis = texture(uSunMap, vUv).r;
    float stand = ground ? smoothstep(0.1, 0.9, uT) : smoothstep(0.15, 1.0, vRise);
    if (uBaked < 1.0) vis = mix(shadow(), vis, uBaked);
    vec3 openSky = vec3(0.20, 0.265, 0.38);
    vec3 sky = mix(openSky, baked, stand * (1.0 - far)) / openSky * uSkyLight;
    night = mix(uNightSky, night, stand * (1.0 - far));
    vis = mix(vis, 1.0, far);
    vec3 colour = albedo * (sky + uSunLight * vis * max(dot(N, uToSun), 0.0) / uToSun.y + night * uNight);

    colour += uGlowColour * word * 0.55;
    if (vMat == 3) colour += uGlowColour * uGlow * (0.75 + uPulse * 1.6 * exp(-0.18 * distance(vWorld, uWalker)));
    // Polished floors, and at night the whole sheet turns to still water.
    if (uMirror > 0.0 && N.y > 0.9 && vWorld.y < 0.06 && vMat != 3) {
      float wet = ground ? uWet * 0.9 : 1.0;
      float fres = 0.035 + 0.75 * pow(clamp(1.0 - max(V.y, 0.0), 0.0, 1.0), 4.0);
      float room = max(abs(ab.x), abs(ab.y));
      if (room < 5.0) fres *= smoothstep(4.0, 3.75, room); // the dark room must not mirror the sunlit yard along its skirting
      vec2 uv = gl_FragCoord.xy / uRes + vec2(noise(vPos.xz * 5.0) - 0.5, -noise(vPos.xz * 5.0 + 9.0) - 0.8) * 0.005; // only ever away from the wall it touches
      vec3 refl = textureLod(uRefl, uv, ground ? 2.2 : 1.6).rgb;
      colour = mix(colour, refl, fres * wet * stand * (1.0 - far));
    }
    outColour = vec4(mix(colour, horizon(), smoothstep(32.0, 95.0, length(vWorld.xz))), 1.0);
  }
`;

export const skyVert = /* glsl */ `
  uniform float uMirror; out vec3 vDir;
  void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position.x, position.y * uMirror, position.z, 1.0); gl_Position = p.xyww; }
`;
export const skyFrag = /* glsl */ `
  precision highp float;
  in vec3 vDir; out vec4 outColour;
  ${NOISE}
  ${SKY}
  void main() {
    vec3 d = normalize(vDir), c = skyColour(d);
    if (uStars > 0.0 && d.y > 0.0) {
      vec2 g = vec2(atan(d.z, d.x) * 46.0, asin(d.y) * 60.0), id = floor(g);
      vec2 o = fract(g) - 0.5 - 0.6 * (vec2(hash(id + 4.0), hash(id + 8.0)) - 0.5);
      float size = smoothstep(0.075, 0.0, length(o * vec2(sqrt(1.0 - d.y * d.y), 1.0)));
      c += vec3(0.75, 0.85, 1.0) * uStars * step(0.90, hash(id)) * size * (0.4 + 7.0 * pow(max(hash(id + 2.0), 1e-5), 6.0)) * smoothstep(0.03, 0.3, d.y);
    }
    outColour = vec4(c, 1.0);
  }
`;

// The blade of light in the locked room. Seen along the sun a slit's beam is a box, so its depth along
// the view ray is exact and needs no marching.
const BEAM = /* glsl */ `
  uniform vec4 uAxis, uSlit;  // slit: centre and half size at the underside of the slab
  uniform vec2 uDrift;        // sideways travel per metre of fall
  uniform float uBeam, uTime;
`;
export const beamVert = /* glsl */ `
  out vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }
`;
export const beamFrag = /* glsl */ `
  precision highp float;
  in vec3 vW; out vec4 outColour;
  uniform vec3 uEye;
  ${NOISE}
  ${BEAM}
  vec3 toRoom(vec3 p) { vec2 r = p.xz - uAxis.zw; return vec3(dot(r, uAxis.xy), p.y, dot(r, vec2(-uAxis.y, uAxis.x))); }
  vec2 slab(float o, float d, float lo, float hi) {
    float i = 1.0 / (abs(d) > 1e-5 ? d : 1e-5), a = (lo - o) * i, b = (hi - o) * i; return vec2(min(a, b), max(a, b));
  }
  void main() {
    vec3 o = toRoom(uEye), e = toRoom(vW), d = normalize(e - o);
    vec2 so = o.xz - uDrift * (5.6 - o.y), sd = d.xz + uDrift * d.y;
    vec2 r = vec2(0.0, distance(e, o)), s[4];
    s[0] = slab(so.x, sd.x, uSlit.x - uSlit.z, uSlit.x + uSlit.z);
    s[1] = slab(so.y, sd.y, uSlit.y - uSlit.w, uSlit.y + uSlit.w);
    s[2] = slab(o.y, d.y, 0.0, 5.6);
    s[3] = slab(o.x, d.x, -4.0, 4.0);
    for (int i = 0; i < 4; i++) r = vec2(max(r.x, s[i].x), min(r.y, s[i].y));
    vec3 m = o + d * (r.x + r.y) * 0.5;
    float haze = 0.72 + 0.56 * noise(m.xy * vec2(0.8, 0.5) + uTime * vec2(0.07, 0.05)) * (0.6 + 0.8 * noise(m.zy * 1.9 - uTime * 0.06));
    outColour = vec4(vec3(1.0, 0.83, 0.58) * uBeam * haze * (1.0 - exp(-0.85 * max(r.y - r.x, 0.0))), 1.0);
  }
`;
export const dustVert = /* glsl */ `
  uniform float uPx; out float vA;
  ${BEAM}
  void main() {
    vec3 p = position + 0.25 * vec3(sin(uTime * 0.13 + position.y * 7.0), sin(uTime * 0.11 + position.x * 5.0), cos(uTime * 0.09 + position.z * 6.0));
    vec2 q = p.xz - uDrift * (5.6 - p.y) - uSlit.xy;
    vA = smoothstep(0.0, 0.08, uSlit.z - abs(q.x)) * smoothstep(0.0, 0.1, uSlit.w - abs(q.y)) * step(abs(p.x), 3.95) * (0.5 + 0.5 * sin(uTime * 0.7 + position.x * 90.0));
    vec3 w = vec3(uAxis.z + p.x * uAxis.x - p.z * uAxis.y, p.y, uAxis.w + p.x * uAxis.y + p.z * uAxis.x);
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
    gl_PointSize = clamp(uPx * 0.012 / gl_Position.w, 1.0, 7.0);
  }
`;
export const dustFrag = /* glsl */ `
  precision highp float; in float vA; out vec4 outColour; uniform float uBeam;
  void main() { outColour = vec4(vec3(1.0, 0.92, 0.76) * uBeam * 5.0 * vA * smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)), 1.0); }
`;

export const spriteVert = /* glsl */ `
  uniform vec4 uCell; uniform float uFlip; out vec2 vUv;
  void main() { vUv = uCell.xy + uv * uCell.zw; vec3 p = position; p.x *= uFlip; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }
`;
export const spriteFrag = /* glsl */ `
  precision highp float; in vec2 vUv; out vec4 outColour;
  uniform sampler2D uAtlas; uniform vec3 uLight; uniform float uShow, uShade;
  void main() {
    vec4 t = texture(uAtlas, vUv);
    if (t.a < 0.5) discard;
    outColour = uShade > 0.0 ? vec4(0.03, 0.05, 0.11, uShade * uShow) : vec4(pow(max(t.rgb, vec3(0.0)), vec3(2.2)) * uLight, uShow);
  }
`;

export const gateVert = /* glsl */ `
  out vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
export const gateFrag = /* glsl */ `
  precision highp float; in vec3 vP; out vec4 outColour; uniform vec3 uColour;
  void main() { outColour = vec4(uColour * (0.45 + 0.75 * smoothstep(0.42, 0.40, abs(fract(vP.y / 0.45) - 0.5))), 1.0); }
`;

export const quadVert = 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
export const downFrag = /* glsl */ `
  precision highp float; in vec2 vUv; out vec4 outColour; uniform sampler2D uTex; uniform vec2 uTexel; uniform float uFirst;
  vec3 s(float x, float y) { return min(texture(uTex, vUv + vec2(x, y) * uTexel).rgb, vec3(24.0)); }
  void main() {
    vec3 c = s(0., 0.) * 0.25 + (s(-1., -1.) + s(1., -1.) + s(-1., 1.) + s(1., 1.)) * 0.125 + (s(-2., 0.) + s(2., 0.) + s(0., -2.) + s(0., 2.)) * 0.0625;
    if (uFirst > 0.0) c *= smoothstep(uFirst, uFirst * 2.2, max(c.r, max(c.g, c.b)));
    outColour = vec4(c, 1.0);
  }
`;
export const upFrag = /* glsl */ `
  precision highp float; in vec2 vUv; out vec4 outColour; uniform sampler2D uTex; uniform vec2 uTexel;
  void main() {
    vec3 c = texture(uTex, vUv).rgb * 0.25;
    for (int i = 0; i < 4; i++) {
      float a = float(i) * 1.5708; vec2 d = vec2(cos(a), sin(a));
      c += texture(uTex, vUv + d * uTexel).rgb * 0.125 + texture(uTex, vUv + (d + vec2(-d.y, d.x)) * uTexel).rgb * 0.0625;
    }
    outColour = vec4(c, 1.0);
  }
`;
export const finalFrag = /* glsl */ `
  precision highp float; in vec2 vUv; out vec4 outColour;
  uniform sampler2D uTex, uBloomTex; uniform float uExposure, uBloom, uVignette, uGrain, uTime;
  ${NOISE}
  vec3 shoulder(vec3 c) { return min(c, 0.72) + 0.28 * (1.0 - exp(-max(c - 0.72, 0.0) / 0.28)); }
  void main() {
    vec3 c = (texture(uTex, vUv).rgb + texture(uBloomTex, vUv).rgb * uBloom) * uExposure;
    c *= 1.0 - uVignette * smoothstep(0.25, 0.95, length((vUv - 0.5) * vec2(1.25, 1.1)));
    c = shoulder(c);
    c = mix(12.92 * c, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    outColour = vec4(c + (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * uGrain, 1.0);
  }
`;
