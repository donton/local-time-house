// Opt-in Firewatch-inspired atmospheric indie 3D style (?style=firewatch):
// Zero external assets — layered GLSL sky dome with sun disc & stars, 360° atmospheric Catskills ridge rings,
// warm-vs-cool stylized lighting, matte painted-wood palette, crisp tiered pine & autumn canopies,
// drifting golden dust motes / dusk fireflies, and cozy glowing window interiors at 60 FPS.
import * as THREE from 'three';
import { FT, LV, LITE } from '../config/constants.js';
import { RT, state, smoke, markShadows, wake } from '../core/state.js';
import { MATS, exteriorLightsOnly } from '../core/materials.js';
import { G } from '../house/site-and-floors.js';
import { hemi, sun, fill } from '../house/lighting.js';
import { LAND, TREES, decid, pines, trunks, canopies, twigs, cones, groundMat, clearMat, PLANTS, BOLLARD_HALOS } from '../landscape/terrain-and-trees.js';
import { PATIO } from '../landscape/outdoor-living.js';
import { renderer, scene } from '../core/renderer.js';

function makeRng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function makeCanvasTex(px, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  draw(c.getContext('2d'), px);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function lerpColor(out, a, b, t) {
  return out.setHex(a).lerp(new THREE.Color(b), Math.max(0, Math.min(1, t)));
}

// Compute time-of-day atmospheric palette inspired by Campo Santo / Olly Moss
const _tmpA = new THREE.Color();
const _tmpB = new THREE.Color();

function getMoodPalette(season, sunHour, night) {
  if (night) {
    return {
      horizon: new THREE.Color(0x2d3556),
      low: new THREE.Color(0x1f2847),
      mid: new THREE.Color(0x141d38),
      zenith: new THREE.Color(0x0b1228),
      fog: new THREE.Color(0x1c2542),
      fogDensity: 0.0036,
      sunCol: new THREE.Color(0x9fb8e8),
      sunDisc: new THREE.Color(0xfff2dc),
      sunI: 0.25,
      hemiSky: new THREE.Color(0x4b5c8a),
      hemiGround: new THREE.Color(0x1e1d2e),
      hemiI: 0.58,
      fillCol: new THREE.Color(0x526996),
      fillI: 0.22,
      exposure: 1.14,
      stars: 1.0,
      ridgeCols: [0x141c32, 0x1a243e, 0x222c4a, 0x293354],
      glowScale: 1.0,
      moteCol: new THREE.Color(0xffbe5c),
      moteOpacity: 0.85,
    };
  }

  // Normalized daylight factor: 0 = sunrise/sunset (6.5 / 18.0), 1 = noon (12.5)
  const goldenFactor = Math.max(
    0,
    Math.min(1, 1 - Math.abs(sunHour - 12.4) / 5.4)
  );
  // Warm twilight boost near 6-8 AM and 15.5-19.5 PM
  const duskT = Math.pow(1 - goldenFactor, 1.45);
  const isWinter = season === 'winter';
  const isSpring = season === 'spring';

  // Midday sky stops (crisp dusty Catskills blue sky, clean cool-warm balance)
  const noonHoriz = isWinter ? 0xeef1f5 : isSpring ? 0xdeebd8 : 0xe9e6db;
  const noonLow   = isWinter ? 0xd2dce8 : isSpring ? 0xb9d7e0 : 0xc5d6de;
  const noonMid   = isWinter ? 0x8ea9c7 : isSpring ? 0x73a5c4 : 0x729ab8;
  const noonZen   = isWinter ? 0x567396 : isSpring ? 0x426f94 : 0x40658a;

  // Late-afternoon golden hour stops (soft amber-apricot horizon fading into cool slate-blue sky, NOT wildfire orange)
  const goldHoriz = isWinter ? 0xebd3cb : 0xefd3b3;
  const goldLow   = isWinter ? 0xc7bed0 : 0xcfaec0;
  const goldMid   = isWinter ? 0x7d88ad : 0x7888a8;
  const goldZen   = isWinter ? 0x3b486b : 0x364a6c;

  const horizon = lerpColor(new THREE.Color(), noonHoriz, goldHoriz, duskT);
  const low     = lerpColor(new THREE.Color(), noonLow, goldLow, duskT);
  const mid     = lerpColor(new THREE.Color(), noonMid, goldMid, duskT);
  const zenith  = lerpColor(new THREE.Color(), noonZen, goldZen, duskT);

  const fog = horizon.clone().lerp(low, 0.45);
  const sunCol = lerpColor(new THREE.Color(), 0xfff3dc, 0xffd19c, duskT);
  const hemiSky = lerpColor(new THREE.Color(), isWinter ? 0xdbe6f4 : 0xeef0eb, 0xf2dfcf, duskT);
  // Crisp cool blue-slate shadow bounce contrasting gentle warm sunlight
  const hemiGround = lerpColor(new THREE.Color(), isWinter ? 0x6f84a8 : 0x637282, 0x555d7a, duskT);

  // Ridge atmospheric layers (cool slate-teal -> dusty blue-violet -> soft pale mist)
  const rBase = isWinter
    ? [0x3c4d6b, 0x576687, 0x7b7e9c, 0xa89db2]
    : [0x34465a, 0x4e5f7c, 0x787e9b, 0xb8aeb8];
  const rNoon = isWinter
    ? [0x4c607c, 0x6c809c, 0x93a3ba, 0xbec7d4]
    : [0x385266, 0x547087, 0x8498ad, 0xc3ccd4];
  const ridgeCols = rNoon.map((c, i) =>
    _tmpA.setHex(c).lerp(_tmpB.setHex(rBase[i]), duskT).getHex()
  );

  return {
    horizon,
    low,
    mid,
    zenith,
    fog,
    fogDensity: 0.0022 + duskT * 0.0005,
    sunCol,
    sunDisc: lerpColor(new THREE.Color(), 0xfffaf0, 0xfff0cc, duskT),
    sunI: 2.45 - duskT * 0.25,
    hemiSky,
    hemiGround,
    hemiI: 1.30 - duskT * 0.10,
    fillCol: lerpColor(new THREE.Color(), 0x92b4db, 0x8c9bc4, duskT),
    fillI: 0.78,
    exposure: 1.08 + duskT * 0.04,
    stars: Math.max(0, (duskT - 0.65) / 0.35) * 0.45,
    ridgeCols,
    glowScale: 0.35 + duskT * 0.55,
    moteCol: lerpColor(new THREE.Color(), 0xfff2cc, 0xffd584, duskT),
    moteOpacity: 0.14 + duskT * 0.28,
  };
}

/* =====================================================================
   1. LAYERED GLSL FIREWATCH SKY DOME (WITH SUN DISC & STARS)
   ===================================================================== */
function buildSkyDome() {
  const skyGeo = new THREE.SphereGeometry(520, 40, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uHorizon: { value: new THREE.Color(0xf8b15f) },
      uLow:     { value: new THREE.Color(0xe97d56) },
      uMid:     { value: new THREE.Color(0x94526d) },
      uZenith:  { value: new THREE.Color(0x3d3358) },
      uSunDir:  { value: new THREE.Vector3(-0.6, 0.22, 0.7).normalize() },
      uSunCol:  { value: new THREE.Color(0xffe19c) },
      uStars:   { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHorizon;
      uniform vec3 uLow;
      uniform vec3 uMid;
      uniform vec3 uZenith;
      uniform vec3 uSunDir;
      uniform vec3 uSunCol;
      uniform float uStars;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y * 0.95 + 0.03, 0.0, 1.0);

        vec3 col = mix(uHorizon, uLow, smoothstep(0.0, 0.16, h));
        col = mix(col, uMid, smoothstep(0.12, 0.44, h));
        col = mix(col, uZenith, smoothstep(0.38, 0.88, h));

        // Soft glowing sun disc + warm horizon atmospheric halo
        float sunDot = max(0.0, dot(d, normalize(uSunDir)));
        float halo = pow(sunDot, 7.0) * 0.34 + pow(sunDot, 42.0) * 0.38;
        float disc = smoothstep(0.9968, 0.9985, sunDot);
        col += uSunCol * (halo * smoothstep(-0.08, 0.08, d.y));
        col = mix(col, uSunCol * 1.15, disc * smoothstep(-0.04, 0.02, d.y));

        // Subtle crisp starfield at dusk / night
        if (uStars > 0.01 && d.y > 0.04) {
          vec2 uv = floor(vec2(atan(d.z, d.x) * 90.0, asin(clamp(d.y, -1.0, 1.0)) * 90.0));
          float n = hash21(uv);
          float s = smoothstep(0.9945, 0.9992, n) * uStars * smoothstep(0.04, 0.32, d.y);
          col += vec3(0.96, 0.92, 0.84) * s * 0.95;
        }

        // Tiny dither to eliminate gradient banding
        col += (hash21(gl_FragCoord.xy) - 0.5) * 0.006;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(skyGeo, skyMat);
  dome.name = 'firewatchSkyDome';
  dome.frustumCulled = false;
  scene.add(dome);
  return { dome, skyMat };
}

/* =====================================================================
   2. CONCENTRIC 360° CATSKILLS RIDGE RINGS (FIREWATCH SILHOUETTES)
   ===================================================================== */
function buildRidgeRings() {
  // Hide classic single flat distant ridge mesh so layered rings shine
  for (const ch of LAND.children) {
    if (ch.isMesh && ch.geometry?.type === 'ShapeGeometry' && ch.material?.isMeshBasicMaterial) {
      ch.visible = false;
    }
  }

  const rings = [];
  const specs = [
    { r: 440, hBase: 26, hAmp: 38, seed: 1.3, yOff: -34, col: 0x334759 },
    { r: 650, hBase: 52, hAmp: 64, seed: 2.9, yOff: -32, col: 0x506278 },
    { r: 880, hBase: 86, hAmp: 88, seed: 4.7, yOff: -28, col: 0x7e8a9c },
    { r: 1180, hBase: 125, hAmp: 115, seed: 6.1, yOff: -24, col: 0xbdaea2 },
  ];

  specs.forEach((sp, idx) => {
    const segs = 120;
    const pos = [];
    const ind = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(a) * sp.r;
      const z = Math.sin(a) * sp.r;
      const w =
        Math.sin(a * 5 + sp.seed) * 0.42 +
        Math.sin(a * 11 - sp.seed * 1.7) * 0.28 +
        Math.cos(a * 19 + sp.seed * 0.8) * 0.16 +
        Math.sin(a * 29 + idx) * 0.10;
      const topY = sp.yOff + sp.hBase + sp.hAmp * (0.5 + 0.5 * w);
      pos.push(x, topY, z);
      pos.push(x, -120, z);
      if (i > 0) {
        const b = (i - 1) * 2;
        ind.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(ind);
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({
      color: sp.col,
      side: THREE.DoubleSide,
      fog: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(22, 0, 14);
    mesh.name = `firewatchRidge_${idx}`;
    LAND.add(mesh);
    rings.push(mesh);
  });

  return rings;
}

/* =====================================================================
   3. SUBTLE OUTDOOR DUST MOTES / DUSK FIREFLIES (STRICTLY OUTSIDE HOUSE)
   ===================================================================== */
function buildAtmosphereMotes() {
  const target = LITE ? 18 : 34;
  const rng = makeRng(404);
  const posList = [];
  const seedList = [];

  // World-space house + living-wing + deck exclusion box (meters, generous buffer so zero orbs drift indoors)
  const houseMinX = -26 * FT - 2.2;
  const houseMaxX = 52 * FT + 2.2;
  const houseMinZ = -20 * FT - 2.2;
  const houseMaxZ = 34 * FT + 2.2;

  for (let attempt = 0; attempt < 600 && posList.length / 3 < target; attempt++) {
    const a = rng() * Math.PI * 2;
    const rad = 11 + rng() * 26;
    const x = Math.cos(a) * rad;
    const z = Math.sin(a) * rad;
    if (x > houseMinX && x < houseMaxX && z > houseMinZ && z < houseMaxZ) continue;
    const y = 0.6 + rng() * 6.5;
    posList.push(x, y, z);
    seedList.push(rng() * Math.PI * 2, 0.22 + rng() * 0.45, y);
  }

  const count = posList.length / 3;
  const positions = new Float32Array(posList);
  const seeds = new Float32Array(seedList);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const tex = makeCanvasTex(64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0.0, 'rgba(255,250,220,1.0)');
    gr.addColorStop(0.35, 'rgba(255,220,145,0.55)');
    gr.addColorStop(1.0, 'rgba(255,200,110,0.0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
  });

  const mat = new THREE.PointsMaterial({
    color: 0xffdf94,
    map: tex,
    size: 0.16,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });

  const pts = new THREE.Points(geo, mat);
  pts.name = 'firewatchMotes';
  scene.add(pts);

  let tAccum = 0;
  const step = dt => {
    tAccum += dt;
    const arr = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      const ph = seeds[i * 3 + 0];
      const sp = seeds[i * 3 + 1];
      const baseY = seeds[i * 3 + 2];
      const nx = arr[i * 3 + 0] + Math.sin(tAccum * 0.38 * sp + ph) * dt * 0.12;
      const nz = arr[i * 3 + 2] + Math.cos(tAccum * 0.32 * sp + ph * 0.9) * dt * 0.12;
      // Keep wandering motes strictly outside the house
      if (!(nx > houseMinX && nx < houseMaxX && nz > houseMinZ && nz < houseMaxZ)) {
        arr[i * 3 + 0] = nx;
        arr[i * 3 + 2] = nz;
      }
      arr[i * 3 + 1] = baseY + Math.sin(tAccum * 0.7 * sp + ph * 1.7) * 0.32;
    }
    geo.attributes.position.needsUpdate = true;
  };

  return { pts, mat, step };
}

/* =====================================================================
   4. STYLIZED MATERIAL PALETTE, TREES, SMOKE & INTERIOR AMBER GLOW
   ===================================================================== */
function styleMaterials() {
  // Strip any heavy realistic textures — keep clean velvety Firewatch color blocks
  const matte = (name, hex, rough = 0.90, metal = 0.0, envI = 0.32) => {
    const m = MATS[name];
    if (!m) return;
    m.color.setHex(hex);
    m.map = null;
    m.normalMap = null;
    m.roughnessMap = null;
    m.bumpMap = null;
    m.roughness = rough;
    m.metalness = metal;
    m.envMapIntensity = envI;
    m.needsUpdate = true;
  };

  // Rich Firewatch painted cabin palette
  matte('siding', 0xa83b32, 0.86, 0.0, 0.28);      // Warm terracotta oxblood siding
  matte('sidingWood', 0xe8b578, 0.80, 0.0, 0.32);  // Sunlit honey pine wing
  matte('deck', 0xdba062, 0.78, 0.0, 0.30);        // Warm amber deck
  matte('roof', 0xc44b42, 0.52, 0.18, 0.54);       // Coral-crimson standing seam roof
  matte('soffit', 0x9c3b34, 0.70, 0.10, 0.38);
  matte('membrane', 0x454759, 0.86, 0.05, 0.28);   // Slate-violet flat roof
  matte('foundation', 0x4b475e, 0.90, 0.0, 0.26);  // Dusty indigo-slate foundation
  matte('skirt', 0x4b475e, 0.90, 0.0, 0.26);
  matte('frame', 0x2a2d3a, 0.48, 0.28, 0.58);      // Crisp dark slate frames
  matte('steel', 0x2a2d3a, 0.48, 0.28, 0.58);
  matte('chalk', 0xf4e8d4, 0.92, 0.0, 0.30);       // Warm cream plaster
  matte('gravel', 0xc4ab90, 0.94, 0.0, 0.20);      // Warm dusty earth gravel

  // Crisp glossy twilight-tinted windows letting warm amber interiors shine
  if (MATS.glass) {
    MATS.glass.color.setHex(0x324d69);
    MATS.glass.roughness = 0.08;
    MATS.glass.metalness = 0.22;
    MATS.glass.opacity = 0.30;
    MATS.glass.envMapIntensity = 1.45;
    MATS.glass.needsUpdate = true;
  }

  // Stylized bluestone patio slate
  if (PATIO.brickMat) {
    PATIO.brickMat.color.setHex(0x788094);
    PATIO.brickMat.roughness = 0.84;
    PATIO.brickMat.metalness = 0.0;
    PATIO.brickMat.needsUpdate = true;
  }

  // Soften firepit smoke sprites into fluffy illustrated puffs
  if (Array.isArray(smoke) && smoke.length) {
    const puffTex = makeCanvasTex(64, (g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.48);
      gr.addColorStop(0.0, 'rgba(255,232,208,0.55)');
      gr.addColorStop(0.48, 'rgba(232,196,178,0.22)');
      gr.addColorStop(1.0, 'rgba(232,196,178,0.0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    });
    for (const sp of smoke) {
      if (sp?.material) {
        sp.material.map = puffTex;
        sp.material.transparent = true;
        sp.material.depthWrite = false;
        sp.material.needsUpdate = true;
      }
    }
  }

  // Smooth bollard ground halos
  if (BOLLARD_HALOS?.material) {
    const glowTex = makeCanvasTex(128, (g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.49);
      gr.addColorStop(0.0, 'rgba(255,200,115,0.48)');
      gr.addColorStop(0.40, 'rgba(255,165,82,0.18)');
      gr.addColorStop(0.85, 'rgba(255,140,70,0.0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    });
    BOLLARD_HALOS.material.map?.dispose?.();
    BOLLARD_HALOS.material.map = glowTex;
    BOLLARD_HALOS.material.opacity = 0.80;
    BOLLARD_HALOS.material.needsUpdate = true;
  }

  // Soft warm amber interior bounce lights so rooms glow like a lantern at dusk
  const glowLights = [];
  const addGlow = (parent, x, y, z, dist = 18) => {
    const L = new THREE.PointLight(0xffa142, 3.2, dist, 1.6);
    L.position.set(x, y, z);
    parent.add(L);
    glowLights.push(L);
  };
  addGlow(G.loft, 32.0, LV.LOFT + 5.2, 11.4, 20);
  addGlow(G.ground, 9.5, 4.4, 21.8, 17);
  addGlow(G.ground, 8.8, 5.4, 8.5, 18);

  return glowLights;
}

function applyFirewatchSeason(name) {
  const palettes = {
    fall:   {
      ground: 0x5c5b49,
      clearing: 0x8f8a54,
      leaves: [0xd96136, 0xe88b3a, 0xe8b54c, 0xb84838, 0xc97b38],
      pine: 0x35645e,
      grass: 0xbaa35b,
      fern: 0x996d42,
      shrub: 0x3c6b5a,
      showLeaves: true,
    },
    spring: {
      ground: 0x4c624d,
      clearing: 0x7ea15b,
      leaves: [0x6ea34e, 0x87b85e, 0x558a48, 0x9ec46a],
      pine: 0x2e5e57,
      grass: 0x98bf62,
      fern: 0x668e42,
      shrub: 0x3d7358,
      showLeaves: true,
    },
    summer: {
      ground: 0x3e5445,
      clearing: 0x678f48,
      leaves: [0x3d7244, 0x4f8a48, 0x2e5e3c, 0x63994d],
      pine: 0x28524e,
      grass: 0x7ea34c,
      fern: 0x4d7a3c,
      shrub: 0x31664c,
      showLeaves: true,
    },
    winter: {
      ground: 0xc4ccd9,
      clearing: 0xdce1eb,
      leaves: [0x8b7268],
      pine: 0x355863,
      grass: 0xb7b2ad,
      fern: 0x8c7b72,
      shrub: 0x45626b,
      showLeaves: false,
    },
  };
  const p = palettes[name] || palettes.fall;

  if (groundMat) groundMat.color.setHex(p.ground);
  if (clearMat) clearMat.color.setHex(p.clearing);
  if (cones?.material) cones.material.color.setHex(p.pine);
  if (trunks?.material) trunks.material.color.setHex(0x523a3b);
  if (PLANTS.grassMat) PLANTS.grassMat.color.setHex(p.grass);
  if (PLANTS.fernMat) PLANTS.fernMat.color.setHex(p.fern);
  if (PLANTS.shrubMat) PLANTS.shrubMat.color.setHex(p.shrub);

  if (canopies) {
    canopies.visible = p.showLeaves;
    if (p.showLeaves) {
      const col = new THREE.Color();
      for (let i = 0; i < decid.length; i++) {
        col.setHex(p.leaves[i % p.leaves.length]);
        canopies.setColorAt(i, col);
      }
      if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    }
  }
  if (twigs) {
    twigs.visible = name === 'winter';
    if (twigs.material) twigs.material.color.setHex(0x524554);
  }
  // Keep stylized bluestone patio consistent
  if (PATIO.brickMat) {
    PATIO.brickMat.color.setHex(0x788094);
    PATIO.brickMat.roughness = 0.84;
    PATIO.brickMat.metalness = 0.0;
  }
  markShadows();
  wake(6);
}

/* =====================================================================
   PUBLIC INITIALIZER
   ===================================================================== */
export function initFirewatchStyle() {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  // Start in iconic late-afternoon golden hour Fall so the preview pops immediately
  RT.liveTime = false;
  state.season = 'fall';
  state.night = false;
  state.sun = 15.6;

  // Position cool opposite fill light so the front south-east facade catches luminous plum-blue bounce
  fill.position.set(16, 12, 22);

  // Crisp soft shadows
  sun.shadow.radius = 2.6;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.02;

  const { skyMat } = buildSkyDome();
  const ridgeRings = buildRidgeRings();
  const motes = buildAtmosphereMotes();
  const glowLights = styleMaterials();

  // Gentle warm-vs-cool atmospheric fog
  scene.fog = new THREE.FogExp2(0xf4c496, 0.0058);

  const syncFirewatchMood = () => {
    const m = getMoodPalette(state.season, state.sun, RT.nightOn);
    skyMat.uniforms.uHorizon.value.copy(m.horizon);
    skyMat.uniforms.uLow.value.copy(m.low);
    skyMat.uniforms.uMid.value.copy(m.mid);
    skyMat.uniforms.uZenith.value.copy(m.zenith);
    skyMat.uniforms.uSunDir.value.copy(sun.position).normalize();
    skyMat.uniforms.uSunCol.value.copy(m.sunDisc);
    skyMat.uniforms.uStars.value = m.stars;

    scene.background = m.fog.clone();
    if (scene.fog?.isFogExp2) {
      scene.fog.color.copy(m.fog);
      scene.fog.density = m.fogDensity;
    }

    ridgeRings.forEach((mesh, i) => {
      mesh.material.color.setHex(m.ridgeCols[i]);
    });

    sun.color.copy(m.sunCol);
    sun.intensity = m.sunI;
    hemi.color.copy(m.hemiSky);
    hemi.groundColor.copy(m.hemiGround);
    hemi.intensity = m.hemiI;
    fill.color.copy(m.fillCol);
    fill.intensity = m.fillI;
    renderer.toneMappingExposure = m.exposure;

    const showLoft = state.floors !== 'ground';
    const isCut = state.walls === 'cutaway' || !state.roof;
    const gs = m.glowScale * (isCut ? 0.45 : 1.0);
    glowLights[0].visible = showLoft;
    glowLights[0].intensity = showLoft ? 4.2 * gs : 0;
    glowLights[1].intensity = 3.4 * gs;
    glowLights[2].intensity = 2.8 * gs;

    motes.mat.color.copy(m.moteCol);
    motes.mat.opacity = m.moteOpacity;
  };

  RT.onSunUpdate = syncFirewatchMood;
  RT.onThemeUpdate = syncFirewatchMood;
  RT.onSeasonUpdate = name => {
    applyFirewatchSeason(name);
    syncFirewatchMood();
  };
  RT.styleAnimating = true;
  RT.onStyleFrame = dt => motes.step(dt);

  // Sync exterior grass/ground/trees cleanly
  applyFirewatchSeason(state.season);
  syncFirewatchMood();
  markShadows();
  wake(10);
}
