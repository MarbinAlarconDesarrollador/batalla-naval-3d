/* =====================================================================
   BATALLA NAVAL P2P — MOTOR 3D (Three.js por CDN, sin bundlers)
   ---------------------------------------------------------------------
   Este archivo SOLO dibuja. No conoce turnos, reglas ni red.
   Recibe una "vista" del juego (ver Scene3D.update) y devuelve eventos
   de puntero (hover / click) mediante Scene3D.setHandlers.
   ===================================================================== */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/* =====================================================================
   CONSTANTES Y UTILIDADES
   ===================================================================== */

const N = 10;
const CELL = 2;
const HALF = (N * CELL) / 2;
const MARGIN = 2.4;
const FLIGHT = 1.0;

const BOARD_DEF = {
  own: { x: -16, z: 0, accent: "#62d6ff", title: "TU FLOTA" },
  enemy: { x: 16, z: 0, accent: "#ffc94d", title: "AGUAS ENEMIGAS" },
};

const SHIP_SIZES = {
  Portaviones: 5,
  Buque: 4,
  Crucero: 3,
  Submarino: 3,
  Destructor: 2,
};

const COLS = "ABCDEFGHIJ";
const WIND = { x: 0.9, z: 0.25 };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const rr = (a) => (Math.random() - 0.5) * 2 * a;
const smooth = (t) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const col = (hex, a = 1) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b, a];
};

const cellWorld = (B, x, y) => ({
  x: B.ox + (x - (N - 1) / 2) * CELL,
  z: B.oz + (y - (N - 1) / 2) * CELL,
});

/* =====================================================================
   OLAS (misma fórmula en JS y en GLSL)
   ===================================================================== */

const WAVES = [
  { dx: 1.0, dz: 0.3, len: 26, amp: 0.17 },
  { dx: 0.8, dz: -0.55, len: 40, amp: 0.13 },
  { dx: -0.5, dz: 1.0, len: 13, amp: 0.08 },
  { dx: 0.7, dz: -0.7, len: 7.5, amp: 0.045 },
  { dx: 0.2, dz: 1.0, len: 4.6, amp: 0.022 },
].map((w) => {
  const l = Math.hypot(w.dx, w.dz);
  const k = (2 * Math.PI) / w.len;
  return {
    dx: w.dx / l,
    dz: w.dz / l,
    a: w.amp,
    k,
    w: Math.sqrt(9.8 * k) * 0.55,
  };
});

function waveH(x, z, t) {
  let h = 0;
  for (const w of WAVES) h += w.a * Math.sin(w.k * (w.dx * x + w.dz * z) - w.w * t);
  return h / (1 + (x * x + z * z) / 14400);
}

const f5 = (n) => Number(n).toFixed(5);

const GLSL_WAVES = `
float waveH(vec2 p, float t){
  float h = 0.0;
  ${WAVES.map(
    (w) =>
      `h += ${f5(w.a)} * sin(${f5(w.k)} * (${f5(w.dx)} * p.x + ${f5(w.dz)} * p.y) - ${f5(w.w)} * t);`
  ).join("\n  ")}
  return h / (1.0 + dot(p, p) / 14400.0);
}
vec2 waveG(vec2 p, float t){
  vec2 g = vec2(0.0);
  ${WAVES.map(
    (w) =>
      `g += ${f5(w.a * w.k)} * cos(${f5(w.k)} * (${f5(w.dx)} * p.x + ${f5(w.dz)} * p.y) - ${f5(w.w)} * t) * vec2(${f5(w.dx)}, ${f5(w.dz)});`
  ).join("\n  ")}
  return g / (1.0 + dot(p, p) / 14400.0);
}`;

const GLSL_SKY = `
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
uniform float uCover;
uniform vec2 uWind;
uniform float uLow;

float h21(vec2 p){
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float vn(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
             mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbmN(vec2 p, int n){
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++){
    if (i >= n) break;
    s += a * vn(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

vec3 skyBase(vec3 d){
  float e = clamp(d.y, -0.3, 1.0);
  float h = pow(max(e, 0.0), 0.5);
  vec3 c = mix(uSkyHorizon, uSkyTop, h);
  float sd = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(sd, 1200.0) * 8.0 + pow(sd, 60.0) * 0.35 + pow(sd, 6.0) * 0.10);
  c = mix(c, uSkyHorizon, smoothstep(0.02, -0.12, d.y));
  return c;
}

vec3 addClouds(vec3 c, vec3 d, float t, int oct, float k){
  if (d.y < 0.012) return c;
  vec2 p = d.xz / (d.y + 0.16) * 1.15 + uWind * t * 0.014;
  float dens = fbmN(p, oct);
  float lo = 1.0 - uCover;
  float cov = smoothstep(lo, lo + 0.17, dens);
  if (cov < 0.004) return c;
  vec2 sp = normalize(uSunDir.xz + vec2(1e-4)) * 0.11;
  float d2 = fbmN(p + sp, oct);
  float lit = clamp(0.58 + (dens - d2) * 6.0, 0.0, 1.0);
  float thick = clamp((dens - lo) * 2.6, 0.0, 1.0);
  vec3 col = mix(uCloudShade, uCloudLit, lit);
  col = mix(col, uCloudShade * 0.78, thick * thick * 0.55 * (1.0 - lit));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * pow(sd, 7.0) * (1.0 - thick) * 0.55;
  float fade = smoothstep(0.012, 0.20, d.y);
  col = mix(uSkyHorizon, col, 0.35 + 0.65 * fade);
  return mix(c, col, cov * fade * k);
}

vec3 skyColor(vec3 d, float t){
  return addClouds(skyBase(d), d, t, uLow > 0.5 ? 3 : 5, 1.0);
}
vec3 skyReflect(vec3 d, float t){
  return addClouds(skyBase(d), d, t, uLow > 0.5 ? 2 : 3, 0.42);
}`;

const U = {
  uTime: { value: 0 },
  uSkyTop: { value: new THREE.Color() },
  uSkyHorizon: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color() },
  uFogColor: { value: new THREE.Color() },
  uFogDensity: { value: 0.0011 },
  uCloudLit: { value: new THREE.Color() },
  uCloudShade: { value: new THREE.Color() },
  uCover: { value: 0.45 },
  uWind: { value: new THREE.Vector2(0.964, 0.267) },
  uLow: { value: 0 },
};

/* =====================================================================
   ATMÓSFERA
   ===================================================================== */

const ATMO = {
  day: {
    skyTop: "#2f7fd6",
    horizon: "#c4e1f1",
    sun: "#fff2d8",
    sunI: 2.6,
    elev: 48,
    hemiSky: "#bcd9ff",
    hemiGround: "#3a5a6e",
    hemiI: 0.75,
    fog: 0.00105,
    deep: "#0a4a66",
    shallow: "#2092a8",
    cloud: "#ffffff",
    cloudLit: "#ffffff",
    cloudShade: "#a9b9cf",
    cover: 0.47,
    exposure: 1.0,
  },
  dusk: {
    skyTop: "#18264d",
    horizon: "#e29a72",
    sun: "#ffb067",
    sunI: 2.0,
    elev: 10,
    hemiSky: "#7585b8",
    hemiGround: "#2b2a3c",
    hemiI: 0.55,
    fog: 0.00135,
    deep: "#06283b",
    shallow: "#1b5c72",
    cloud: "#ffcfae",
    cloudLit: "#ffc7a0",
    cloudShade: "#6d5f7d",
    cover: 0.52,
    exposure: 1.0,
  },
};
const SUN_AZIMUTH = (-52 * Math.PI) / 180;

/* =====================================================================
   PARTÍCULAS
   ===================================================================== */

class Particles {
  constructor(max, additive, tex, uScale) {
    this.max = max;
    this.i = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.age = new Float32Array(max).fill(1);
    this.life = new Float32Array(max).fill(0.0001);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.c0 = new Float32Array(max * 4);
    this.c1 = new Float32Array(max * 4);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);

    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", this.aPos);
    g.setAttribute("aColor", this.aCol);
    g.setAttribute("aSize", this.aSize);

    this.material = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, uScale: uScale },
      vertexShader: `
        attribute float aSize;
        attribute vec4 aColor;
        uniform float uScale;
        varying vec4 vColor;
        void main(){
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        varying vec4 vColor;
        void main(){
          vec4 t = texture2D(map, gl_PointCoord);
          float a = vColor.a * t.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vColor.rgb, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.mesh = new THREE.Points(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 12 : 11;
  }

  emit(x, y, z, vx, vy, vz, life, s0, s1, c0, c1, grav = 0, drag = 0) {
    const k = this.i;
    this.i = (this.i + 1) % this.max;
    this.pos[k * 3] = x;
    this.pos[k * 3 + 1] = y;
    this.pos[k * 3 + 2] = z;
    this.vel[k * 3] = vx;
    this.vel[k * 3 + 1] = vy;
    this.vel[k * 3 + 2] = vz;
    this.age[k] = 0;
    this.life[k] = life;
    this.s0[k] = s0;
    this.s1[k] = s1;
    this.size[k] = s0;
    for (let j = 0; j < 4; j++) {
      this.c0[k * 4 + j] = c0[j];
      this.c1[k * 4 + j] = c1[j];
      this.col[k * 4 + j] = c0[j];
    }
    this.grav[k] = grav;
    this.drag[k] = drag;
  }

  update(dt) {
    const { pos, vel, col, size, age, life, s0, s1, c0, c1, grav, drag } = this;
    for (let k = 0; k < this.max; k++) {
      if (age[k] >= life[k]) {
        if (size[k] !== 0) size[k] = 0;
        continue;
      }
      age[k] += dt;
      const t = Math.min(1, age[k] / life[k]);
      const k3 = k * 3;
      const k4 = k * 4;
      vel[k3 + 1] += grav[k] * dt;
      const dm = Math.max(0, 1 - drag[k] * dt);
      vel[k3] *= dm;
      vel[k3 + 1] *= dm;
      vel[k3 + 2] *= dm;
      pos[k3] += vel[k3] * dt;
      pos[k3 + 1] += vel[k3 + 1] * dt;
      pos[k3 + 2] += vel[k3 + 2] * dt;
      size[k] = s0[k] + (s1[k] - s0[k]) * t;
      for (let j = 0; j < 4; j++) col[k4 + j] = c0[k4 + j] + (c1[k4 + j] - c0[k4 + j]) * t;
      if (t < 0.06) col[k4 + 3] *= t / 0.06;
    }
    this.aPos.needsUpdate = true;
    this.aCol.needsUpdate = true;
    this.aSize.needsUpdate = true;
  }
}

/* =====================================================================
   ESTADO GLOBAL DEL MOTOR
   ===================================================================== */

let renderer, scene, camera, controls, raycaster, canvas;
let sunLight, hemi, sunTarget;
let oceanMesh, skyMesh;
let P = { add: null, norm: null };
const uScale = { value: 800 };
const flashLights = [];
const ripples = [];
const timers = [];
const projectiles = [];
const emitters = [];
const floaters = [];
const ambientVessels = [];
const islandObstacles = [];
const clouds = [];
const boardsState = {};
const S = {
  time: 0,
  ships: new Map(),
  gameId: -1,
  view: null,
  firstSync: true,
  atmoM: 1,
  atmoTarget: 1,
  autoCam: true,
  autoKey: "",
  insets: { top: 0, bottom: 0, left: 0, right: 0 },
  visAspect: 0,
  lastWhich: "",
  shake: 0,
  lowPower: false,
};
let handlers = { hover() {}, click() {} };
let camTween = null;
let hoverCell = null;
const ptr = { x: 0, y: 0, has: false, dirty: false };
let pointerDown = null;
let lastNow = 0;
let slowFrames = 0;
let pixelRatio = 1;
let started = false;

const T = {};
const GEO = {};
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const PLANE_Y = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.3);

/* =====================================================================
   TEXTURAS PROCEDURALES
   ===================================================================== */

function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function makeTextures() {
  T.soft = canvasTex(64, 64, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, "rgba(255,255,255,1)");
    r.addColorStop(0.35, "rgba(255,255,255,0.65)");
    r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, w, h);
  }, false);

  T.cloud = canvasTex(512, 256, (g, w, h) => {
    const rng = mulberry32(7);
    const puffs = [];
    for (let i = 0; i < 30; i++) {
      const u = 0.12 + rng() * 0.76;
      const arch = 1 - Math.pow((u - 0.5) * 2, 2);
      const r = h * (0.09 + 0.17 * (0.25 + 0.75 * arch) * (0.55 + rng() * 0.6));
      puffs.push({ x: u * w, y: h * 0.7 - arch * h * 0.3 * rng(), r });
    }
    puffs.sort((a, b) => b.y - a.y);
    for (const p of puffs) {
      const gr = g.createRadialGradient(p.x, p.y + p.r * 0.25, 0, p.x, p.y + p.r * 0.25, p.r * 1.2);
      gr.addColorStop(0, "rgba(168,182,206,0.9)");
      gr.addColorStop(0.6, "rgba(168,182,206,0.55)");
      gr.addColorStop(1, "rgba(168,182,206,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    }
    for (const p of puffs) {
      const cx = p.x - p.r * 0.1;
      const cy = p.y - p.r * 0.32;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, p.r * 0.95);
      gr.addColorStop(0, "rgba(255,255,255,0.95)");
      gr.addColorStop(0.55, "rgba(255,255,255,0.6)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    }
    g.globalCompositeOperation = "destination-in";
    const fade = g.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, "rgba(0,0,0,1)");
    fade.addColorStop(0.66, "rgba(0,0,0,1)");
    fade.addColorStop(0.86, "rgba(0,0,0,0)");
    g.fillStyle = fade;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = "source-over";
  });

  T.grain = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "#d9d9d9";
    g.fillRect(0, 0, w, h);
    const rng = mulberry32(5);
    for (let i = 0; i < 160; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const r = 6 + rng() * 26;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = rng() < 0.5;
      gr.addColorStop(0, dark ? "rgba(70,70,70,0.20)" : "rgba(255,255,255,0.22)");
      gr.addColorStop(1, "rgba(128,128,128,0)");
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 5200; i++) {
      const v = 120 + Math.floor(rng() * 135);
      g.fillStyle = `rgba(${v},${v},${v},0.32)`;
      g.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 2);
    }
  });
  T.grain.wrapS = T.grain.wrapT = THREE.RepeatWrapping;

  T.foam = canvasTex(128, 128, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, "rgba(255,255,255,0)");
    r.addColorStop(0.55, "rgba(255,255,255,0)");
    r.addColorStop(0.78, "rgba(255,255,255,0.6)");
    r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, w, h);
  });

  T.oil = canvasTex(128, 128, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, "rgba(5,5,6,0.75)");
    r.addColorStop(0.6, "rgba(5,5,6,0.5)");
    r.addColorStop(1, "rgba(5,5,6,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, w, h);
  });

  T.marker = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "rgba(255,255,255,0.16)";
    g.fillRect(14, 14, w - 28, h - 28);
    g.strokeStyle = "#fff";
    g.lineWidth = 12;
    g.lineCap = "square";
    const a = 18;
    const b = 82;
    const e = w - a;
    const f = w - b;
    g.beginPath();
    g.moveTo(a, b); g.lineTo(a, a); g.lineTo(b, a);
    g.moveTo(f, a); g.lineTo(e, a); g.lineTo(e, b);
    g.moveTo(e, f); g.lineTo(e, e); g.lineTo(f, e);
    g.moveTo(b, e); g.lineTo(a, e); g.lineTo(a, f);
    g.stroke();
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(w / 2 - 26, h / 2); g.lineTo(w / 2 + 26, h / 2);
    g.moveTo(w / 2, h / 2 - 26); g.lineTo(w / 2, h / 2 + 26);
    g.stroke();
  }, false);

  T.deck = canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = "#3a4047";
    g.fillRect(0, 0, w, h);
    const rng = mulberry32(3);
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = `rgba(${rng() < 0.5 ? 255 : 0},${rng() < 0.5 ? 255 : 0},${rng() < 0.5 ? 255 : 0},0.035)`;
      g.fillRect(rng() * w, rng() * h, 3 + rng() * 14, 2);
    }
    g.fillStyle = "#e8e8e0";
    for (let x = 40; x < w - 80; x += 90) g.fillRect(x, h / 2 - 4, 52, 8);
    g.fillStyle = "#e6c34a";
    g.fillRect(20, 14, w - 40, 5);
    g.fillRect(20, h - 19, w - 40, 5);
    g.strokeStyle = "rgba(230,230,224,0.8)";
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(180, h - 20);
    g.lineTo(w - 120, 60);
    g.stroke();
    g.fillStyle = "#e8e8e0";
    g.font = "bold 70px sans-serif";
    g.textAlign = "center";
    g.fillText("07", w * 0.82, h * 0.78);
  });
}

/* =====================================================================
   OCÉANO
   ===================================================================== */

function makeOceanGeometry() {
  const radii = [0];
  for (let i = 1; i <= 90; i++) radii.push(i * 0.65);
  const r0 = radii[radii.length - 1];
  const steps = 60;
  const ratio = Math.pow(2600 / r0, 1 / steps);
  for (let j = 1; j <= steps; j++) radii.push(r0 * Math.pow(ratio, j));
  const A = 256;
  const pos = [];
  const idx = [];
  for (let i = 0; i < radii.length; i++) {
    for (let a = 0; a <= A; a++) {
      const th = (a / A) * Math.PI * 2;
      pos.push(Math.cos(th) * radii[i], 0, Math.sin(th) * radii[i]);
    }
  }
  const row = A + 1;
  for (let i = 0; i < radii.length - 1; i++) {
    for (let a = 0; a < A; a++) {
      const p = i * row + a;
      idx.push(p, p + row, p + 1, p + 1, p + row, p + row + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function makeOcean() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...U,
      uDeep: { value: new THREE.Color("#0a4a66") },
      uShallow: { value: new THREE.Color("#2092a8") },
    },
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld;
      varying float vH;
      ${GLSL_WAVES}
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float h = waveH(wp.xz, uTime);
        wp.y += h;
        vWorld = wp.xyz;
        vH = h;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorld;
      varying float vH;
      ${GLSL_SKY}
      ${GLSL_WAVES}

      float ripple(vec2 p){
        return fbmN(p, 3);
      }

      void main(){
        vec2 q = vWorld.xz;
        float dist = length(cameraPosition - vWorld);
        vec2 g = waveG(q, uTime);

        vec2 wA = uWind;
        vec2 wB = vec2(-uWind.y, uWind.x);
        vec2 wq = vec2(dot(q, wA), dot(q, wB));

        float gust = fbmN(q * 0.016 - uWind * uTime * 1.7, 3);
        gust = smoothstep(0.30, 0.66, gust);

        vec2 rp = vec2(wq.x * 0.9 - uTime * 1.9, wq.y * 2.3);
        float e = 0.045;
        float rA = ripple(rp + vec2(e, 0.0)) - ripple(rp - vec2(e, 0.0));
        float rB = ripple(rp + vec2(0.0, e)) - ripple(rp - vec2(0.0, e));
        vec2 rg = (wA * rA * 0.9 + wB * rB * 2.3) / (2.0 * e);
        vec2 rg2 = vec2(0.0);
        if (uLow < 0.5) {
          vec2 rp2 = vec2(wq.x * 2.7 + uTime * 1.1, wq.y * 5.1 - uTime * 0.7);
          float a2 = vn(rp2 + vec2(e, 0.0)) - vn(rp2 - vec2(e, 0.0));
          float b2 = vn(rp2 + vec2(0.0, e)) - vn(rp2 - vec2(0.0, e));
          rg2 = (wA * a2 * 2.7 + wB * b2 * 5.1) / (2.0 * e);
        }
        float detailFade = 1.0 / (1.0 + dist * 0.014);
        vec2 d = (rg * (0.035 + 0.075 * gust) + rg2 * (0.006 + 0.016 * gust)) * detailFade;

        vec3 N = normalize(vec3(-(g.x * 1.7 + d.x), 1.0, -(g.y * 1.7 + d.y)));
        vec3 V = normalize(cameraPosition - vWorld);
        float cosT = max(dot(N, V), 0.0);
        float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 refl = skyReflect(R, uTime);

        float crestK = clamp(0.35 + vH * 1.8, 0.0, 1.0);
        vec3 body = mix(uDeep, uShallow, crestK);
        body *= 1.0 - 0.18 * gust;
        float sss = pow(max(dot(V, -uSunDir), 0.0), 3.0) * max(vH + 0.05, 0.0) * 2.4;
        body += uShallow * sss * 0.7;

        vec3 c = mix(body, refl, clamp(fres * 1.1, 0.0, 1.0));

        vec3 H = normalize(uSunDir + V);
        float nh = max(dot(N, H), 0.0);
        float glint = pow(nh, 700.0) * 5.0 + pow(nh, 90.0) * 0.22;
        c += uSunColor * glint * (0.6 + 0.4 * gust);

        vec2 fp = vec2(wq.x * 0.30 - uTime * 0.55, wq.y * 0.85);
        float fn = fbmN(fp * 3.2, 3);
        float foam = smoothstep(0.80, 1.02, fn + vH * 1.9 + gust * 0.18 + (rA + rB) * 0.12);
        foam *= 0.15 + 0.85 * gust;
        foam *= smoothstep(0.32, 0.72, vn(vec2(wq.x * 1.7 - uTime * 0.8, wq.y * 4.6)) * 0.6 + vn(q * 3.1 + uTime * 0.3) * 0.4);
        foam *= 1.0 - smoothstep(70.0, 420.0, dist) * 0.75;
        vec3 foamCol = vec3(0.93, 0.97, 1.0) * (0.45 + 0.55 * clamp(dot(N, uSunDir) * 0.5 + 0.5, 0.0, 1.0));
        foamCol = mix(foamCol, uSunColor, 0.18);
        c = mix(c, foamCol, foam * 0.7);

        {
          float sy = max(uSunDir.y, 0.28);
          vec2 cp = (q + uSunDir.xz / sy * 300.0) / 300.0 * 1.15 + uWind * uTime * 0.014;
          float cd = fbmN(cp, 3);
          float lo = 1.0 - uCover;
          float sh = smoothstep(lo, lo + 0.25, cd);
          c *= 1.0 - 0.34 * sh * (1.0 - foam * 0.5);
        }

        float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        c = mix(c, uFogColor, clamp(fog, 0.0, 1.0));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  oceanMesh = new THREE.Mesh(makeOceanGeometry(), mat);
  oceanMesh.frustumCulled = false;
  oceanMesh.userData.mat = mat;
  scene.add(oceanMesh);
}

/* =====================================================================
   CIELO, LUCES Y NUBES
   ===================================================================== */

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexShader: `
      varying vec3 vDir;
      void main(){
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vDir;
      ${GLSL_SKY}
      void main(){
        gl_FragColor = vec4(skyColor(normalize(vDir), uTime), 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
  });
  skyMesh = new THREE.Mesh(new THREE.SphereGeometry(2800, 32, 16), mat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);
}

function makeLights() {
  hemi = new THREE.HemisphereLight(0xbcd9ff, 0x3a5a6e, 0.75);
  scene.add(hemi);

  sunLight = new THREE.DirectionalLight(0xfff2d8, 2.6);
  sunLight.castShadow = !S.lowPower;
  sunLight.shadow.mapSize.set(S.lowPower ? 1024 : 2048, S.lowPower ? 1024 : 2048);
  const sc = sunLight.shadow.camera;
  sc.left = -38; sc.right = 38; sc.top = 28; sc.bottom = -28;
  sc.near = 1; sc.far = 220;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.05;
  sunTarget = new THREE.Object3D();
  scene.add(sunTarget);
  sunLight.target = sunTarget;
  scene.add(sunLight);

  for (let i = 0; i < 2; i++) {
    const l = new THREE.PointLight(0xffa850, 0, 24, 2);
    scene.add(l);
    flashLights.push(l);
  }
}

function makeClouds() {
  const rng = mulberry32(21);
  const cluster = (cx, cy, cz, size, op, speed) => {
    const n = 3 + Math.floor(rng() * 3);
    for (let i = 0; i < n; i++) {
      const m = new THREE.SpriteMaterial({
        map: T.cloud,
        transparent: true,
        depthWrite: false,
        opacity: op * (0.75 + rng() * 0.25),
      });
      const s = new THREE.Sprite(m);
      const k = size * (0.55 + rng() * 0.6);
      s.position.set(
        cx + (rng() - 0.5) * size * 1.5,
        cy + (rng() - 0.3) * size * 0.16,
        cz + (rng() - 0.5) * size * 0.7
      );
      s.scale.set(k * 2, k, 1);
      s.renderOrder = -5;
      scene.add(s);
      clouds.push({ s, speed });
    }
  };
  const nHigh = S.lowPower ? 7 : 11;
  for (let i = 0; i < nHigh; i++) {
    const a = rng() * Math.PI * 2;
    const r = 260 + rng() * 800;
    cluster(Math.cos(a) * r, 70 + rng() * 70, Math.sin(a) * r, 150 + rng() * 120, 0.9, 1 + rng() * 1.2);
  }
  const nLow = S.lowPower ? 4 : 7;
  for (let i = 0; i < nLow; i++) {
    const a = rng() * Math.PI * 2;
    const r = 220 + rng() * 700;
    cluster(Math.cos(a) * r, 22 + rng() * 22, Math.sin(a) * r, 120 + rng() * 90, 0.55, 1.4 + rng());
  }
}

function makeSpray() {
  const n = S.lowPower ? 260 : 520;
  const pos = new Float32Array(n * 3);
  const data = [];
  const rng = mulberry32(55);
  for (let i = 0; i < n; i++) {
    data.push({ x: (rng() - 0.5) * 220, z: (rng() - 0.5) * 160, y: 0.15 + rng() * 0.8, v: 2.5 + rng() * 4.5, ph: rng() * 6.28 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    map: T.soft,
    size: 1.7,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    color: 0xffffff,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 3;
  scene.add(pts);
  S.spray = { pts, data, pos, geo };
}

function updateSpray(dt, t) {
  const sp = S.spray;
  if (!sp) return;
  const wx = U.uWind.value.x;
  const wz = U.uWind.value.y;
  for (let i = 0; i < sp.data.length; i++) {
    const d = sp.data[i];
    d.x += wx * d.v * dt;
    d.z += wz * d.v * dt;
    if (d.x > 110) d.x -= 220;
    if (d.z > 80) d.z -= 160;
    const h = waveH(d.x, d.z, t);
    sp.pos[i * 3] = d.x;
    sp.pos[i * 3 + 1] = h + d.y + Math.sin(t * 1.3 + d.ph) * 0.12;
    sp.pos[i * 3 + 2] = d.z;
  }
  sp.geo.attributes.position.needsUpdate = true;
}

function applyAtmosphere(m) {
  const d = ATMO.day;
  const k = ATMO.dusk;
  const L = (a, b) => new THREE.Color(a).lerp(new THREE.Color(b), m);
  U.uSkyTop.value.copy(L(d.skyTop, k.skyTop));
  U.uSkyHorizon.value.copy(L(d.horizon, k.horizon));
  U.uSunColor.value.copy(L(d.sun, k.sun));
  U.uFogColor.value.copy(U.uSkyHorizon.value);
  U.uFogDensity.value = lerp(d.fog, k.fog, m);

  const el = (lerp(d.elev, k.elev, m) * Math.PI) / 180;
  U.uSunDir.value.set(
    Math.cos(el) * Math.sin(SUN_AZIMUTH),
    Math.sin(el),
    Math.cos(el) * Math.cos(SUN_AZIMUTH) * -1
  ).normalize();

  scene.fog.color.copy(U.uFogColor.value);
  scene.fog.density = U.uFogDensity.value;

  sunLight.color.copy(U.uSunColor.value);
  sunLight.intensity = lerp(d.sunI, k.sunI, m);
  sunLight.position.copy(U.uSunDir.value).multiplyScalar(110);
  hemi.color.copy(L(d.hemiSky, k.hemiSky));
  hemi.groundColor.copy(L(d.hemiGround, k.hemiGround));
  hemi.intensity = lerp(d.hemiI, k.hemiI, m);

  U.uCloudLit.value.copy(L(d.cloudLit, k.cloudLit));
  U.uCloudShade.value.copy(L(d.cloudShade, k.cloudShade));
  U.uCover.value = lerp(d.cover, k.cover, m);

  const mat = oceanMesh.userData.mat;
  mat.uniforms.uDeep.value.copy(L(d.deep, k.deep));
  mat.uniforms.uShallow.value.copy(L(d.shallow, k.shallow));

  const cc = L(d.cloud, k.cloud);
  for (const c of clouds) c.s.material.color.copy(cc);
  if (S.spray) S.spray.pts.material.color.copy(L("#ffffff", "#ffd9bd"));
}

/* =====================================================================
   ISLAS, FARO, BOYAS DE NAUFRAGIO Y EMBARCACIONES DEL MAR
   ===================================================================== */

function hash1(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const h = (a, b, c) => hash1(xi + a + (yi + b) * 57 + (zi + c) * 113);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v),
    l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v),
    w
  );
}
const fbm = (x, y, z) =>
  vnoise(x, y, z) * 0.6 +
  vnoise(x * 2.1, y * 2.1, z * 2.1) * 0.28 +
  vnoise(x * 4.3, y * 4.3, z * 4.3) * 0.12;

function islandHeight(seed, R, H, x, z) {
  const r = Math.hypot(x, z) / R;
  const a = Math.atan2(z, x);
  const contour = 0.62 + 0.7 * fbm(Math.cos(a) * 1.4 + seed * 3.1, Math.sin(a) * 1.4, seed * 0.7);
  const base = 1 - r / contour;
  if (base <= 0) return Math.max(base * 9, -6);
  const n = fbm(x / R * 2.2 + seed, z / R * 2.2, seed * 1.3);
  const ridge = 1 - Math.abs(2 * fbm(x / R * 3.1 + 9, z / R * 3.1, seed) - 1);
  const ridge2 = 1 - Math.abs(2 * fbm(x / R * 7.3 + 3, z / R * 7.3 - 5, seed * 2.1) - 1);
  const small = fbm(x * 0.35, z * 0.35, seed) - 0.45;
  const hill = H * 0.95 * Math.pow(base, 1.3) * (0.45 + 0.95 * n) * (0.7 + 0.6 * ridge);
  return (
    base * 2.0 +
    hill * (0.82 + 0.3 * ridge2) +
    small * 0.9 * Math.min(1, base * 4) +
    H * 0.05 * ridge2 * Math.min(1, base * 3)
  );
}

const _mUp = new THREE.Vector3(0, 1, 0);

function mergeParts(parts) {
  const P = [];
  const Nn = [];
  const C = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    g.applyMatrix4(part.m);
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) {
      P.push(p[i], p[i + 1], p[i + 2]);
      Nn.push(n[i], n[i + 1], n[i + 2]);
      const k = 0.72 + 0.32 * n[i + 1];
      C.push(part.color.r * k, part.color.g * k, part.color.b * k);
    }
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(Nn, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  return geo;
}

function frondGeo(len, wid, segs) {
  const pos = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = t * len;
    const y = len * (0.42 * t - 0.85 * t * t);
    const w = wid * 0.5 * Math.sin(Math.PI * Math.pow(t, 0.6));
    pos.push(x, y - w * 0.35, -w, x, y - w * 0.35, w);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function treeGeos() {
  if (GEO.trees) return GEO.trees;
  const rng = mulberry32(404);
  const M = () => new THREE.Matrix4();
  const bark = new THREE.Color("#6f5237");

  let parts = [];
  const top = new THREE.Vector3();
  {
    const segs = 7;
    const h = 5.4;
    const lean = 1.0;
    let prev = new THREE.Vector3();
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const cur = new THREE.Vector3(lean * t * t, h * t, 0);
      const dir = cur.clone().sub(prev);
      const len = dir.length();
      dir.normalize();
      const r0 = 0.2 * (1 - ((i - 1) / segs) * 0.55);
      const r1 = 0.2 * (1 - (i / segs) * 0.55);
      const mid = prev.clone().add(cur).multiplyScalar(0.5);
      const m = M().compose(mid, new THREE.Quaternion().setFromUnitVectors(_mUp, dir), new THREE.Vector3(1, 1, 1));
      parts.push({ geo: new THREE.CylinderGeometry(r1, r0, len, 6, 1), color: bark, m });
      prev = cur;
    }
    top.copy(prev);
    const leafA = new THREE.Color("#3f8c3a");
    const leafB = new THREE.Color("#2e7430");
    const nF = 10;
    for (let i = 0; i < nF; i++) {
      const ang = (i / nF) * Math.PI * 2 + (i % 2) * 0.18;
      const len = 2.5 + (i % 3) * 0.35;
      const m = M()
        .makeTranslation(top.x, top.y, top.z)
        .multiply(M().makeRotationY(ang))
        .multiply(M().makeRotationZ(0.22 + (i % 2) * 0.16));
      parts.push({ geo: frondGeo(len, 0.95, 6), color: i % 2 ? leafA : leafB, m });
    }
    for (let i = 0; i < 3; i++) {
      const m = M().makeTranslation(top.x + Math.cos(i * 2.1) * 0.22, top.y - 0.25, Math.sin(i * 2.1) * 0.22);
      parts.push({ geo: new THREE.IcosahedronGeometry(0.2, 1), color: new THREE.Color("#4b3620"), m });
    }
  }
  const palm = mergeParts(parts);

  parts = [];
  {
    parts.push({
      geo: new THREE.CylinderGeometry(0.14, 0.22, 1.7, 6, 1),
      color: bark,
      m: M().makeTranslation(0, 0.85, 0),
    });
    const greens = ["#3f8a3b", "#4f9a44", "#33712f", "#5aa24a"].map((c) => new THREE.Color(c));
    const blobs = [
      [0, 2.5, 0, 1.25],
      [0.8, 2.1, 0.3, 0.9],
      [-0.7, 2.2, -0.4, 0.95],
      [0.1, 3.1, -0.2, 0.8],
      [-0.2, 2.0, 0.8, 0.8],
    ];
    blobs.forEach((b, i) => {
      const geo = new THREE.IcosahedronGeometry(1, 1);
      const p = geo.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const f = 0.82 + 0.3 * rng();
        p.setXYZ(k, p.getX(k) * f, p.getY(k) * f * 0.85, p.getZ(k) * f);
      }
      geo.computeVertexNormals();
      const m = M().compose(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Quaternion(), new THREE.Vector3(b[3], b[3], b[3]));
      parts.push({ geo, color: greens[i % greens.length], m });
    });
  }
  const broad = mergeParts(parts);

  parts = [];
  {
    parts.push({ geo: new THREE.CylinderGeometry(0.12, 0.2, 1.2, 6, 1), color: bark, m: M().makeTranslation(0, 0.6, 0) });
    const dark = new THREE.Color("#285b32");
    const mid = new THREE.Color("#2f6b38");
    for (let k = 0; k < 4; k++) {
      parts.push({
        geo: new THREE.ConeGeometry(1.25 - k * 0.27, 1.5, 8, 1),
        color: k % 2 ? mid : dark,
        m: M().makeTranslation(0, 1.5 + k * 0.85, 0),
      });
    }
  }
  const pine = mergeParts(parts);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  GEO.trees = { palm, broad, pine, mat };
  return GEO.trees;
}

function scatter(group, geo, mat, list) {
  if (!list.length) return;
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pp = new THREE.Vector3();
  const c = new THREE.Color();
  const e = new THREE.Euler();
  list.forEach((it, i) => {
    e.set(it.tx || 0, it.rot, it.tz || 0);
    q.setFromEuler(e);
    sc.set(it.s, it.s * (it.sy || 1), it.s);
    pp.set(it.x, it.y, it.z);
    m.compose(pp, q, sc);
    im.setMatrixAt(i, m);
    c.setScalar(it.tint);
    im.setColorAt(i, c);
  });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.frustumCulled = false;
  group.add(im);
}

function makeShore(seed, R, H, size) {
  const n = 160;
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    const z = (0.5 - (j + 0.5) / n) * size;
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n - 0.5) * size;
      const h = islandHeight(seed, R, H, x, z);
      const v = clamp((1 - h) / 6, 0, 1);
      const o = (j * n + i) * 4;
      data[o] = Math.round(v * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uMap: { value: tex } },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying vec3 vWorld;
      ${GLSL_SKY}
      void main(){
        float depth = texture2D(uMap, vUv).r * 6.0 - 1.0;
        if (depth < -0.05) discard;
        float n = vn(vWorld.xz * 0.4 + uTime * 0.12);
        float n2 = vn(vWorld.xz * 1.3 - uTime * 0.2);
        float wash = 0.10 + 0.11 * sin(uTime * 0.9 + n * 6.0);
        float edge = smoothstep(0.0, 0.07, depth);
        float foam1 = edge * (1.0 - smoothstep(0.08, 0.22 + wash, depth)) * (0.55 + 0.7 * n2);
        float band = 1.15 + 0.35 * sin(uTime * 0.65 + n * 5.0);
        float foam2 = smoothstep(0.22, 0.0, abs(depth - band)) * smoothstep(0.3, 0.7, n2 + n * 0.5) * 0.7;
        float foam = clamp(foam1 + foam2, 0.0, 1.0);
        float shallow = 1.0 - smoothstep(0.0, 3.6, depth);
        vec3 lagoon = mix(vec3(0.10, 0.62, 0.62), vec3(0.62, 0.86, 0.72), 1.0 - smoothstep(0.0, 1.4, depth));
        lagoon *= 0.55 + 0.6 * clamp(uSunColor.r, 0.0, 1.0);
        vec3 col = mix(lagoon, vec3(0.96, 0.98, 1.0), foam);
        float a = edge * shallow * 0.72 + foam * 0.85;
        float dist = length(cameraPosition - vWorld);
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fog, 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(a, 0.0, 1.0) * (1.0 - fog * 0.6));
        #include <colorspace_fragment>
      }`,
  });
  const geo = new THREE.PlaneGeometry(size, size);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.14;
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return mesh;
}

function islandColors(seed, H, pos, nor, count) {
  const colors = new Float32Array(count * 3);
  const wet = new THREE.Color("#a59a74");
  const sand = new THREE.Color("#e0cf9f");
  const sand2 = new THREE.Color("#cdb988");
  const grassA = new THREE.Color("#5a9a3f");
  const grassB = new THREE.Color("#3f7a35");
  const grassC = new THREE.Color("#86a548");
  const rockA = new THREE.Color("#85807a");
  const rockB = new THREE.Color("#6b6660");
  const tmp = new THREE.Color();
  for (let k = 0; k < count; k++) {
    const x = pos[k * 3];
    const y = pos[k * 3 + 1];
    const z = pos[k * 3 + 2];
    const ny = nor[k * 3 + 1];
    const slope = 1 - ny;
    const n = vnoise(x * 0.22 + seed, z * 0.22, seed);
    const n2 = vnoise(x * 0.7, z * 0.7 + seed, 3);
    if (y < 0.35) tmp.copy(wet).lerp(sand2, smooth(y / 0.35));
    else tmp.copy(sand).lerp(sand2, n2 * 0.7);
    const gk = smooth((y - (0.45 + n * 0.7)) / 0.9);
    if (gk > 0) {
      const forest = smooth((vnoise(x * 0.07 + seed * 3, z * 0.07, 11) - 0.45) * 5);
      const gc = grassA.clone().lerp(grassC, Math.max(0, n2 - 0.5) * 1.8).lerp(grassB, Math.max(n * 0.6, forest * 0.9));
      tmp.lerp(gc, gk);
    }
    const rk = clamp((slope - 0.2) * 4.2, 0, 1) * smooth((y - 0.9) / 1.2);
    const hk = smooth((y / H - 0.62) / 0.3);
    const rr2 = Math.max(rk, hk * 0.85);
    if (rr2 > 0) tmp.lerp(rockA.clone().lerp(rockB, n2), rr2);
    colors[k * 3] = tmp.r;
    colors[k * 3 + 1] = tmp.g;
    colors[k * 3 + 2] = tmp.b;
  }
  return colors;
}

function makeIsland(seed, radius, height, withLighthouse) {
  const g = new THREE.Group();
  const R = radius;
  const H = height;
  const ext = R * 1.75;
  const size = ext * 2;
  const seg = clamp(Math.round(size / 1.0), 70, S.lowPower ? 120 : 190);
  const step = size / seg;
  const stride = seg + 1;

  const pos = new Float32Array(stride * stride * 3);
  const uv = new Float32Array(stride * stride * 2);
  for (let j = 0; j <= seg; j++) {
    for (let i = 0; i <= seg; i++) {
      const x = -ext + i * step;
      const z = -ext + j * step;
      const k = j * stride + i;
      pos[k * 3] = x;
      pos[k * 3 + 1] = islandHeight(seed, R, H, x, z);
      pos[k * 3 + 2] = z;
      uv[k * 2] = x / 9;
      uv[k * 2 + 1] = z / 9;
    }
  }
  const idx = [];
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * stride + i;
      idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const colors = islandColors(seed, H, pos, geo.attributes.normal.array, stride * stride);
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, map: T.grain, roughness: 1, metalness: 0 })
  );
  mesh.receiveShadow = false;
  g.add(mesh);

  const rng = mulberry32(seed * 1000 + 5);
  const tg = treeGeos();
  const palms = [];
  const broads = [];
  const pines = [];
  const tries = Math.round(R * R * (S.lowPower ? 0.14 : 0.22));
  const slopeAt = (x, z) => {
    const e = 0.8;
    const hx = islandHeight(seed, R, H, x + e, z) - islandHeight(seed, R, H, x - e, z);
    const hz = islandHeight(seed, R, H, x, z + e) - islandHeight(seed, R, H, x, z - e);
    return Math.hypot(hx, hz) / (2 * e);
  };
  let best = null;
  for (let i = 0; i < tries; i++) {
    const a = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * R * 1.3;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const y = islandHeight(seed, R, H, x, z);
    if (y < 0.55) continue;
    if (!best || y > best.y) best = { x, y, z };
    const sl = slopeAt(x, z);
    if (sl > 0.75) continue;
    const dens = vnoise(x * 0.09 + seed, z * 0.09, 7);
    if (y > 2.3 && dens < 0.42) continue;
    const s = 0.8 + rng() * 0.75;
    const it = { x, y: y - 0.1, z, s, rot: rng() * 6.28, tint: 0.82 + rng() * 0.3 };
    if (y < 2.4) {
      it.s = 0.75 + rng() * 0.55;
      it.tz = (rng() - 0.5) * 0.12;
      palms.push(it);
    } else if (y > H * 0.5 || (sl > 0.4 && rng() < 0.5)) {
      it.s = 0.9 + rng() * 0.8;
      it.sy = 0.9 + rng() * 0.5;
      pines.push(it);
    } else if (rng() < 0.18) {
      it.s = 0.7 + rng() * 0.5;
      palms.push(it);
    } else {
      broads.push(it);
    }
  }
  scatter(g, tg.palm, tg.mat, palms);
  scatter(g, tg.broad, tg.mat, broads);
  scatter(g, tg.pine, tg.mat, pines);

  const nRocks = Math.round(R * 0.3);
  for (let i = 0; i < nRocks; i++) {
    const a = rng() * Math.PI * 2;
    const rad = R * (0.55 + rng() * 0.9);
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    const y = islandHeight(seed, R, H, x, z);
    if (y < -0.6 || y > 1.4) continue;
    const rk = makeRock(rng, 0.5 + rng() * 1.3);
    rk.castShadow = false;
    rk.position.set(x, y - 0.1, z);
    rk.rotation.y = rng() * 6;
    g.add(rk);
  }

  if (withLighthouse && best) {
    const lh = makeLighthouse();
    lh.position.set(best.x, best.y - 0.2, best.z);
    g.add(lh);
  }

  g.add(makeShore(seed, R, H, size));
  return g;
}

function makeLighthouse() {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: "#f1ede4", roughness: 0.8 });
  const red = new THREE.MeshStandardMaterial({ color: "#c8382c", roughness: 0.8 });
  for (let i = 0; i < 4; i++) {
    const r0 = 1.5 - i * 0.2, r1 = 1.5 - (i + 1) * 0.2;
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, 2.4, 14), i % 2 ? red : white);
    c.position.y = 1.2 + i * 2.4;
    g.add(c);
  }
  const gal = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.2, 14), new THREE.MeshStandardMaterial({ color: "#2b2f33" }));
  gal.position.y = 9.7;
  g.add(gal);
  const lamp = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.55, 0.9, 12),
    new THREE.MeshStandardMaterial({ color: "#fff2b0", emissive: "#ffd45a", emissiveIntensity: 2 })
  );
  lamp.position.y = 10.3;
  g.add(lamp);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.8, 0.8, 12), red);
  roof.position.y = 11.15;
  g.add(roof);
  g.userData.lamp = lamp;
  blinkers.push(lamp.material);
  return g;
}

const blinkers = [];

function makeRock(rng, size) {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const p = geo.attributes.position;
  const s = rng() * 100;
  for (let i = 0; i < p.count; i++) {
    const n = fbm(p.getX(i) * 1.8 + s, p.getY(i) * 1.8, p.getZ(i) * 1.8);
    const k = size * (0.65 + 0.7 * n);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color: new THREE.Color("#6e6c68").offsetHSL(0, 0, rng() * 0.08 - 0.04), roughness: 1, flatShading: true })
  );
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function makeBuoy(rng) {
  const g = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: "#d4402e", roughness: 0.6 });
  const white = new THREE.MeshStandardMaterial({ color: "#eeeeee", roughness: 0.6 });
  const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.5, 14), red);
  b1.position.y = 0.05;
  const b2 = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.34, 0.18, 14), white);
  b2.position.y = 0.38;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.55, 12), red);
  cone.position.y = 0.72;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 6), new THREE.MeshStandardMaterial({ color: "#333" }));
  mast.position.y = 1.2;
  const lampMat = new THREE.MeshStandardMaterial({ color: "#ffe9a0", emissive: "#ffb830", emissiveIntensity: 2 });
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), lampMat);
  lamp.position.y = 1.55;
  g.add(b1, b2, cone, mast, lamp);
  g.traverse((o) => (o.castShadow = true));
  blinkers.push(lampMat);
  return g;
}

function makeFoamHalo(w, h, opacity = 0.55) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({
      map: T.foam,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 2;
  return m;
}

/* =====================================================================
   EMBARCACIONES VARIADAS DEL MAR (botes, lanchas, veleros, yates, barcos)
   Proa orientada hacia +X en el espacio local de cada modelo.
   ===================================================================== */

function createBoatMesh(rng) {
  const g = new THREE.Group();
  const hullCol = rng() < 0.5 ? "#8b4a2b" : "#d9d2c5";
  const seatCol = "#5c341e";
  const hullMat = new THREE.MeshStandardMaterial({ color: hullCol, roughness: 0.78, flatShading: true });
  const seatMat = new THREE.MeshStandardMaterial({ color: seatCol, roughness: 0.85, flatShading: true });
  const motorMat = new THREE.MeshStandardMaterial({ color: "#2d343a", roughness: 0.45, metalness: 0.5 });

  const hullGeo = new THREE.BoxGeometry(2.5, 0.45, 1.05, 3, 1, 2);
  const pos = hullGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = (x + 1.25) / 2.5;
    const bow = u > 0.55 ? Math.max(0.15, 1 - Math.pow((u - 0.55) / 0.45, 1.3)) : 0.75 + 0.25 * u;
    pos.setXYZ(i, x, y + (u > 0.75 ? (u - 0.75) * 0.35 : 0), z * bow * (y < 0 ? 0.5 : 1));
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.14;
  g.add(hull);

  for (const sx of [-0.45, 0.35]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.76), seatMat);
    seat.position.set(sx, 0.34, 0);
    g.add(seat);
  }

  const motor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.28), motorMat);
  motor.position.set(-1.32, 0.36, 0);
  g.add(motor);

  g.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return g;
}

function createSpeedboatMesh(rng) {
  const g = new THREE.Group();
  const bodyCol = rng() < 0.5 ? "#e63946" : "#f1faee";
  const accentCol = rng() < 0.5 ? "#1d3557" : "#ffb703";
  const hullMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.35, metalness: 0.25, flatShading: true });
  const trimMat = new THREE.MeshStandardMaterial({ color: accentCol, roughness: 0.45, metalness: 0.2, flatShading: true });
  const glassMat = new THREE.MeshStandardMaterial({ color: "#14212b", roughness: 0.1, metalness: 0.85, flatShading: true });
  const darkMat = new THREE.MeshStandardMaterial({ color: "#22272b", roughness: 0.5, metalness: 0.6 });

  const hullGeo = new THREE.BoxGeometry(3.5, 0.54, 1.25, 3, 1, 2);
  const pos = hullGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = (x + 1.75) / 3.5;
    const taper = u > 0.5 ? Math.max(0.08, 1 - Math.pow((u - 0.5) / 0.5, 1.45)) : 0.82 + 0.18 * (u / 0.5);
    pos.setXYZ(i, x, y + (u > 0.68 ? (u - 0.68) * 0.48 : 0), z * taper * (y < 0 ? 0.4 : 1));
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.18;
  g.add(hull);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.09, 1.29), trimMat);
  stripe.position.set(0.05, 0.32, 0);
  g.add(stripe);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.28, 0.82), glassMat);
  windshield.position.set(0.32, 0.54, 0);
  windshield.rotation.z = -0.35;
  g.add(windshield);

  const outboard = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.36), darkMat);
  outboard.position.set(-1.86, 0.42, 0);
  g.add(outboard);

  g.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return g;
}

function createSailboatMesh(rng) {
  const group = new THREE.Group();
  const hullColor = rng() < 0.5 ? "#f4efe6" : "#244c6b";
  const trimColor = "#7a3b24";
  const sailColor = rng() < 0.5 ? "#fbf7eb" : "#efe4c8";

  const hullMat = new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.55, metalness: 0.1, flatShading: true });
  const trimMat = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.75, flatShading: true });
  const sailMat = new THREE.MeshStandardMaterial({
    color: sailColor,
    roughness: 0.85,
    metalness: 0.0,
    side: THREE.DoubleSide,
    flatShading: true,
  });
  const mastMat = new THREE.MeshStandardMaterial({ color: "#6d5036", roughness: 0.7, metalness: 0.15 });

  const hullGeo = new THREE.BoxGeometry(4.6, 0.72, 1.35, 3, 1, 2);
  const pos = hullGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = (x + 2.3) / 4.6;
    const taper = u > 0.55 ? Math.max(0.06, 1 - Math.pow((u - 0.55) / 0.45, 1.35)) : 0.72 + 0.28 * Math.sin(u * Math.PI * 0.85);
    const keelPinch = y < 0 ? 0.25 : 1.0;
    pos.setXYZ(i, x, y + (u > 0.7 ? (u - 0.7) * 0.55 : 0), z * taper * keelPinch);
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.22;
  group.add(hull);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 0.95), trimMat);
  deck.position.set(-0.2, 0.58, 0);
  group.add(deck);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.36, 0.72), hullMat);
  cabin.position.set(-0.15, 0.76, 0);
  group.add(cabin);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 5.2, 7), mastMat);
  mast.position.set(0.25, 3.15, 0);
  group.add(mast);

  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.5, 6), mastMat);
  boom.rotation.z = Math.PI / 2;
  boom.position.set(-0.85, 1.25, 0);
  group.add(boom);

  const mainSailGeo = new THREE.BufferGeometry();
  mainSailGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0.22, 5.45, 0.04,
        0.22, 1.35, 0.04,
        -2.05, 1.35, 0.24,
      ],
      3
    )
  );
  mainSailGeo.computeVertexNormals();
  group.add(new THREE.Mesh(mainSailGeo, sailMat));

  const jibSailGeo = new THREE.BufferGeometry();
  jibSailGeo.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0.22, 4.95, -0.04,
        0.22, 1.15, -0.04,
        2.15, 0.85, -0.18,
      ],
      3
    )
  );
  jibSailGeo.computeVertexNormals();
  group.add(new THREE.Mesh(jibSailGeo, sailMat));

  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return group;
}

function createYachtMesh(rng) {
  const group = new THREE.Group();
  const hullColor = rng() < 0.65 ? "#f5f7fa" : "#1d3557";
  const deckColor = "#c8a97e";
  const glassMat = new THREE.MeshStandardMaterial({
    color: "#0f1c26",
    roughness: 0.12,
    metalness: 0.85,
    flatShading: true,
  });
  const hullMat = new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.35, metalness: 0.2, flatShading: true });
  const deckMat = new THREE.MeshStandardMaterial({ color: deckColor, roughness: 0.75, metalness: 0.05, flatShading: true });
  const accentMat = new THREE.MeshStandardMaterial({ color: "#d64535", roughness: 0.5, flatShading: true });

  const hullGeo = new THREE.BoxGeometry(5.8, 0.82, 1.58, 4, 1, 2);
  const pos = hullGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = (x + 2.9) / 5.8;
    const bowFactor = u > 0.6 ? Math.max(0.12, 1 - Math.pow((u - 0.6) / 0.4, 1.5)) : 0.88 + 0.12 * Math.sin(u * Math.PI);
    const sternFactor = u < 0.2 ? 0.88 + 0.12 * (u / 0.2) : 1.0;
    const keel = y < 0 ? 0.55 : 1.0;
    pos.setXYZ(i, x, y + (u > 0.75 ? (u - 0.75) * 0.45 : 0), z * bowFactor * sternFactor * keel);
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.25;
  group.add(hull);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.12, 1.62), accentMat);
  stripe.position.set(-0.1, 0.45, 0);
  group.add(stripe);

  const mainDeck = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.1, 1.28), deckMat);
  mainDeck.position.set(-0.2, 0.68, 0);
  group.add(mainDeck);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.56, 1.12), hullMat);
  cabin.position.set(-0.25, 0.98, 0);
  group.add(cabin);

  const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.22, 1.16), glassMat);
  sideGlass.position.set(-0.15, 1.04, 0);
  group.add(sideGlass);

  const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.96), glassMat);
  frontGlass.position.set(1.01, 1.04, 0);
  frontGlass.rotation.z = -0.18;
  group.add(frontGlass);

  const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.14, 0.92), hullMat);
  upperDeck.position.set(-0.45, 1.32, 0);
  group.add(upperDeck);

  const arch = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.42, 0.68), hullMat);
  arch.position.set(-0.75, 1.56, 0);
  arch.rotation.z = -0.25;
  group.add(arch);

  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return group;
}

function createFishingBoatMesh(rng) {
  const group = new THREE.Group();
  const hullColor = rng() < 0.5 ? "#2b5b6c" : "#8d3b2b";
  const cabinColor = "#f2efe9";
  const deckColor = "#7a6652";
  const darkMat = new THREE.MeshStandardMaterial({ color: "#262b30", roughness: 0.65, metalness: 0.35, flatShading: true });
  const hullMat = new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.7, metalness: 0.15, flatShading: true });
  const cabinMat = new THREE.MeshStandardMaterial({ color: cabinColor, roughness: 0.65, flatShading: true });
  const deckMat = new THREE.MeshStandardMaterial({ color: deckColor, roughness: 0.85, flatShading: true });
  const netMat = new THREE.MeshStandardMaterial({ color: "#3b6e52", roughness: 0.9, flatShading: true });

  const hullGeo = new THREE.BoxGeometry(4.8, 0.95, 1.78, 3, 1, 2);
  const pos = hullGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = (x + 2.4) / 4.8;
    const bow = u > 0.62 ? Math.max(0.28, 1 - Math.pow((u - 0.62) / 0.38, 1.2)) : 0.95;
    const keel = y < 0 ? 0.65 : 1.0;
    pos.setXYZ(i, x, y + (u > 0.7 ? (u - 0.7) * 0.4 : 0), z * bow * keel);
  }
  hullGeo.computeVertexNormals();
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.25;
  group.add(hull);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.12, 1.54), deckMat);
  deck.position.set(-0.1, 0.74, 0);
  group.add(deck);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.82, 1.16), cabinMat);
  cabin.position.set(0.55, 1.2, 0);
  group.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.1, 1.28), darkMat);
  roof.position.set(0.55, 1.65, 0);
  group.add(roof);

  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.75, 8), darkMat);
  funnel.position.set(-0.25, 1.15, 0.25);
  group.add(funnel);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.9, 6), darkMat);
  mast.position.set(0.2, 2.55, 0);
  group.add(mast);

  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.5, 6), darkMat);
  boom.position.set(-0.35, 2.75, 0);
  boom.rotation.z = 1.15;
  group.add(boom);

  const net = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.36, 9), netMat);
  net.position.set(-1.15, 0.96, -0.22);
  group.add(net);

  const crateA = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.32, 0.45), cabinMat);
  crateA.position.set(-1.25, 0.94, 0.38);
  group.add(crateA);

  const crateB = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.28, 0.42), cabinMat);
  crateB.position.set(-0.72, 0.92, 0.42);
  group.add(crateB);

  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return group;
}

const SEA_CRAFT_KINDS = ["bote", "lancha", "velero", "yate", "barco"];

function makeSeaCraft(rng, forcedKind = null) {
  const kind = forcedKind || SEA_CRAFT_KINDS[Math.floor(rng() * SEA_CRAFT_KINDS.length)];
  const wrapper = new THREE.Group();
  let model;
  if (kind === "bote") model = createBoatMesh(rng);
  else if (kind === "lancha") model = createSpeedboatMesh(rng);
  else if (kind === "velero") model = createSailboatMesh(rng);
  else if (kind === "yate") model = createYachtMesh(rng);
  else model = createFishingBoatMesh(rng);

  wrapper.add(model);
  return wrapper;
}

function isClearOfObstacles(x, z, clearance = 38) {
  if (Math.abs(x) < 36 && Math.abs(z) < 22) return false;
  for (const isl of islandObstacles) {
    if (Math.hypot(x - isl.x, z - isl.z) < isl.r * 1.65 + clearance) {
      return false;
    }
  }
  return true;
}

function makeAmbientVessels() {
  const rng = mulberry32(707);
  const specs = [
    { type: "sailboat", mode: "orbit", cx: -115, cz: -165, radius: 22, speed: 0.09, scale: 1.15 },
    { type: "sailboat", mode: "linear", x: 145, z: -210, dx: 1, dz: -0.25, range: 26, speed: 1.8, scale: 1.25 },
    { type: "sailboat", mode: "orbit", cx: -245, cz: -75, radius: 26, speed: -0.075, scale: 1.35 },
    { type: "sailboat", mode: "linear", x: 265, z: 135, dx: -0.6, dz: 0.8, range: 24, speed: 1.6, scale: 1.1 },
    { type: "yacht", mode: "linear", x: 35, z: -380, dx: 1, dz: 0.15, range: 38, speed: 2.8, scale: 1.3 },
    { type: "yacht", mode: "orbit", cx: 215, cz: 215, radius: 28, speed: 0.11, scale: 1.2 },
    { type: "yacht", mode: "linear", x: -175, z: 255, dx: 0.85, dz: -0.5, range: 30, speed: 2.4, scale: 1.15 },
    { type: "fishing", mode: "orbit", cx: 45, cz: -125, radius: 18, speed: 0.085, scale: 1.05 },
    { type: "fishing", mode: "linear", x: -295, z: -275, dx: 0.5, dz: 0.86, range: 30, speed: 1.9, scale: 1.25 },
    { type: "fishing", mode: "orbit", cx: 290, cz: -65, radius: 22, speed: -0.08, scale: 1.15 },
    { type: "fishing", mode: "linear", x: 15, z: 265, dx: -1, dz: 0.2, range: 28, speed: 1.7, scale: 1.1 },
  ];

  for (const sp of specs) {
    const model =
      sp.type === "sailboat"
        ? createSailboatMesh(rng)
        : sp.type === "yacht"
          ? createYachtMesh(rng)
          : createFishingBoatMesh(rng);
    model.scale.setScalar(sp.scale);

    const root = new THREE.Group();
    const body = new THREE.Group();
    body.add(model);
    root.add(body);

    const halo = makeFoamHalo(6.2 * sp.scale, 3.6 * sp.scale, 0.36);
    root.add(halo);
    scene.add(root);

    const initX = sp.mode === "orbit" ? sp.cx + sp.radius : sp.x;
    const initZ = sp.mode === "orbit" ? sp.cz : sp.z;

    if (!isClearOfObstacles(initX, initZ, 28) && sp.mode === "orbit") {
      sp.radius = Math.max(12, sp.radius * 0.75);
    }

    const dirLen = Math.hypot(sp.dx || 1, sp.dz || 0) || 1;
    ambientVessels.push({
      root,
      body,
      halo,
      mode: sp.mode,
      cx: sp.cx || sp.x,
      cz: sp.cz || sp.z,
      radius: sp.radius || 20,
      range: sp.range || 25,
      dx: (sp.dx || 1) / dirLen,
      dz: (sp.dz || 0) / dirLen,
      speed: sp.speed,
      phase: rng() * Math.PI * 2,
      bobAmp: 0.08 + rng() * 0.05,
      tiltAmp: 0.025 + rng() * 0.015,
    });
  }
}

function updateAmbientVessels(dt, t) {
  for (const v of ambientVessels) {
    let x, z, yaw;

    if (v.mode === "orbit") {
      const ang = v.phase + t * v.speed;
      x = v.cx + Math.cos(ang) * v.radius;
      z = v.cz + Math.sin(ang) * v.radius;
      const tx = -Math.sin(ang) * Math.sign(v.speed || 1);
      const tz = Math.cos(ang) * Math.sign(v.speed || 1);
      yaw = -Math.atan2(tz, tx);
    } else {
      const s = Math.sin(t * (v.speed / Math.max(8, v.range)) + v.phase) * v.range;
      const ds = Math.cos(t * (v.speed / Math.max(8, v.range)) + v.phase);
      x = v.cx + v.dx * s;
      z = v.cz + v.dz * s;
      const sign = ds >= 0 ? 1 : -1;
      yaw = -Math.atan2(v.dz * sign, v.dx * sign);
    }

    const h = waveH(x, z, t);
    const hx = waveH(x + 1.2, z, t) - waveH(x - 1.2, z, t);
    const hz = waveH(x, z + 1.2, t) - waveH(x, z - 1.2, t);

    v.root.position.set(x, 0, z);
    v.root.rotation.y = yaw;

    v.body.position.y = h * 0.92 + Math.sin(t * 1.45 + v.phase) * v.bobAmp;
    v.body.rotation.z = Math.atan2(hx, 2.4) * 0.7 + Math.sin(t * 1.15 + v.phase) * v.tiltAmp;
    v.body.rotation.x = -Math.atan2(hz, 2.4) * 0.7 + Math.cos(t * 1.3 + v.phase) * v.tiltAmp;

    v.halo.position.y = h + 0.05;
  }
}

function makeWorldDecor() {
  const rng = mulberry32(99);
  islandObstacles.length = 0;

  const islands = [
    { x: -170, z: -230, r: 30, h: 15, s: 1 },
    { x: 230, z: -310, r: 46, h: 27, s: 2, lh: true },
    { x: -350, z: -120, r: 38, h: 18, s: 3 },
    { x: 390, z: 70, r: 30, h: 12, s: 4 },
    { x: 90, z: -540, r: 72, h: 40, s: 5 },
    { x: -90, z: 340, r: 30, h: 10, s: 6 },
    { x: 310, z: 310, r: 36, h: 17, s: 7 },
    { x: -430, z: -400, r: 62, h: 31, s: 8 },
    { x: -250, z: 190, r: 22, h: 9, s: 9 },
    { x: -42, z: -168, r: 26, h: 12, s: 10 },
    { x: 92, z: -212, r: 30, h: 15, s: 11 },
  ];
  for (const d of islands) {
    islandObstacles.push({ x: d.x, z: d.z, r: d.r });
    const isl = makeIsland(d.s, d.r, d.h, !!d.lh);
    isl.position.set(d.x, 0, d.z);
    isl.rotation.y = rng() * 6;
    scene.add(isl);
  }

  makeAmbientVessels();

  // Embarcaciones variadas flotando en el mar (botes, lanchas, veleros, yates y barcos)
  let placed = 0;
  while (placed < 16) {
    const a = rng() * Math.PI * 2;
    const r = 40 + rng() * 44;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (Math.abs(x) < 34 && Math.abs(z) < 16) continue;
    const kind = SEA_CRAFT_KINDS[placed % SEA_CRAFT_KINDS.length];
    const craft = makeSeaCraft(rng, kind);
    const sc =
      kind === "bote" ? 0.85 + rng() * 0.25 :
      kind === "lancha" ? 0.9 + rng() * 0.3 :
      0.8 + rng() * 0.35;
    craft.scale.setScalar(sc);
    scene.add(craft);
    floaters.push({
      obj: craft,
      x,
      z,
      ph: rng() * 6.28,
      amp: 0.95,
      tilt: 0.75,
      heading: rng() * Math.PI * 2,
      driftSpeed: (rng() < 0.5 ? 1 : -1) * (0.04 + rng() * 0.04),
      orbitR: r,
      centerX: 0,
      centerZ: 0,
      angle0: a,
    });
    placed++;
  }
}

/* =====================================================================
   TABLEROS
   ===================================================================== */

function drawGridTexture(B) {
  const px = 2048;
  const total = N * CELL + MARGIN * 2;
  const ppu = px / total;
  const c = B.gridCanvas;
  const g = c.getContext("2d");
  g.clearRect(0, 0, px, px);
  const acc = B.accent;
  const x0 = MARGIN * ppu;
  const sz = N * CELL * ppu;

  g.fillStyle = acc + "14";
  g.fillRect(x0, x0, sz, sz);
  g.fillStyle = acc + "0d";
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++)
      if ((x + y) % 2) g.fillRect(x0 + x * CELL * ppu, x0 + y * CELL * ppu, CELL * ppu, CELL * ppu);

  for (let i = 0; i <= N; i++) {
    const major = i === 0 || i === N || i === N / 2;
    g.strokeStyle = acc + (major ? "e0" : "8c");
    g.lineWidth = major ? 6 : 3;
    const p = x0 + i * CELL * ppu;
    g.beginPath();
    g.moveTo(p, x0); g.lineTo(p, x0 + sz);
    g.moveTo(x0, p); g.lineTo(x0 + sz, p);
    g.stroke();
  }
  g.strokeStyle = "#ffffff";
  g.lineWidth = 10;
  const l = 70;
  const o = 14;
  [[x0 - o, x0 - o, 1, 1], [x0 + sz + o, x0 - o, -1, 1], [x0 + sz + o, x0 + sz + o, -1, -1], [x0 - o, x0 + sz + o, 1, -1]].forEach(
    ([cx, cy, sx, sy]) => {
      g.beginPath();
      g.moveTo(cx, cy + sy * l); g.lineTo(cx, cy); g.lineTo(cx + sx * l, cy);
      g.stroke();
    }
  );
  g.fillStyle = "#ffffff";
  g.shadowColor = acc;
  g.shadowBlur = 14;
  g.font = `700 ${Math.round(CELL * ppu * 0.5)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let i = 0; i < N; i++) {
    const p = x0 + (i + 0.5) * CELL * ppu;
    g.fillText(COLS[i], p, x0 * 0.5);
    g.fillText(COLS[i], p, x0 + sz + x0 * 0.5);
    g.fillText(String(i + 1), x0 * 0.5, p);
    g.fillText(String(i + 1), x0 + sz + x0 * 0.5, p);
  }
  g.shadowBlur = 0;
  B.gridTex.needsUpdate = true;
}

function makeLabelSprite(text, color) {
  const tex = canvasTex(512, 96, (g, w, h) => {
    g.font = '700 62px "Saira Stencil One", "Barlow Condensed", sans-serif';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.shadowColor = color;
    g.shadowBlur = 18;
    g.fillStyle = "#ffffff";
    g.fillText(text, w / 2, h / 2);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, opacity: 0.92 }));
  s.scale.set(11, 2.06, 1);
  return s;
}

function makeBoard(id) {
  const def = BOARD_DEF[id];
  const B = {
    id,
    ox: def.x,
    oz: def.z,
    accent: def.accent,
    group: new THREE.Group(),
    req: Array.from({ length: N }, () => Array(N).fill(null)),
    shown: Array.from({ length: N }, () => Array(N).fill(null)),
    marks: new Map(),
    shipAt: new Map(),
    lastLand: 0,
    previewMarkers: [],
    hoverMarker: null,
    buoys: [],
  };
  B.group.position.set(def.x, 0, def.z);
  scene.add(B.group);

  const total = N * CELL + MARGIN * 2;
  B.gridCanvas = document.createElement("canvas");
  B.gridCanvas.width = B.gridCanvas.height = 2048;
  B.gridTex = new THREE.CanvasTexture(B.gridCanvas);
  B.gridTex.colorSpace = THREE.SRGBColorSpace;
  B.gridTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  drawGridTexture(B);
  const grid = new THREE.Mesh(
    new THREE.PlaneGeometry(total, total),
    new THREE.MeshBasicMaterial({ map: B.gridTex, transparent: true, depthWrite: false, toneMapped: false, fog: false })
  );
  grid.rotation.x = -Math.PI / 2;
  grid.position.y = 0.32;
  grid.renderOrder = 3;
  B.grid = grid;
  B.group.add(grid);

  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(total, total), new THREE.ShadowMaterial({ opacity: 0.3 }));
  catcher.rotation.x = -Math.PI / 2;
  catcher.position.y = 0.09;
  catcher.receiveShadow = true;
  B.group.add(catcher);

  const radar = new THREE.Mesh(
    new THREE.PlaneGeometry(N * CELL, N * CELL),
    new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uColor: { value: new THREE.Color(def.accent) } },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: `
        uniform float uTime; uniform vec3 uColor; varying vec2 vUv;
        void main(){
          vec2 p = vUv - 0.5;
          float ang = atan(p.y, p.x);
          float s = fract((ang - uTime * 0.9) / 6.2831853);
          float a = pow(1.0 - s, 5.0) * 0.20;
          float r = length(p);
          a *= smoothstep(0.78, 0.2, r) * 0.9 + 0.1;
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  radar.rotation.x = -Math.PI / 2;
  radar.position.y = 0.34;
  radar.renderOrder = 4;
  B.group.add(radar);

  const label = makeLabelSprite(def.title, def.accent);
  label.position.set(0, 4.6, -HALF - 3.2);
  B.group.add(label);

  const pts = [];
  for (const sx of [-1, 0, 1]) for (const sz of [-1, 0, 1]) if (sx || sz) pts.push([sx, sz]);
  const rng = mulberry32(id === "own" ? 5 : 6);
  for (let i = 0; i < pts.length; i++) {
    const [sx, sz] = pts[i];
    const craft = makeSeaCraft(rng, i % 2 === 0 ? "bote" : "lancha");
    craft.scale.setScalar(0.55);
    const wx = def.x + sx * (HALF + 1.2);
    const wz = def.z + sz * (HALF + 1.2);
    const heading = Math.atan2(wz - def.z, wx - def.x) + Math.PI / 2;
    scene.add(craft);
    floaters.push({
      obj: craft,
      x: wx,
      z: wz,
      ph: rng() * 6,
      amp: 0.9,
      tilt: 0.6,
      heading,
      driftSpeed: (rng() < 0.5 ? 1 : -1) * (0.06 + rng() * 0.04),
      orbitR: Math.hypot(wx - def.x, wz - def.z),
      centerX: def.x,
      centerZ: def.z,
      angle0: Math.atan2(wz - def.z, wx - def.x),
    });
    B.buoys.push(craft);
  }

  const mkMarker = () => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(CELL * 0.94, CELL * 0.94),
      new THREE.MeshBasicMaterial({
        map: T.marker,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        fog: false,
      })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.38;
    m.renderOrder = 5;
    m.visible = false;
    B.group.add(m);
    return m;
  };
  B.hoverMarker = mkMarker();
  for (let i = 0; i < 5; i++) B.previewMarkers.push(mkMarker());
  return B;
}

function placeMarker(B, m, x, y, colorHex, pulse = 1) {
  m.visible = true;
  m.material.color.set(colorHex);
  m.position.x = (x - (N - 1) / 2) * CELL;
  m.position.z = (y - (N - 1) / 2) * CELL;
  m.userData.pulse = pulse;
}

/* =====================================================================
   MODELOS PROCEDURALES DE BARCOS DE BATALLA
   ===================================================================== */

const matCache = {};
function mats(team) {
  if (matCache[team]) return matCache[team];
  const enemy = team === "enemy";
  const std = (color, rough = 0.6, metal = 0.2, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: THREE.DoubleSide, ...extra });
  const m = {
    upper: std(enemy ? "#7d8a84" : "#9aa6ae", 0.55, 0.25),
    lower: std(enemy ? "#4a2a2a" : "#6b2b26", 0.75, 0.1),
    deck: std(enemy ? "#6b6a5c" : "#7a7566", 0.9, 0.05),
    sup: std(enemy ? "#a7aca5" : "#bcc5cb", 0.55, 0.25),
    dark: std("#2d3237", 0.5, 0.5),
    metal: std("#59626a", 0.4, 0.75),
    glass: std("#17232b", 0.2, 0.6, { emissive: "#ffcf70", emissiveIntensity: 0.25 }),
    sub: std(enemy ? "#3b4540" : "#3d4a55", 0.5, 0.45),
    flag: new THREE.MeshBasicMaterial({ color: enemy ? "#d8372b" : "#2f6fe0", side: THREE.DoubleSide }),
    deckTex: new THREE.MeshStandardMaterial({ map: T.deck, roughness: 0.9, metalness: 0.05 }),
    plane: std(enemy ? "#8a8f87" : "#7f95a8", 0.5, 0.3),
  };
  matCache[team] = m;
  return m;
}

const add = (parent, geo, mat, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
};
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 12) => new THREE.CylinderGeometry(rt, rb, h, seg);

function stripGeo(prof, segs) {
  const pos = [];
  const idx = [];
  for (const seg of segs) {
    const base = pos.length / 3;
    const m = seg.length;
    const n = prof.length;
    for (let i = 0; i < n; i++) for (const j of seg) pos.push(prof[i][j][0], prof[i][j][1], prof[i][j][2]);
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < m - 1; j++) {
        const a = base + i * m + j;
        const b = a + 1;
        const c = a + m;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function addHull(g, L, B, H, D, m) {
  const n = 34;
  const bowStart = 0.74;
  const prof = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = (t - 0.5) * L;
    let f;
    if (t < bowStart) f = 1 - 0.3 * Math.pow(1 - t / bowStart, 2.2);
    else {
      const s = (t - bowStart) / (1 - bowStart);
      f = Math.pow(Math.max(0, 1 - Math.pow(s, 1.7)), 0.7);
    }
    const hw = (B / 2) * f;
    const sb = Math.max(0, (t - 0.55) / 0.45);
    const yd = H * (1 + 0.45 * sb * sb) + H * 0.12 * Math.pow(1 - t, 3);
    const dk = D * (0.3 + 0.7 * f);
    prof.push([
      [x, yd, hw],
      [x, 0, hw * 0.94],
      [x, -dk * 0.62, hw * 0.55],
      [x, -dk, 0],
      [x, -dk * 0.62, -hw * 0.55],
      [x, 0, -hw * 0.94],
      [x, yd, -hw],
    ]);
  }
  add(g, stripGeo(prof, [[0, 1], [5, 6]]), m.upper);
  add(g, stripGeo(prof, [[1, 2, 3, 4, 5]]), m.lower);
  add(g, stripGeo(prof, [[0, 6]]), m.deck);
  const st = prof[0];
  const pos = [];
  const idx = [];
  const cx = st.reduce((a, p) => a + p[0], 0) / 7;
  const cy = st.reduce((a, p) => a + p[1], 0) / 7;
  st.forEach((p) => pos.push(p[0], p[1], p[2]));
  pos.push(cx, cy, 0);
  for (let i = 0; i < 6; i++) idx.push(7, i, i + 1);
  idx.push(7, 6, 0);
  const cap = new THREE.BufferGeometry();
  cap.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  cap.setIndex(idx);
  cap.computeVertexNormals();
  add(g, cap, m.upper);
}

function turret(m, s = 1, barrels = 2, len = 0.8) {
  const t = new THREE.Group();
  add(t, cyl(0.3 * s, 0.34 * s, 0.14 * s, 16), m.dark, 0, 0.07 * s, 0);
  add(t, box(0.62 * s, 0.2 * s, 0.52 * s), m.metal, 0.02 * s, 0.22 * s, 0);
  add(t, box(0.3 * s, 0.14 * s, 0.46 * s), m.metal, 0.3 * s, 0.2 * s, 0).rotation.z = -0.1;
  for (let i = 0; i < barrels; i++) {
    const z = barrels === 1 ? 0 : (i - (barrels - 1) / 2) * 0.17 * s;
    const b = add(t, cyl(0.032 * s, 0.04 * s, len * s, 8), m.dark, 0.28 * s + (len * s) / 2, 0.23 * s, z);
    b.rotation.z = -Math.PI / 2;
  }
  return t;
}

function funnel(g, m, x, y, r = 0.14, h = 0.5) {
  const f = add(g, cyl(r * 0.85, r, h, 12), m.sup, x, y + h / 2, 0);
  f.rotation.z = 0.12;
  add(g, cyl(r * 0.9, r * 0.9, 0.06, 12), m.dark, x - 0.03, y + h + 0.01, 0);
}

function mast(g, m, x, y, h, withFlag = true) {
  add(g, cyl(0.022, 0.03, h, 6), m.metal, x, y + h / 2, 0);
  add(g, box(0.02, 0.02, 0.34), m.metal, x, y + h * 0.72, 0);
  if (withFlag) {
    const f = add(g, new THREE.PlaneGeometry(0.34, 0.2), m.flag, x - 0.18, y + h - 0.1, 0);
    f.userData.flag = true;
  }
}

function radarDish(g, m, x, y, z = 0, spin = []) {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  add(grp, cyl(0.03, 0.03, 0.1, 6), m.metal, 0, 0.05, 0);
  add(grp, box(0.4, 0.05, 0.05), m.metal, 0, 0.12, 0);
  add(grp, box(0.04, 0.12, 0.1), m.metal, 0.2, 0.12, 0);
  g.add(grp);
  spin.push(grp);
}

function bridge(g, m, x, y, w, h, d) {
  add(g, box(w, h, d), m.sup, x, y + h / 2, 0);
  add(g, box(w * 0.2, h * 0.28, d * 1.02), m.glass, x + w * 0.38, y + h * 0.66, 0);
  add(g, box(w * 1.06, 0.04, d * 1.08), m.dark, x, y + h, 0);
}

function smallPlane(m) {
  const p = new THREE.Group();
  add(p, cyl(0.055, 0.04, 0.55, 8), m.plane, 0, 0.06, 0).rotation.z = Math.PI / 2;
  add(p, box(0.14, 0.015, 0.58), m.plane, 0.04, 0.06, 0);
  add(p, box(0.09, 0.1, 0.015), m.plane, -0.24, 0.13, 0);
  add(p, box(0.07, 0.012, 0.22), m.plane, -0.24, 0.07, 0);
  return p;
}

function buildShip(name, size, team) {
  const m = mats(team);
  const L = size * CELL - 0.35;
  const g = new THREE.Group();
  const spin = [];
  let B = 1.2;
  let H = 0.52;
  let D = 0.5;
  let deckY = H;

  switch (name) {
    case "Portaviones": {
      B = 1.7; H = 0.62; deckY = H;
      addHull(g, L, B, H, D, m);
      const dW = B * 1.2;
      const dL = L * 0.94;
      add(g, box(dL, 0.07, dW), m.dark, -L * 0.01, H + 0.04, 0);
      const dk = add(g, new THREE.PlaneGeometry(dL * 0.98, dW * 0.96), m.deckTex, -L * 0.01, H + 0.0805, 0);
      dk.rotation.x = -Math.PI / 2;
      add(g, box(dL * 0.5, 0.16, 0.2), m.metal, -L * 0.1, H - 0.02, -dW / 2 + 0.1);
      add(g, box(dL * 0.4, 0.16, 0.2), m.metal, L * 0.1, H - 0.02, dW / 2 - 0.1);
      const isl = new THREE.Group();
      isl.position.set(L * 0.1, H + 0.08, dW / 2 - 0.28);
      add(isl, box(1.1, 0.5, 0.4), m.sup, 0, 0.25, 0);
      add(isl, box(0.8, 0.34, 0.36), m.sup, 0.05, 0.67, 0);
      add(isl, box(0.84, 0.1, 0.4), m.glass, 0.08, 0.6, 0);
      add(isl, box(0.5, 0.2, 0.3), m.sup, 0.02, 0.94, 0);
      add(isl, cyl(0.03, 0.04, 0.8, 6), m.metal, -0.2, 1.2, 0);
      radarDish(isl, m, -0.2, 1.6, 0, spin);
      mast(isl, m, 0.25, 1.0, 0.6, true);
      g.add(isl);
      add(g, box(0.9, 0.012, 0.65), m.dark, L * 0.26, H + 0.088, -0.15);
      add(g, box(0.9, 0.012, 0.65), m.dark, -L * 0.14, H + 0.088, 0.12);
      for (let i = 0; i < 4; i++) {
        const p = smallPlane(m);
        p.position.set(-L * 0.36 + i * 0.7, H + 0.085, i % 2 ? -0.38 : 0.1 - (i > 1 ? 0.2 : 0));
        p.rotation.y = i % 2 ? 0.25 : -0.2;
        g.add(p);
      }
      break;
    }
    case "Buque": {
      B = 1.4; H = 0.58; deckY = H;
      addHull(g, L, B, H, D, m);
      const t1 = turret(m, 1.05, 3); t1.position.set(L * 0.33, H + 0.01, 0); g.add(t1);
      const t2 = turret(m, 1.05, 3); t2.position.set(L * 0.2, H + 0.2, 0); g.add(t2);
      add(g, cyl(0.34, 0.4, 0.2, 16), m.dark, L * 0.2, H + 0.1, 0);
      const t3 = turret(m, 1.0, 3); t3.position.set(-L * 0.34, H + 0.01, 0); t3.rotation.y = Math.PI; g.add(t3);
      bridge(g, m, -0.1, H, 0.8, 0.5, 0.5);
      bridge(g, m, -0.05, H + 0.5, 0.55, 0.38, 0.38);
      add(g, box(0.4, 0.14, 0.3), m.sup, -0.02, H + 0.95, 0);
      mast(g, m, -0.1, H + 1.0, 1.1, true);
      radarDish(g, m, -0.1, H + 2.05, 0, spin);
      funnel(g, m, -L * 0.17, H, 0.15, 0.55);
      funnel(g, m, -L * 0.24, H, 0.13, 0.5);
      add(g, box(0.5, 0.18, 0.16), m.metal, -L * 0.42, H + 0.1, 0.35);
      break;
    }
    case "Crucero": {
      B = 1.2; H = 0.52; deckY = H;
      addHull(g, L, B, H, D, m);
      const t1 = turret(m, 0.9, 2); t1.position.set(L * 0.3, H + 0.01, 0); g.add(t1);
      const t2 = turret(m, 0.9, 2); t2.position.set(-L * 0.3, H + 0.01, 0); t2.rotation.y = Math.PI; g.add(t2);
      bridge(g, m, L * 0.05, H, 0.7, 0.42, 0.46);
      bridge(g, m, L * 0.07, H + 0.42, 0.45, 0.3, 0.32);
      mast(g, m, L * 0.04, H + 0.72, 0.95, true);
      radarDish(g, m, L * 0.04, H + 1.7, 0, spin);
      funnel(g, m, -L * 0.12, H, 0.14, 0.5);
      add(g, box(0.34, 0.1, 0.14), m.metal, -L * 0.2, H + 0.06, 0.3);
      break;
    }
    case "Submarino": {
      B = 1.0; H = 0.1; D = 0.5; deckY = 0.62;
      const body = add(g, new THREE.CapsuleGeometry(0.46, L - 1.0, 8, 20), m.sub, 0, -0.1, 0);
      body.rotation.z = Math.PI / 2;
      add(g, box(1.3, 0.62, 0.42), m.sub, L * 0.1, 0.4, 0);
      add(g, box(0.5, 0.35, 0.4), m.sub, L * 0.1 + 0.5, 0.2, 0).rotation.z = -0.5;
      add(g, cyl(0.025, 0.025, 0.65, 6), m.metal, L * 0.1 - 0.15, 0.95, 0);
      add(g, cyl(0.02, 0.02, 0.5, 6), m.metal, L * 0.1 + 0.2, 0.9, 0);
      add(g, box(0.1, 0.07, 0.07), m.dark, L * 0.1 - 0.12, 1.28, 0);
      add(g, box(0.5, 0.03, 1.5), m.dark, L * 0.28, -0.05, 0);
      add(g, box(0.4, 0.03, 1.2), m.dark, -L * 0.42, -0.05, 0);
      add(g, box(0.4, 0.7, 0.03), m.dark, -L * 0.44, 0.1, 0);
      add(g, cyl(0.04, 0.04, 0.9, 6), m.metal, -L * 0.5, -0.1, 0).rotation.z = Math.PI / 2;
      mast(g, m, L * 0.1 + 0.4, 0.6, 0.45, true);
      break;
    }
    case "Destructor":
    default: {
      B = 0.98; H = 0.45; deckY = H;
      addHull(g, L, B, H, D, m);
      const t1 = turret(m, 0.72, 1, 0.7); t1.position.set(L * 0.28, H + 0.01, 0); g.add(t1);
      bridge(g, m, L * 0.02, H, 0.5, 0.3, 0.4);
      add(g, box(0.28, 0.2, 0.28), m.sup, L * 0.02, H + 0.4, 0);
      mast(g, m, L * 0.0, H + 0.6, 0.8, true);
      radarDish(g, m, L * 0.0, H + 1.42, 0, spin);
      funnel(g, m, -L * 0.17, H, 0.11, 0.4);
      add(g, box(0.45, 0.1, 0.14), m.metal, -L * 0.3, H + 0.08, 0);
      add(g, cyl(0.05, 0.05, 0.3, 6), m.dark, -L * 0.42, H + 0.08, 0.2).rotation.x = Math.PI / 2;
      add(g, cyl(0.05, 0.05, 0.3, 6), m.dark, -L * 0.42, H + 0.08, -0.2).rotation.x = Math.PI / 2;
      break;
    }
  }

  g.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return { group: g, L, B, deckY, spin };
}

/* =====================================================================
   EFECTOS
   ===================================================================== */

const C = {
  fireA: col("#ffd27a", 0.95), fireB: col("#e0390c", 0),
  fireball0: col("#fff0a0", 1), fireball1: col("#e8430a", 0),
  spark0: col("#fff1b0", 1), spark1: col("#ff7a1a", 0),
  smokeA: col("#2b2b2e", 0.55), smokeB: col("#8a8a90", 0),
  trail0: col("#e9e9ee", 0.5), trail1: col("#9aa0aa", 0),
  debris0: col("#1c1612", 1), debris1: col("#1c1612", 0),
  water0: col("#f2fbff", 0.95), water1: col("#8fcbe8", 0),
  foam0: col("#ffffff", 0.7), foam1: col("#dff3ff", 0),
  glow0: col("#ff8a2a", 0.30), glow1: col("#ff5a10", 0),
  bubble0: col("#e9f8ff", 0.7), bubble1: col("#bfe6f7", 0),
};

function flash(x, y, z, power) {
  let best = flashLights[0];
  for (const l of flashLights) if (l.intensity < best.intensity) best = l;
  best.position.set(x, y, z);
  best.intensity = power;
}

function addShake(a) {
  if (S.reduced) return;
  S.shake = Math.min(1.2, S.shake + a);
}

function ripple(x, z, r1, life, delay, color, alpha) {
  let r = ripples.find((q) => !q.active);
  if (!r) return;
  r.active = true;
  r.age = -delay;
  r.life = life;
  r.r1 = r1;
  r.alpha = alpha;
  r.x = x;
  r.z = z;
  r.mesh.material.color.set(color);
  r.mesh.visible = false;
}

function splash(x, y, z, k = 1) {
  const N_ = P.norm;
  for (let i = 0; i < 18 * k; i++) {
    const a = rand(0, 6.283), sp = rand(0.4, 1.9);
    N_.emit(x, y + 0.1, z, Math.cos(a) * sp, rand(5, 9.5), Math.sin(a) * sp, rand(0.9, 1.5), 0.34, 0.16, C.water0, C.water1, -14, 0.05);
  }
  for (let i = 0; i < 7; i++)
    N_.emit(x + rr(0.25), y, z + rr(0.25), rr(0.3), rand(2.5, 4.5), rr(0.3), rand(0.7, 1.1), 0.9, 2.0, C.foam0, C.foam1, -2, 1.2);
  for (let i = 0; i < 12; i++) {
    const a = rand(0, 6.283), sp = rand(2.2, 3.6);
    N_.emit(x, y + 0.06, z, Math.cos(a) * sp, rand(0.2, 0.8), Math.sin(a) * sp, rand(0.6, 1.0), 0.7, 1.5, C.foam0, C.foam1, 0, 2.4);
  }
  ripple(x, z, 3.8 * k, 1.6, 0, "#ffffff", 0.6);
  ripple(x, z, 5.4 * k, 2.1, 0.16, "#cfeeff", 0.4);
  ripple(x, z, 7.0 * k, 2.6, 0.34, "#cfeeff", 0.25);
  addShake(0.06 * k);
}

function explosion(x, y, z, k = 1) {
  flash(x, y + 0.6, z, 280 * k);
  const A = P.add;
  const N_ = P.norm;
  for (let i = 0; i < 7; i++)
    A.emit(x + rr(0.3), y + rr(0.2), z + rr(0.3), rr(1.5), rand(1, 3.5), rr(1.5), rand(0.45, 0.85), rand(1.4, 2.2) * k, rand(3, 4.6) * k, C.fireball0, C.fireball1, 0, 1.5);
  for (let i = 0; i < 34 * k; i++) {
    const a = rand(0, 6.283), sp = rand(3, 9);
    A.emit(x, y, z, Math.cos(a) * sp * 0.6, rand(4, 11), Math.sin(a) * sp * 0.6, rand(0.5, 1.2), 0.16, 0.05, C.spark0, C.spark1, -13, 0.3);
  }
  for (let i = 0; i < 12 * k; i++) {
    const a = rand(0, 6.283), sp = rand(1.5, 5);
    N_.emit(x, y, z, Math.cos(a) * sp, rand(3, 8), Math.sin(a) * sp, rand(0.9, 1.5), 0.28, 0.2, C.debris0, C.debris1, -14, 0.1);
  }
  for (let i = 0; i < 10 * k; i++)
    N_.emit(x + rr(0.3), y, z + rr(0.3), WIND.x * 0.5 + rr(1), rand(1.2, 3), WIND.z * 0.5 + rr(1), rand(2, 3.4), rand(1, 1.6), rand(3, 5.5), C.smokeA, C.smokeB, 0.25, 0.7);
  ripple(x, z, 6 * k, 1.3, 0, "#ffb060", 0.7);
  ripple(x, z, 8 * k, 1.9, 0.12, "#ffffff", 0.35);
  addShake(0.32 * k);
}

function bigSplash(x, y, z) {
  splash(x, y, z, 1.8);
  for (let i = 0; i < 24; i++)
    P.norm.emit(x + rr(1.2), y, z + rr(1.2), rr(1), rand(3, 7), rr(1), rand(1, 1.8), 1.2, 2.6, C.foam0, C.foam1, -3, 0.9);
  addShake(0.25);
}

function stepEmitter(e, dt) {
  const k = e.scale ? e.scale() : 1;
  if (k <= 0.02) return;
  let px, py, pz;
  if (e.parent) {
    _v.copy(e.local);
    e.parent.localToWorld(_v);
    px = _v.x; py = _v.y; pz = _v.z;
  } else {
    px = e.world.x; pz = e.world.z;
    py = waveH(px, pz, S.time) + (e.lift || 0.35);
  }
  const A = P.add;
  const N_ = P.norm;
  e.acc += dt * 20 * k;
  while (e.acc >= 1) {
    e.acc -= 1;
    A.emit(px + rr(0.2), py, pz + rr(0.2), rr(0.25) + WIND.x * 0.2, rand(1.2, 2.4), rr(0.25), rand(0.45, 0.9), rand(0.55, 0.85), rand(0.1, 0.25), C.fireA, C.fireB, 0, 0.6);
  }
  e.sacc += dt * 6 * k;
  while (e.sacc >= 1) {
    e.sacc -= 1;
    N_.emit(px + rr(0.2), py + 0.4, pz + rr(0.2), WIND.x + rr(0.2), rand(1.2, 2.2), WIND.z + rr(0.2), rand(2.4, 3.6), rand(0.5, 0.8), rand(2, 3.2), C.smokeA, C.smokeB, 0.1, 0.5);
  }
  e.gacc += dt;
  if (e.gacc > 0.1) {
    e.gacc = 0;
    A.emit(px, py + 0.2, pz, 0, 0, 0, 0.3, rand(2.0, 2.8), 2.0, C.glow0, C.glow1);
  }
  if (Math.random() < dt * 2.5 * k)
    A.emit(px, py + 0.3, pz, rr(0.8), rand(2, 4), rr(0.8), rand(0.8, 1.4), 0.1, 0.04, C.spark0, C.spark1, -2, 0.3);
}

/* =====================================================================
   PROYECTILES
   ===================================================================== */

function makeShell() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.7, 10), new THREE.MeshStandardMaterial({ color: "#4a4f55", metalness: 0.8, roughness: 0.35 }));
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.3, 10), new THREE.MeshStandardMaterial({ color: "#c98a2b", metalness: 0.7, roughness: 0.35 }));
  nose.position.y = -0.5; nose.rotation.z = Math.PI;
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 10, 8),
    new THREE.MeshBasicMaterial({ color: "#ffb05a", transparent: true, opacity: 0.9, toneMapped: false })
  );
  glow.position.y = 0.4;
  g.add(body, nose, glow);
  return g;
}

function launchShot(B, x, y, result, delay) {
  const start = S.time + delay;
  const end = start + FLIGHT;
  B.lastLand = Math.max(B.lastLand, end);
  const p = cellWorld(B, x, y);
  const side = B.id === "own" ? 1 : -1;
  const off = new THREE.Vector3(side * rand(10, 16), rand(52, 62), rand(-16, -8));
  const mesh = makeShell();
  mesh.visible = false;
  scene.add(mesh);
  projectiles.push({ B, x, y, result, start, end, target: new THREE.Vector3(p.x, 0.6, p.z), off, mesh });
}

function updateProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const q = projectiles[i];
    if (S.time < q.start) continue;
    const t = (S.time - q.start) / FLIGHT;
    if (t >= 1) {
      scene.remove(q.mesh);
      projectiles.splice(i, 1);
      impact(q.B, q.x, q.y, q.result);
      continue;
    }
    q.mesh.visible = true;
    const e = t * t;
    q.mesh.position.set(
      q.target.x + q.off.x * (1 - e),
      q.target.y + q.off.y * (1 - e),
      q.target.z + q.off.z * (1 - e)
    );
    _v.copy(q.off).multiplyScalar(-1).normalize();
    q.mesh.quaternion.setFromUnitVectors(_v2.set(0, -1, 0), _v);
    const pp = q.mesh.position;
    P.norm.emit(pp.x + rr(0.05), pp.y + 0.3, pp.z + rr(0.05), rr(0.2), rr(0.2), rr(0.2), 0.9, 0.3, 1.1, C.trail0, C.trail1, 0, 0.5);
    P.add.emit(pp.x, pp.y + 0.2, pp.z, rr(0.4), rr(0.4), rr(0.4), 0.35, 0.28, 0.08, C.spark0, C.spark1);
  }
}

/* =====================================================================
   NAVES DE BATALLA EN ESCENA
   ===================================================================== */

function shipYaw(cells, flip) {
  const vertical = cells.length > 1 && cells[1][0] === cells[0][0];
  let yaw = vertical ? -Math.PI / 2 : 0;
  if (flip) yaw += Math.PI;
  return yaw;
}

function createShip(B, key, name, cells, team, opts = {}) {
  const size = cells.length || SHIP_SIZES[name] || 3;
  const built = buildShip(name, size, team);
  const root = new THREE.Group();
  const tilt = new THREE.Group();
  tilt.add(built.group);
  root.add(tilt);

  let cx = 0, cz = 0;
  for (const [x, y] of cells) {
    const p = cellWorld(B, x, y);
    cx += p.x; cz += p.z;
  }
  cx /= cells.length; cz /= cells.length;
  const flip = opts.flip || false;
  const yaw = shipYaw(cells, flip);
  root.position.set(cx, 0, cz);
  root.rotation.y = yaw;

  const foam = makeFoamHalo(built.L * 1.35, built.B * 2.6, 0.5);
  root.add(foam);
  scene.add(root);

  const s = {
    key, name, size, team, B, cells, root, tilt, foam, L: built.L, Bw: built.B, deckY: built.deckY,
    spin: built.spin, cx, cz, yaw,
    floatY: name === "Submarino" ? -0.1 : 0,
    phase: Math.random() * 6.28,
    state: "float",
    sinkAt: 0, sinkT: 0, sinkSide: Math.random() < 0.5 ? 1 : -1,
    spawnT: opts.instant ? 1 : 0,
    revealAt: opts.revealAt || 0,
    fires: [],
    hits: new Set(),
    bubbleAcc: 0, smokeAcc: 0, splashed: false,
  };
  if (s.revealAt) root.visible = false;
  cells.forEach(([x, y]) => B.shipAt.set(x + "," + y, s));
  S.ships.set(key, s);
  return s;
}

function removeShip(s) {
  scene.remove(s.root);
  for (const f of s.fires) f.dead = true;
  s.B.shipAt.forEach((v, k) => {
    if (v === s) s.B.shipAt.delete(k);
  });
  S.ships.delete(s.key);
}

function localOf(s, wx, wz) {
  const dx = wx - s.cx;
  const dz = wz - s.cz;
  const c = Math.cos(s.yaw);
  const sn = Math.sin(s.yaw);
  return { x: dx * c - dz * sn, z: dx * sn + dz * c };
}

function addShipFire(s, x, y) {
  const key = x + "," + y;
  if (s.hits.has(key)) return;
  s.hits.add(key);
  const p = cellWorld(s.B, x, y);
  const l = localOf(s, p.x, p.z);
  const e = {
    parent: s.tilt,
    local: new THREE.Vector3(l.x, s.deckY + 0.25, l.z),
    acc: Math.random(), sacc: Math.random(), gacc: 0,
    scale: () => clamp(1 - s.sinkT * 1.5, 0, 1),
    dead: false,
  };
  emitters.push(e);
  s.fires.push(e);
  const mk = s.B.marks.get(key) || { objs: [] };
  mk.emitter = e;
  s.B.marks.set(key, mk);
  return e;
}

function updateShip(s, dt) {
  const t = S.time;
  if (s.revealAt && t < s.revealAt) return;
  if (s.revealAt && !s.root.visible && s.state !== "sunk") {
    s.root.visible = true;
  }
  if (s.state === "doomed" && t >= s.sinkAt) {
    s.state = "sinking";
    s.sinkT = 0;
  }
  if (s.state === "sunk") return;

  for (const sp of s.spin) sp.rotation.y += dt * 2.2;

  const cosY = Math.cos(s.yaw), sinY = Math.sin(s.yaw);
  const hx = cosY, hz = -sinY;
  const px = sinY, pz = cosY;
  const hl = s.L * 0.5, hb = s.Bw * 0.5;
  const hB = waveH(s.cx + hx * hl, s.cz + hz * hl, t);
  const hS = waveH(s.cx - hx * hl, s.cz - hz * hl, t);
  const hP = waveH(s.cx + px * hb, s.cz + pz * hb, t);
  const hQ = waveH(s.cx - px * hb, s.cz - pz * hb, t);
  const hC = (hB + hS + hP + hQ) / 4;

  let pitch = Math.atan2(hB - hS, s.L) + Math.sin(t * 0.7 + s.phase * 1.3) * 0.016;
  let roll = Math.atan2(hQ - hP, s.Bw) + Math.sin(t * 0.9 + s.phase) * 0.03;
  let y = hC * 0.95 + s.floatY;

  if (s.spawnT < 1) {
    s.spawnT = Math.min(1, s.spawnT + dt / 0.6);
    const e = 1 - smooth(s.spawnT);
    y += e * 3.2;
    if (s.spawnT >= 1 && !s.splashedIn) {
      s.splashedIn = true;
      splash(s.cx, hC, s.cz, 0.55);
    }
  }

  if (s.state === "sinking") {
    s.sinkT = Math.min(1, s.sinkT + dt / 6.5);
    const k = s.sinkT;
    roll += s.sinkSide * 0.95 * smooth(Math.min(1, k / 0.65));
    pitch += 0.33 * smooth(k);
    y -= (s.deckY + 1.9) * Math.pow(k, 1.7);
    s.bubbleAcc += dt * 26 * (1 - k * 0.5);
    while (s.bubbleAcc >= 1) {
      s.bubbleAcc -= 1;
      P.norm.emit(s.cx + rr(s.L * 0.3), hC + 0.08, s.cz + rr(s.L * 0.3), rr(0.3), rand(0.2, 0.7), rr(0.3), rand(0.8, 1.4), 0.35, 0.9, C.bubble0, C.bubble1, 0, 1);
    }
    s.smokeAcc += dt * 14 * (1 - k);
    while (s.smokeAcc >= 1) {
      s.smokeAcc -= 1;
      P.norm.emit(s.cx + rr(s.L * 0.25), hC + 0.8, s.cz + rr(s.L * 0.25), WIND.x + rr(0.3), rand(1.2, 2.4), WIND.z + rr(0.3), rand(2.6, 4), rand(0.8, 1.3), rand(3.2, 5), C.smokeA, C.smokeB, 0.1, 0.5);
    }
    if (k > 0.62 && !s.splashed) {
      s.splashed = true;
      bigSplash(s.cx, hC, s.cz);
    }
    if (k >= 1) finishSink(s);
  }

  s.tilt.position.y = y;
  s.tilt.rotation.set(0, 0, 0);
  s.tilt.rotation.z = pitch;
  s.tilt.rotation.x = roll;
  s.foam.position.y = hC + 0.06;
  s.foam.material.opacity = 0.5 * (1 - (s.state === "sinking" ? s.sinkT : 0));
  s.root.updateMatrixWorld(true);
}

function finishSink(s) {
  s.state = "sunk";
  s.root.visible = false;
  for (const f of s.fires) f.dead = true;
  addWreckMarkers(s);
}

function addWreckMarkers(s) {
  const B = s.B;
  for (const [x, y] of s.cells) {
    const key = x + "," + y;
    const mk = B.marks.get(key) || { objs: [] };
    const p = cellWorld(B, x, y);
    const oil = new THREE.Mesh(
      new THREE.PlaneGeometry(CELL * 1.7, CELL * 1.7),
      new THREE.MeshBasicMaterial({
        map: T.oil, transparent: true, depthWrite: false, opacity: 0.9,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      })
    );
    oil.rotation.x = -Math.PI / 2;
    oil.rotation.z = Math.random() * 6;
    oil.renderOrder = 2;
    oil.position.set(p.x, 0.1, p.z);
    scene.add(oil);
    floaters.push({ obj: oil, x: p.x, z: p.z, ph: 0, amp: 0.9, tilt: 0, yOff: 0.07, flat: true, board: B });
    mk.objs.push(oil);
    B.marks.set(key, mk);
  }
  const buoy = makeBuoy(mulberry32(s.cells.length * 31 + s.cx));
  buoy.scale.setScalar(0.8);
  scene.add(buoy);
  floaters.push({ obj: buoy, x: s.cx, z: s.cz, ph: Math.random() * 6, amp: 1, tilt: 1, board: B });
  const k0 = s.cells[0][0] + "," + s.cells[0][1];
  const mk0 = B.marks.get(k0) || { objs: [] };
  mk0.objs.push(buoy);
  B.marks.set(k0, mk0);
}

/* =====================================================================
   MARCAS PERSISTENTES SOBRE EL TABLERO
   ===================================================================== */

function clearCell(B, key, keepOil = false) {
  const mk = B.marks.get(key);
  if (!mk) return;
  if (mk.emitter) mk.emitter.dead = true;
  mk.emitter = null;
  if (!keepOil) {
    for (const o of mk.objs) {
      scene.remove(o);
      const i = floaters.findIndex((f) => f.obj === o);
      if (i >= 0) floaters.splice(i, 1);
    }
    mk.objs = [];
  }
}

function applyCell(B, x, y, state) {
  const key = x + "," + y;
  const prev = B.shown[y][x];
  B.shown[y][x] = state;
  if (state === prev) return;
  const p = cellWorld(B, x, y);

  if (state === "miss") {
    clearCell(B, key);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.44, 0.6, 32),
      new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 2;
    ring.position.set(p.x, 0.1, p.z);
    scene.add(ring);
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.22, 20),
      new THREE.MeshBasicMaterial({ color: "#dff3ff", transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
    );
    dot.rotation.x = -Math.PI / 2;
    dot.renderOrder = 2;
    dot.position.set(p.x, 0.1, p.z);
    scene.add(dot);
    for (const o of [ring, dot]) floaters.push({ obj: o, x: p.x, z: p.z, ph: x + y, amp: 0.95, tilt: 0, yOff: 0.08, flat: true, board: B });
    B.marks.set(key, { objs: [ring, dot] });
  } else if (state === "hit") {
    const ship = B.shipAt.get(key);
    if (B.id === "own" && ship) {
      addShipFire(ship, x, y);
    } else {
      clearCell(B, key);
      const deb = new THREE.Group();
      const wood = new THREE.MeshStandardMaterial({ color: "#2a2018", roughness: 1 });
      for (let i = 0; i < 3; i++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.7 + Math.random() * 0.5, 0.1, 0.18), wood);
        b.position.set(rr(0.4), 0.05, rr(0.4));
        b.rotation.y = rand(0, 3);
        b.castShadow = true;
        deb.add(b);
      }
      scene.add(deb);
      floaters.push({ obj: deb, x: p.x, z: p.z, ph: x * 3 + y, amp: 1, tilt: 1, board: B });
      const e = { parent: null, world: { x: p.x, z: p.z }, lift: 0.3, acc: Math.random(), sacc: Math.random(), gacc: 0, dead: false };
      emitters.push(e);
      B.marks.set(key, { objs: [deb], emitter: e });
    }
  } else if (state === "sunk") {
    const mk = B.marks.get(key);
    if (mk && B.id === "enemy") {
      if (mk.emitter) mk.emitter.dead = true;
      mk.emitter = null;
      for (const o of mk.objs) {
        scene.remove(o);
        const i = floaters.findIndex((f) => f.obj === o);
        if (i >= 0) floaters.splice(i, 1);
      }
      mk.objs = [];
    }
  }
}

function impact(B, x, y, result) {
  const p = cellWorld(B, x, y);
  if (result === "miss") {
    splash(p.x, waveH(p.x, p.z, S.time), p.z, 1);
  } else {
    const ship = B.id === "own" ? B.shipAt.get(x + "," + y) : null;
    const yy = ship ? ship.deckY + waveH(p.x, p.z, S.time) : waveH(p.x, p.z, S.time) + 0.4;
    explosion(p.x, yy, p.z, result === "sunk" ? 1.5 : 1);
  }
  applyCell(B, x, y, result === "sunk" ? "sunk" : result);
}

/* =====================================================================
   SINCRONIZACIÓN CON LA VISTA DEL JUEGO
   ===================================================================== */

function resetWorldState() {
  for (const s of [...S.ships.values()]) removeShip(s);
  for (const id of ["own", "enemy"]) {
    const B = boardsState[id];
    B.marks.forEach((mk, key) => clearCell(B, key));
    B.marks.clear();
    B.shipAt.clear();
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        B.req[y][x] = null;
        B.shown[y][x] = null;
      }
    B.lastLand = 0;
  }
  for (const q of projectiles) scene.remove(q.mesh);
  projectiles.length = 0;
  timers.length = 0;
  for (const e of emitters) e.dead = true;
  S.enemySunk = new Set();
}

function later(delay, fn) {
  timers.push({ at: S.time + delay, fn });
}

function syncOwnShips(view) {
  const B = boardsState.own;
  const present = new Set();
  for (const sh of view.own || []) {
    const key = "own:" + sh.idx;
    present.add(key);
    const sig = JSON.stringify(sh.cells);
    const cur = S.ships.get(key);
    if (cur && cur.sig === sig) continue;
    if (cur) removeShip(cur);
    const s = createShip(B, key, sh.name, sh.cells, "own", { flip: sh.idx % 2 === 1, instant: S.firstSync });
    s.sig = sig;
    s.idx = sh.idx;
  }
  for (const [key, s] of [...S.ships]) {
    if (s.team === "own" && !present.has(key)) removeShip(s);
  }
}

function syncMarks(id, grid, view) {
  const B = boardsState[id];
  if (!grid) return;
  const fresh = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const cur = (grid[y] && grid[y][x]) || null;
      const prev = B.req[y][x];
      if (cur === prev) continue;
      B.req[y][x] = cur;
      if (prev === null && cur !== null) fresh.push({ x, y, cur });
      else if (prev === "hit" && cur === "sunk") {
        later(Math.max(0, B.lastLand - S.time) + 0.4, () => applyCell(B, x, y, "sunk"));
      } else if (cur === null) {
        clearCell(B, x + "," + y);
        B.shown[y][x] = null;
      }
    }
  }
  const instant = S.firstSync || fresh.length > 2;
  let d = 0;
  for (const f of fresh) {
    if (instant) applyCell(B, f.x, f.y, f.cur === "sunk" ? "sunk" : f.cur);
    else {
      launchShot(B, f.x, f.y, f.cur, d);
      d += 0.55;
    }
  }
}

function syncSinks(view) {
  const Bo = boardsState.own;
  for (const sh of view.own || []) {
    const s = S.ships.get("own:" + sh.idx);
    if (!s || !sh.dead) continue;
    if (s.state === "float") {
      if (S.firstSync) {
        s.state = "sunk";
        s.root.visible = false;
        addWreckMarkers(s);
        for (const f of s.fires) f.dead = true;
      } else {
        s.state = "doomed";
        s.sinkAt = Math.max(S.time, Bo.lastLand) + 0.5;
      }
    }
  }
  const Be = boardsState.enemy;
  for (const sh of view.sunkEnemy || []) {
    if (!sh.cells || !sh.cells.length || S.enemySunk.has(sh.name)) continue;
    S.enemySunk.add(sh.name);
    const idx = Object.keys(SHIP_SIZES).indexOf(sh.name);
    const s = createShip(Be, "enemy:" + sh.name, sh.name, sh.cells, "enemy", { flip: idx % 2 === 0, instant: true });
    if (S.firstSync) {
      s.state = "sunk";
      s.root.visible = false;
      addWreckMarkers(s);
    } else {
      s.state = "doomed";
      s.sinkAt = Math.max(S.time, Be.lastLand) + 0.5;
      s.revealAt = Math.max(S.time, Be.lastLand) + 0.15;
      s.root.visible = false;
    }
  }
}

function syncPreview(view) {
  const B = boardsState.own;
  for (const m of B.previewMarkers) m.visible = false;
  if (!view.preview || !view.placing) return;
  const colHex = view.preview.ok ? "#58e08a" : "#ff5a4a";
  view.preview.cells.forEach(([x, y], i) => {
    if (x < 0 || y < 0 || x >= N || y >= N || i >= B.previewMarkers.length) return;
    placeMarker(B, B.previewMarkers[i], x, y, colHex, 0.6);
  });
}

function autoCamera(view) {
  let which = "both";
  if (view.phase === "setup") which = "own";
  else if (view.phase === "battle") which = view.myTurn ? "enemy" : "own";
  const key = view.phase + ":" + which;
  if (key === S.autoKey) return;
  const first = S.autoKey === "";
  S.autoKey = key;
  if (!S.autoCam) return;
  if (first) {
    if (which !== "own") focusCamera(which, true, true);
    return;
  }
  focusCamera(which, which === "both");
}

function update(view) {
  if (!started || !view) return;
  if (view.gameId !== S.gameId) {
    resetWorldState();
    S.gameId = view.gameId;
    S.firstSync = true;
    S.autoKey = "";
  }
  S.view = view;
  syncOwnShips(view);
  syncMarks("own", view.incoming, view);
  syncMarks("enemy", view.attack, view);
  syncSinks(view);
  syncPreview(view);
  autoCamera(view);
  S.firstSync = false;
  updateCursor();
}

/* =====================================================================
   CÁMARA, CONTROLES Y PUNTERO
   ===================================================================== */

function viewDistanceFactor(which) {
  const a = S.visAspect || camera.aspect;
  if (which === "both") return Math.max(1, 1.45 / a);
  return Math.max(1, 0.95 / a);
}

function focusPose(which) {
  const k = viewDistanceFactor(which);
  if (which === "both") return { t: new THREE.Vector3(0, 0, 3), off: new THREE.Vector3(0, 40 * k, 50 * k) };
  const x = BOARD_DEF[which].x;
  return { t: new THREE.Vector3(x, 0, 3), off: new THREE.Vector3(0, 24 * k, 28 * k) };
}

function focusCamera(which, preset = true, instant = false) {
  S.lastWhich = which;
  const pose = focusPose(which);
  const toT = pose.t;
  let off;
  if (preset) off = pose.off;
  else {
    off = camera.position.clone().sub(controls.target);
    const len = off.length();
    if (len > 60) off = pose.off;
  }
  const toP = toT.clone().add(off);
  if (instant) {
    controls.target.copy(toT);
    camera.position.copy(toP);
    controls.update();
    return;
  }
  camTween = {
    t0: S.time,
    dur: 1.3,
    fromT: controls.target.clone(),
    fromP: camera.position.clone(),
    toT,
    toP,
  };
}

function clampCamera() {
  const t = controls.target;
  const cx = clamp(t.x, -36, 36);
  const cz = clamp(t.z, -24, 24);
  const dx = cx - t.x;
  const dz = cz - t.z;
  if (dx || dz) {
    t.x += dx; t.z += dz;
    camera.position.x += dx; camera.position.z += dz;
  }
  t.y = clamp(t.y, 0, 3);
  const minY = waveH(camera.position.x, camera.position.z, S.time) + 1.4;
  if (camera.position.y < minY) camera.position.y = minY;
}

function pick(cx, cy) {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.ray.intersectPlane(PLANE_Y, _v2.set(0, 0, 0));
  if (!hit) return null;
  for (const id of ["own", "enemy"]) {
    const B = boardsState[id];
    const lx = hit.x - B.ox + HALF;
    const lz = hit.z - B.oz + HALF;
    const x = Math.floor(lx / CELL);
    const y = Math.floor(lz / CELL);
    if (x >= 0 && x < N && y >= 0 && y < N) return { board: id, x, y };
  }
  return null;
}

function setHover(c) {
  const same = (!c && !hoverCell) || (c && hoverCell && c.board === hoverCell.board && c.x === hoverCell.x && c.y === hoverCell.y);
  if (same) return;
  const prev = hoverCell;
  hoverCell = c;
  const placing = !!(S.view && S.view.placing);
  if (prev && prev.board === "own" && (!c || c.board !== "own") && placing) handlers.hover("own", null, null);
  if (c && c.board === "own" && placing) handlers.hover("own", c.x, c.y);
  updateCursor();
}

function updateCursor() {
  if (!canvas) return;
  const v = S.view;
  let cur = "grab";
  if (hoverCell && v) {
    if (hoverCell.board === "enemy" && v.canFire && !(v.attack[hoverCell.y] && v.attack[hoverCell.y][hoverCell.x])) cur = "crosshair";
    else if (hoverCell.board === "own" && v.placing) cur = "pointer";
  }
  canvas.style.cursor = cur;
}

function updateHoverMarkers(t) {
  const v = S.view;
  for (const id of ["own", "enemy"]) boardsState[id].hoverMarker.visible = false;
  if (hoverCell && v) {
    const B = boardsState[hoverCell.board];
    if (hoverCell.board === "enemy") {
      const open = !(v.attack[hoverCell.y] && v.attack[hoverCell.y][hoverCell.x]);
      if (v.canFire && open) placeMarker(B, B.hoverMarker, hoverCell.x, hoverCell.y, "#ffd35a");
      else if (open) placeMarker(B, B.hoverMarker, hoverCell.x, hoverCell.y, "#8a8f98");
    } else if (hoverCell.board === "own" && !v.placing) {
      placeMarker(B, B.hoverMarker, hoverCell.x, hoverCell.y, "#8fdcff");
    }
  }
  const pulse = 1 + Math.sin(t * 6) * 0.05;
  for (const id of ["own", "enemy"]) {
    const B = boardsState[id];
    for (const m of [B.hoverMarker, ...B.previewMarkers]) {
      if (!m.visible) continue;
      m.scale.setScalar(pulse);
      m.material.opacity = 0.75 + Math.sin(t * 6) * 0.2;
    }
  }
}

function bindPointer() {
  canvas.addEventListener("pointermove", (e) => {
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.has = true; ptr.dirty = true;
  });
  canvas.addEventListener("pointerleave", () => {
    ptr.has = false; ptr.dirty = true;
  });
  canvas.addEventListener("pointerdown", (e) => {
    pointerDown = { x: e.clientX, y: e.clientY, t: performance.now() };
    camTween = null;
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.has = true; ptr.dirty = true;
  });
  canvas.addEventListener("pointerup", (e) => {
    if (pointerDown) {
      const moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
      const dt = performance.now() - pointerDown.t;
      if (moved < 8 && dt < 600) {
        const c = pick(e.clientX, e.clientY);
        if (c) handlers.click(c.board, c.x, c.y);
      }
    }
    pointerDown = null;
    if (e.pointerType === "touch") {
      ptr.has = false; ptr.dirty = true;
    }
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
}

/* =====================================================================
   BUCLE PRINCIPAL
   ===================================================================== */

function frame(now) {
  requestAnimationFrame(frame);
  if (S.paused) {
    lastNow = now;
    return;
  }
  const dt = Math.min(0.05, (now - lastNow) / 1000 || 0.016);
  lastNow = now;
  S.time += dt;
  const t = S.time;
  U.uTime.value = t;

  if (Math.abs(S.atmoM - S.atmoTarget) > 0.001) {
    S.atmoM += clamp(S.atmoTarget - S.atmoM, -dt * 0.6, dt * 0.6);
    applyAtmosphere(S.atmoM);
  }

  for (let i = timers.length - 1; i >= 0; i--) {
    if (t >= timers[i].at) {
      const fn = timers[i].fn;
      timers.splice(i, 1);
      fn();
    }
  }

  if (camTween) {
    const k = easeInOut((t - camTween.t0) / camTween.dur);
    controls.target.lerpVectors(camTween.fromT, camTween.toT, k);
    camera.position.lerpVectors(camTween.fromP, camTween.toP, k);
    if (k >= 1) camTween = null;
  }
  controls.update();
  clampCamera();

  if (ptr.dirty) {
    ptr.dirty = false;
    setHover(ptr.has ? pick(ptr.x, ptr.y) : null);
  }

  skyMesh.position.copy(camera.position);

  updateProjectiles(dt);
  for (const s of S.ships.values()) updateShip(s, dt);
  updateAmbientVessels(dt, t);

  for (const f of floaters) {
    if (f.orbitR != null) {
      const ang = f.angle0 + t * f.driftSpeed;
      f.x = f.centerX + Math.cos(ang) * f.orbitR;
      f.z = f.centerZ + Math.sin(ang) * f.orbitR;
      const tx = -Math.sin(ang) * Math.sign(f.driftSpeed || 1);
      const tz = Math.cos(ang) * Math.sign(f.driftSpeed || 1);
      f.heading = -Math.atan2(tz, tx);
    }
    const h = waveH(f.x, f.z, t);
    if (f.flat) {
      f.obj.position.y = h + (f.yOff || 0.08);
    } else {
      f.obj.position.set(f.x, h * f.amp, f.z);
      if (f.heading != null) f.obj.rotation.y = f.heading;
      if (f.tilt) {
        f.obj.rotation.z = Math.atan2(waveH(f.x + 0.5, f.z, t) - waveH(f.x - 0.5, f.z, t), 1) * 0.7 * f.tilt;
        f.obj.rotation.x = -Math.atan2(waveH(f.x, f.z + 0.5, t) - waveH(f.x, f.z - 0.5, t), 1) * 0.7 * f.tilt;
      }
    }
  }
  const blink = 0.5 + 0.5 * Math.sin(t * 3);
  for (const m of blinkers) m.emissiveIntensity = 0.4 + blink * 2.2;

  updateSpray(dt, t);

  for (const c of clouds) {
    c.s.position.x += dt * c.speed * 1.5;
    if (c.s.position.x > 1000) c.s.position.x = -1000;
  }

  for (let i = emitters.length - 1; i >= 0; i--) {
    const e = emitters[i];
    if (e.dead) {
      emitters.splice(i, 1);
      continue;
    }
    stepEmitter(e, dt);
  }

  for (const r of ripples) {
    if (!r.active) continue;
    r.age += dt;
    if (r.age < 0) continue;
    const k = r.age / r.life;
    if (k >= 1) {
      r.active = false;
      r.mesh.visible = false;
      continue;
    }
    r.mesh.visible = true;
    const sc = lerp(0.3, r.r1, 1 - Math.pow(1 - k, 2));
    r.mesh.scale.set(sc, sc, 1);
    r.mesh.position.set(r.x, waveH(r.x, r.z, t) + 0.1, r.z);
    r.mesh.material.opacity = r.alpha * (1 - k) * (1 - k);
  }

  for (const l of flashLights) l.intensity *= Math.exp(-dt * 7);
  for (const l of flashLights) if (l.intensity < 0.5) l.intensity = 0;

  updateHoverMarkers(t);
  P.add.update(dt);
  P.norm.update(dt);

  let sx = 0, sy = 0, sz = 0;
  if (S.shake > 0.002) {
    const a = S.shake * 0.5;
    sx = rr(a); sy = rr(a); sz = rr(a);
    camera.position.x += sx; camera.position.y += sy; camera.position.z += sz;
    S.shake *= Math.exp(-dt * 5);
  }
  renderer.render(scene, camera);
  if (sx || sy || sz) {
    camera.position.x -= sx; camera.position.y -= sy; camera.position.z -= sz;
  }

  if (dt > 0.034) slowFrames++;
  else slowFrames = Math.max(0, slowFrames - 1);
  if (slowFrames > 90 && pixelRatio > 0.8) {
    pixelRatio = Math.max(0.75, pixelRatio - 0.25);
    renderer.setPixelRatio(pixelRatio);
    resize();
    slowFrames = 0;
    if (pixelRatio <= 1 && sunLight.castShadow) sunLight.castShadow = false;
  }

  if (!frame.shown) {
    frame.shown = true;
    document.documentElement.classList.add("scene3d-ready");
    const ld = document.getElementById("loading3d");
    if (ld) ld.classList.add("done");
  }
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const I = S.insets;
  const vw = Math.max(120, w - I.left - I.right);
  const vh = Math.max(120, h - I.top - I.bottom);
  S.visAspect = vw / vh;
  if (I.top || I.bottom || I.left || I.right) {
    camera.setViewOffset(w, h, (I.right - I.left) / 2, (I.bottom - I.top) / 2, w, h);
  } else {
    camera.clearViewOffset();
  }
  camera.updateProjectionMatrix();
  uScale.value = renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
}

/* =====================================================================
   ARRANQUE
   ===================================================================== */

function bindCamBar() {
  const bar = document.getElementById("camBar");
  if (!bar) return;
  bar.querySelectorAll("button[data-cam]").forEach((b) => {
    b.addEventListener("click", () => {
      const v = b.dataset.cam;
      if (v === "auto") {
        S.autoCam = !S.autoCam;
        b.setAttribute("aria-pressed", String(S.autoCam));
        try { localStorage.setItem("bn_autocam", S.autoCam ? "1" : "0"); } catch (e) {}
      } else focusCamera(v, true);
    });
  });
  const auto = bar.querySelector('button[data-cam="auto"]');
  if (auto) auto.setAttribute("aria-pressed", String(S.autoCam));
}

function init() {
  canvas = document.getElementById("scene3d");
  if (!canvas) throw new Error("No existe #scene3d");

  const coarse = matchMedia("(pointer: coarse)").matches;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  S.lowPower = coarse || (navigator.hardwareConcurrency || 8) <= 4;
  U.uLow.value = S.lowPower ? 1 : 0;
  S.reduced = reduced;
  try { S.autoCam = localStorage.getItem("bn_autocam") !== "0"; } catch (e) {}

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  pixelRatio = Math.min(window.devicePixelRatio || 1, S.lowPower ? 1.5 : 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xbfdcf0, 0.0011);

  camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 1, 6000);
  raycaster = new THREE.Raycaster();

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 10;
  controls.maxDistance = 130;
  controls.minPolarAngle = 0.2;
  controls.maxPolarAngle = 1.38;
  controls.screenSpacePanning = false;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.8;
  controls.panSpeed = 0.8;

  makeTextures();
  makeSky();
  makeLights();
  makeOcean();
  makeClouds();
  makeSpray();
  makeWorldDecor();

  P.norm = new Particles(S.lowPower ? 2400 : 4000, false, T.soft, uScale);
  P.add = new Particles(S.lowPower ? 2000 : 3200, true, T.soft, uScale);
  scene.add(P.norm.mesh, P.add.mesh);

  for (let i = 0; i < 48; i++) {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(0.86, 1.0, 56),
      new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.visible = false;
    m.renderOrder = 6;
    scene.add(m);
    ripples.push({ mesh: m, active: false, age: 0, life: 1, r1: 3, alpha: 0.5, x: 0, z: 0 });
  }

  boardsState.own = makeBoard("own");
  boardsState.enemy = makeBoard("enemy");
  S.enemySunk = new Set();

  const dark = document.documentElement.dataset.theme !== "light";
  S.atmoM = S.atmoTarget = dark ? 1 : 0;
  applyAtmosphere(S.atmoM);

  resize();
  window.addEventListener("resize", resize);
  focusCamera("own", true, true);
  bindPointer();
  bindCamBar();

  if (document.fonts && document.fonts.ready)
    document.fonts.ready.then(() => {
      drawGridTexture(boardsState.own);
      drawGridTexture(boardsState.enemy);
    });

  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  started = true;
  lastNow = performance.now();
  requestAnimationFrame(frame);
}

const Scene3D = {
  ready: false,
  update,
  setHandlers(h) {
    handlers = Object.assign({ hover() {}, click() {} }, h);
  },
  setTheme(t) {
    S.atmoTarget = t === "light" ? 0 : 1;
  },
  focus(which) {
    if (started) focusCamera(which, true);
  },
  setAutoCam(v) {
    S.autoCam = !!v;
  },
  setPaused(v) {
    S.paused = !!v;
  },
  setInsets(top, bottom, left, right) {
    const I = S.insets;
    const n = { top: top | 0, bottom: bottom | 0, left: left | 0, right: right | 0 };
    const changed = Object.keys(n).some((k) => Math.abs(n[k] - I[k]) >= 6);
    if (!changed) return;
    Object.assign(I, n);
    if (!started) return;
    resize();
    if (S.autoCam && S.lastWhich) focusCamera(S.lastWhich, true);
  },
};
window.Scene3D = Scene3D;

try {
  init();
  Scene3D.ready = true;
  document.documentElement.classList.add("mode3d");
} catch (err) {
  console.error("[Scene3D] No se pudo iniciar el modo 3D, se usa el tablero 2D:", err);
  document.documentElement.classList.remove("mode3d");
}