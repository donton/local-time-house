// Opt-in Tactile Museum Maquette style (?style=maquette):
// Native Three.js AgX tone mapping, Blender Cycles baked orthographic albedo & ambient occlusion maps,
// real 360 studio HDRI IBL, CC0 PBR architectural textures, 3D standing-seam roof ribs,
// real 3D sculpted miniature deciduous trees, spruces, birches, shrubs & tapered grass tufts,
// charcoal museum-board plinth + oak frame tray, and subtle bloom + tilt-shift optics.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FT, LV, LITE, HOME, roofTop } from '../config/constants.js';
import { RT, WALK, state, nightRig, smoke, markShadows, wake } from '../core/state.js';
import { MATS, M, exteriorLightsOnly } from '../core/materials.js';
import { G } from '../house/site-and-floors.js';
import { SKYLIGHTS, SKY_Z } from '../house/loft-and-roof.js';
import { hemi, sun, fill } from '../house/lighting.js';
import { LAND, PLANTS, BOLLARD_HALOS, CAR, trunks, canopies, twigs, cones } from '../landscape/terrain-and-trees.js';
import { PATIO } from '../landscape/outdoor-living.js';
import { renderer, scene, camera, controls } from '../core/renderer.js';

// Exact tight museum plinth bounds matching Blender Cycles ortho bakes (plan feet)
const PLINTH = {
  x0: -32,
  x1: 68,
  z0: -22,
  z1: 54,
  yBase: LV.GRADE - 6.0,
  trayH: 2.2,
  trayOut: 1.6,
};

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function makeRng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function makeCanvasTex(px, draw, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  draw(c.getContext('2d'), px);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

function makeWhiteDataTex() {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

// Exact port of render_blender_maquette.py:plinth_z (plan feet)
function plinthY(x, z) {
  const padY = LV.GRADE - 0.008 / FT;
  const houseD = Math.max(0, Math.abs(x - 22.0) - 31.0, Math.abs(z - 14.0) - 18.0);
  const patioD = Math.max(0, Math.hypot(x + 15.0, z - 41.0) - 14.0);
  const pathD = Math.max(0, Math.hypot((x - 42.0) * 0.48, z - 35.0) - 12.0);
  const dClear = Math.min(houseD, patioD, pathD);
  if (dClear <= 0.01) return padY;

  const k = smoothstep(0, 14, dClear);
  const northRise = Math.max(0, (-4.0 - z) / 18.0) * 4.4;
  const westRise = Math.max(0, (-12.0 - x) / 22.0) * 2.2;
  const eastRise = Math.max(0, (x - 52.0) / 18.0) * 1.8 * smoothstep(28.0, 4.0, z);
  const knoll = 0.55 * Math.sin(x * 0.10) * Math.cos(z * 0.12);
  const liftFt = Math.max(0, (northRise + westRise + eastRise + knoll) * k);
  return padY + Math.min(6.2, liftFt);
}

/* =====================================================================
   1. STUDIO HDRI, CC0 PBR MAPS & BLENDER CYCLES BAKED TEXTURE LOADING
   ===================================================================== */
function buildStudioEnvironmentFallback() {
  const pmrem = new THREE.PMREMGenerator(renderer);

  const bakeEnv = (draw) => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    draw(c.getContext('2d'));
    const pano = new THREE.CanvasTexture(c);
    pano.mapping = THREE.EquirectangularReflectionMapping;
    pano.colorSpace = THREE.SRGBColorSpace;
    const envTex = pmrem.fromEquirectangular(pano).texture;
    pano.dispose();
    return envTex;
  };

  const dayEnvTex = bakeEnv(g => {
    const top = g.createLinearGradient(0, 0, 0, 128);
    top.addColorStop(0, '#f4f2ee');
    top.addColorStop(0.55, '#dcd9d2');
    top.addColorStop(1, '#c8bfb2');
    g.fillStyle = top;
    g.fillRect(0, 0, 512, 128);

    const bot = g.createLinearGradient(0, 128, 0, 256);
    bot.addColorStop(0, '#b2a696');
    bot.addColorStop(1, '#685e52');
    g.fillStyle = bot;
    g.fillRect(0, 128, 512, 128);
  });

  const nightEnvTex = bakeEnv(g => {
    const top = g.createLinearGradient(0, 0, 0, 128);
    top.addColorStop(0, '#12151f');
    top.addColorStop(0.65, '#19202e');
    top.addColorStop(1, '#222836');
    g.fillStyle = top;
    g.fillRect(0, 0, 512, 128);

    const bot = g.createLinearGradient(0, 128, 0, 256);
    bot.addColorStop(0, '#1c1815');
    bot.addColorStop(1, '#090b10');
    g.fillStyle = bot;
    g.fillRect(0, 128, 512, 128);

    const gr = g.createRadialGradient(110, 66, 8, 110, 66, 95);
    gr.addColorStop(0, 'rgba(72,88,120,0.42)');
    gr.addColorStop(1, 'rgba(18,21,31,0)');
    g.fillStyle = gr;
    g.fillRect(10, 0, 200, 140);
  });

  pmrem.dispose();
  scene.environment = dayEnvTex;
  return { dayEnvTex, nightEnvTex };
}

async function loadMaquetteAssets(envs) {
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 4);

  const loadTex = async (file, { srgb = true, clamp = false, channel = 0 } = {}) => {
    const t = await loader.loadAsync(`assets/maquette/${file}`);
    t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = maxAniso;
    t.channel = channel;
    return t;
  };

  const texSpecs = {
    gravelDiff:      ['ground_gravel_diff.webp',  { srgb: true }],
    gravelNor:       ['ground_gravel_nor.webp',   { srgb: false }],
    gravelRough:     ['ground_gravel_rough.webp', { srgb: false }],
    cedarDiff:       ['wood_cedar_diff.webp',     { srgb: true }],
    cedarNor:        ['wood_cedar_nor.webp',      { srgb: false }],
    cedarRough:      ['wood_cedar_rough.webp',    { srgb: false }],
    sidingDiff:      ['wood_siding_diff.webp',    { srgb: true }],
    sidingNor:       ['wood_siding_nor.webp',     { srgb: false }],
    sidingRough:     ['wood_siding_rough.webp',   { srgb: false }],
    oakDiff:         ['wood_oak_diff.webp',       { srgb: true }],
    oakNor:          ['wood_oak_nor.webp',        { srgb: false }],
    oakRough:        ['wood_oak_rough.webp',      { srgb: false }],
    slateDiff:       ['stone_slate_diff.webp',    { srgb: true }],
    slateNor:        ['stone_slate_nor.webp',     { srgb: false }],
    slateRough:      ['stone_slate_rough.webp',   { srgb: false }],
    barkDiff:        ['bark_diff.webp',           { srgb: true }],
    barkNor:         ['bark_nor.webp',            { srgb: false }],
    bakedPlinthDiff: ['baked_plinth_diff.webp',   { srgb: true, clamp: true }],
    bakedAoGround:   ['baked_ao_ground.webp',     { srgb: false, clamp: true, channel: 1 }],
    bakedAoRoof:     ['baked_ao_roof.webp',       { srgb: false, clamp: true }],
    bakedAoSouth:    ['baked_ao_south.webp',      { srgb: false, clamp: true }],
    bakedAoNorth:    ['baked_ao_north.webp',      { srgb: false, clamp: true }],
    bakedAoEast:     ['baked_ao_east.webp',       { srgb: false, clamp: true }],
    bakedAoWest:     ['baked_ao_west.webp',       { srgb: false, clamp: true }],
  };

  const hdrPromise = import('three/addons/loaders/RGBELoader.js')
    .then(({ RGBELoader }) => new RGBELoader().loadAsync('assets/maquette/studio_day.hdr'))
    .then(hdr => {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const dayEnvTex = pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
      pmrem.dispose();
      envs.dayEnvTex?.dispose?.();
      envs.dayEnvTex = dayEnvTex;
      if (!RT.nightOn) scene.environment = dayEnvTex;
    })
    .catch(err => console.warn('Maquette HDRI fallback:', err));

  const entries = await Promise.all(
    Object.entries(texSpecs).map(async ([k, [f, opts]]) => [k, await loadTex(f, opts)])
  );
  await hdrPromise;
  return Object.fromEntries(entries);
}

/* =====================================================================
   2. CYCLES BAKED WORLD-SPACE AO SHADER + CALIBRATED PBR MATERIALS
   ===================================================================== */
const _maqAoAttached = new WeakMap();

function createSharedAoUniforms() {
  const white = makeWhiteDataTex();
  return {
    uMaqAoReady: { value: 0.0 },
    uAoGround: { value: white },
    uAoRoof:   { value: white },
    uAoSouth:  { value: white },
    uAoNorth:  { value: white },
    uAoEast:   { value: white },
    uAoWest:   { value: white },
  };
}

function buildAoSamplerGlsl(mode, strength) {
  const s = strength.toFixed(3);
  if (mode === 'ground') {
    return `
      float sampleMaqAO() {
        if (uMaqAoReady < 0.5) return 1.0;
        float px = vMaqWorldPos.x / 0.3048 + 24.0;
        float pz = vMaqWorldPos.z / 0.3048 + 13.5;
        vec2 uv = vec2((px + 32.0) / 100.0, (54.0 - pz) / 76.0);
        if (uv.x < 0.002 || uv.x > 0.998 || uv.y < 0.002 || uv.y > 0.998) return 1.0;
        float raw = texture2D(uAoGround, uv).r;
        return mix(1.0, max(raw, 0.42), ${s});
      }
    `;
  }
  if (mode === 'roof') {
    return `
      float sampleMaqAO() {
        if (uMaqAoReady < 0.5) return 1.0;
        vec3 wn = normalize(vMaqWorldNorm);
        if (wn.y <= 0.15) return 0.88;
        float px = vMaqWorldPos.x / 0.3048 + 24.0;
        float pz = vMaqWorldPos.z / 0.3048 + 13.5;
        vec2 uv = vec2((px + 10.0) / 62.0, (32.1640625 - pz) / 36.328125);
        if (uv.x < 0.002 || uv.x > 0.998 || uv.y < 0.002 || uv.y > 0.998) return 1.0;
        float raw = texture2D(uAoRoof, uv).r;
        return mix(1.0, max(raw, 0.45), ${s});
      }
    `;
  }
  // mode === 'wall'
  return `
    float sampleMaqAO() {
      if (uMaqAoReady < 0.5) return 1.0;
      float px = vMaqWorldPos.x / 0.3048 + 24.0;
      float py = vMaqWorldPos.y / 0.3048;
      float pz = vMaqWorldPos.z / 0.3048 + 13.5;
      vec3 wn = normalize(vMaqWorldNorm);
      float raw = 1.0;
      if (wn.z > 0.45) {
        if (px < 24.3 && pz < 18.0 && py < 10.2) return 0.86;
        vec2 uv = vec2((px + 11.0) / 62.0, (py + 3.53125) / 29.0625);
        if (uv.x >= 0.002 && uv.x <= 0.998 && uv.y >= 0.002 && uv.y <= 0.998) {
          raw = max(texture2D(uAoSouth, uv).r, 0.45);
        }
      } else if (wn.z < -0.45) {
        vec2 uv = vec2((51.0 - px) / 62.0, (py + 3.53125) / 29.0625);
        if (uv.x >= 0.002 && uv.x <= 0.998 && uv.y >= 0.002 && uv.y <= 0.998) {
          raw = max(texture2D(uAoNorth, uv).r, 0.45);
        }
      } else if (wn.x > 0.45) {
        vec2 uv = vec2((31.0 - pz) / 34.0, (py + 3.609375) / 29.21875);
        if (uv.x >= 0.002 && uv.x <= 0.998 && uv.y >= 0.002 && uv.y <= 0.998) {
          raw = max(texture2D(uAoEast, uv).r, 0.45);
        }
      } else if (wn.x < -0.45) {
        vec2 uv = vec2((pz + 3.0) / 34.0, (py + 3.609375) / 29.21875);
        if (uv.x >= 0.002 && uv.x <= 0.998 && uv.y >= 0.002 && uv.y <= 0.998) {
          raw = max(texture2D(uAoWest, uv).r, 0.45);
        }
      } else {
        return 1.0;
      }
      return mix(1.0, raw, ${s});
    }
  `;
}

function attachBakedHouseAO(mat, mode, aoUniforms, strength) {
  if (!mat || _maqAoAttached.get(mat) === mode) return;
  _maqAoAttached.set(mat, mode);

  const prevCompile = mat.onBeforeCompile;
  mat.userData.onMaqClone = v => attachBakedHouseAO(v, mode, aoUniforms, strength);

  // If this is a non-extLights cutaway clone, the cloned onBeforeCompile already wraps our AO patch.
  if (!prevCompile?.__isMaqAO) {
    const samplerGlsl = buildAoSamplerGlsl(mode, strength);
    const wrapped = (sh, r) => {
      if (prevCompile) prevCompile(sh, r);
      Object.assign(sh.uniforms, aoUniforms);
      if (sh.fragmentShader.includes('sampleMaqAO')) return;

      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vMaqWorldPos;\nvarying vec3 vMaqWorldNorm;'
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 maqWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            maqWp = instanceMatrix * maqWp;
          #endif
          maqWp = modelMatrix * maqWp;
          vMaqWorldPos = maqWp.xyz;
          vec3 maqN = objectNormal;
          #ifdef USE_INSTANCING
            maqN = mat3(instanceMatrix) * maqN;
          #endif
          vMaqWorldNorm = normalize(mat3(modelMatrix) * maqN);`
        );

      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uMaqAoReady;
          uniform sampler2D uAoGround;
          uniform sampler2D uAoRoof;
          uniform sampler2D uAoSouth;
          uniform sampler2D uAoNorth;
          uniform sampler2D uAoEast;
          uniform sampler2D uAoWest;
          varying vec3 vMaqWorldPos;
          varying vec3 vMaqWorldNorm;
          ${samplerGlsl}`
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          float maqCycleAO = sampleMaqAO();
          reflectedLight.indirectDiffuse *= maqCycleAO;
          reflectedLight.directDiffuse *= mix(1.0, maqCycleAO, 0.38);`
        );
    };
    wrapped.__isMaqAO = true;
    mat.onBeforeCompile = wrapped;
  }

  mat.customProgramCacheKey = () =>
    'maqAO_' + mode + (mat.userData.extLights ? '_ext' : '') + (mat.clippingPlanes?.length ? '_clip' : '');
  mat.needsUpdate = true;
}

function makeCloneTex(tex, rx, ry) {
  const c = tex.clone();
  c.repeat.set(rx, ry);
  c.needsUpdate = true;
  return c;
}

let _epdmNoiseTex = null;
function getEpdmNoiseTex() {
  if (_epdmNoiseTex) return _epdmNoiseTex;
  _epdmNoiseTex = makeCanvasTex(256, (g, s) => {
    const rng = makeRng(909);
    const img = g.createImageData(s, s);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 90 + Math.floor(rng() * 140);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { repeat: true, srgb: false, aniso: 4 });
  _epdmNoiseTex.repeat.set(20, 20);
  return _epdmNoiseTex;
}

function upgradeMaterials(tex, refs, aoUniforms) {
  // Let every material reflect the real studio HDRI via scene.environment
  for (const m of Object.values(MATS)) {
    if (m && m.envMap) {
      m.envMap = null;
      m.needsUpdate = true;
    }
  }

  // Update shared Cycles AO uniforms as soon as bakes finish loading
  if (tex.bakedAoGround && aoUniforms) {
    aoUniforms.uAoGround.value = tex.bakedAoGround;
    aoUniforms.uAoRoof.value = tex.bakedAoRoof;
    aoUniforms.uAoSouth.value = tex.bakedAoSouth;
    aoUniforms.uAoNorth.value = tex.bakedAoNorth;
    aoUniforms.uAoEast.value = tex.bakedAoEast;
    aoUniforms.uAoWest.value = tex.bakedAoWest;
    aoUniforms.uMaqAoReady.value = 1.0;
  }

  // Deep oxblood painted standing-seam metal roof & soffits + baked Cycles roof AO
  for (const name of ['roof', 'soffit']) {
    const m = MATS[name];
    if (!m) continue;
    m.color.setHex(0x5c181f);
    m.map = null;
    m.bumpMap = null;
    m.roughness = 0.38;
    m.metalness = 0.28;
    m.envMapIntensity = 0.80;
    attachBakedHouseAO(m, 'roof', aoUniforms, 0.85);
    m.needsUpdate = true;
  }

  // EPDM flat roof membrane with tactile felt micro-noise + roof AO
  if (MATS.membrane) {
    const m = MATS.membrane;
    m.color.setHex(0x323236);
    m.bumpMap = getEpdmNoiseTex();
    m.bumpScale = 0.014;
    m.roughness = 0.88;
    m.envMapIntensity = 0.42;
    attachBakedHouseAO(m, 'roof', aoUniforms, 0.85);
    m.needsUpdate = true;
  }

  // Oxblood board-and-batten siding + exterior wall AO
  if (MATS.siding) {
    const m = MATS.siding;
    m.color.setHex(0x6a261f);
    if (tex.sidingDiff) {
      m.map = tex.sidingDiff;
      m.normalMap = tex.sidingNor;
      m.normalScale.set(0.75, 0.75);
      m.roughnessMap = tex.sidingRough;
    }
    m.roughness = 0.82;
    m.envMapIntensity = 0.55;
    attachBakedHouseAO(m, 'wall', aoUniforms, 0.90);
    m.needsUpdate = true;
  }

  // Pale natural blonde basswood/cedar wing siding + exterior wall AO
  if (MATS.sidingWood) {
    const m = MATS.sidingWood;
    m.color.setHex(0xe6d2ad);
    if (tex.cedarDiff) {
      m.map = tex.cedarDiff;
      m.normalMap = tex.cedarNor;
      m.normalScale.set(0.55, 0.55);
      m.roughnessMap = tex.cedarRough;
    }
    m.roughness = 0.76;
    m.envMapIntensity = 0.65;
    attachBakedHouseAO(m, 'wall', aoUniforms, 0.90);
    m.needsUpdate = true;
  }

  // Warm cedar exterior deck (intentionally NO baked ground AO so deck boards stay clean under overhang)
  if (MATS.deck) {
    const m = MATS.deck;
    m.color.setHex(0xcca97f);
    if (tex.cedarDiff) {
      m.map = tex.cedarDiff;
      m.normalMap = tex.cedarNor;
      m.normalScale.set(0.55, 0.55);
      m.roughnessMap = tex.cedarRough;
    }
    m.roughness = 0.74;
    m.envMapIntensity = 0.58;
    m.needsUpdate = true;
  }

  // Dark anodized frames, steel & charcoal foundation/skirt
  for (const name of ['frame', 'steel']) {
    const m = MATS[name];
    if (!m) continue;
    m.color.setHex(0x232326);
    m.roughness = 0.42;
    m.metalness = 0.36;
    m.envMapIntensity = 0.80;
    m.needsUpdate = true;
  }
  for (const name of ['foundation', 'skirt']) {
    const m = MATS[name];
    if (!m) continue;
    m.color.setHex(0x3c3c40);
    m.roughness = 0.90;
    m.envMapIntensity = 0.35;
    attachBakedHouseAO(m, 'wall', aoUniforms, 0.90);
    m.needsUpdate = true;
  }
  if (MATS.windowTrim) {
    attachBakedHouseAO(MATS.windowTrim, 'wall', aoUniforms, 0.90);
  }

  // Reflective dark acrylic glazing showing HDRI studio highlights + warm interiors
  if (MATS.glass) {
    const m = MATS.glass;
    m.color.setHex(0x111a22);
    m.roughness = 0.05;
    m.metalness = 0.12;
    m.opacity = 0.27;
    m.envMapIntensity = 1.85;
    m.needsUpdate = true;
  }
  if (MATS.waffleGlass) {
    const m = MATS.waffleGlass;
    m.color.setHex(0x1b242c);
    m.roughness = 0.12;
    m.metalness = 0.10;
    m.opacity = 0.42;
    m.envMapIntensity = 1.35;
    m.needsUpdate = true;
  }

  // Warm off-white interior chalk walls (keep pristine, no exterior AO)
  if (MATS.chalk) {
    MATS.chalk.color.setHex(0xede6da);
    MATS.chalk.roughness = 0.92;
    MATS.chalk.needsUpdate = true;
  }

  // Perimeter gravel bed + baked ground contact AO
  if (MATS.gravel) {
    const m = MATS.gravel;
    m.color.setHex(0xcfc5b6);
    if (tex.gravelDiff) {
      m.map = tex.gravelDiff;
      m.normalMap = tex.gravelNor;
      m.normalScale.set(0.75, 0.75);
      m.roughnessMap = tex.gravelRough;
    }
    m.roughness = 0.92;
    m.envMapIntensity = 0.35;
    attachBakedHouseAO(m, 'ground', aoUniforms, 0.82);
    m.needsUpdate = true;
  }

  // Bluestone patio & carved stepping stones + baked ground AO
  if (PATIO.brickMat) {
    PATIO.brickMat.color.setHex(0x9ca8b8);
    if (tex.slateDiff) {
      PATIO.brickMat.map = makeCloneTex(tex.slateDiff, 0.44, 0.44);
      PATIO.brickMat.normalMap = makeCloneTex(tex.slateNor, 0.44, 0.44);
      PATIO.brickMat.normalScale.set(0.55, 0.55);
      PATIO.brickMat.roughnessMap = makeCloneTex(tex.slateRough, 0.44, 0.44);
    }
    PATIO.brickMat.roughness = 0.76;
    PATIO.brickMat.metalness = 0.0;
    PATIO.brickMat.envMapIntensity = 0.52;
    attachBakedHouseAO(PATIO.brickMat, 'ground', aoUniforms, 0.82);
    PATIO.brickMat.needsUpdate = true;
  }
  if (PATIO.mortarMat) {
    PATIO.mortarMat.color.setHex(0x88847c);
    if (tex.gravelDiff) {
      PATIO.mortarMat.map = makeCloneTex(tex.gravelDiff, 5, 3);
      PATIO.mortarMat.normalMap = makeCloneTex(tex.gravelNor, 5, 3);
      PATIO.mortarMat.normalScale.set(0.5, 0.5);
    }
    PATIO.mortarMat.roughness = 0.95;
    attachBakedHouseAO(PATIO.mortarMat, 'ground', aoUniforms, 0.82);
    PATIO.mortarMat.needsUpdate = true;
  }
  const stoneMesh = PLANTS.meshes && PLANTS.meshes[3];
  if (stoneMesh?.material) {
    const sm = stoneMesh.material;
    sm.color.setHex(0x7d8792);
    if (tex.slateDiff) {
      sm.map = makeCloneTex(tex.slateDiff, 0.52, 0.28);
      sm.normalMap = makeCloneTex(tex.slateNor, 0.52, 0.28);
      sm.normalScale.set(0.65, 0.65);
      sm.roughnessMap = makeCloneTex(tex.slateRough, 0.52, 0.28);
    }
    sm.roughness = 0.74;
    sm.flatShading = false;
    sm.envMapIntensity = 0.52;
    attachBakedHouseAO(sm, 'ground', aoUniforms, 0.82);
    sm.needsUpdate = true;
  }

  // Plinth top (baked Cycles albedo + baked ground AO + tiled fine gravel normal grit)
  if (refs) {
    const { plinthMat, trayMat, tableMat, barkMat, boulderMat } = refs;
    if (plinthMat && tex.bakedPlinthDiff) {
      plinthMat.color.setHex(0xffffff);
      plinthMat.map = tex.bakedPlinthDiff;
      plinthMat.aoMap = tex.bakedAoGround;
      plinthMat.aoMapIntensity = 0.92;
      plinthMat.normalMap = makeCloneTex(tex.gravelNor, 18, 14);
      plinthMat.normalScale.set(0.45, 0.45);
      plinthMat.roughness = 0.92;
      plinthMat.needsUpdate = true;
    }
    if (trayMat && tex.oakDiff) {
      trayMat.color.setHex(0xd8b48a);
      trayMat.map = makeCloneTex(tex.oakDiff, 2.2, 1.0);
      trayMat.normalMap = makeCloneTex(tex.oakNor, 2.2, 1.0);
      trayMat.normalScale.set(0.45, 0.45);
      trayMat.roughnessMap = makeCloneTex(tex.oakRough, 2.2, 1.0);
      trayMat.roughness = 0.48;
      trayMat.metalness = 0.04;
      trayMat.needsUpdate = true;
    }
    if (tableMat && tex.oakDiff) {
      tableMat.color.setHex(0xe5cca8);
      tableMat.map = makeCloneTex(tex.oakDiff, 24, 24);
      tableMat.normalMap = makeCloneTex(tex.oakNor, 24, 24);
      tableMat.normalScale.set(0.28, 0.28);
      tableMat.roughnessMap = makeCloneTex(tex.oakRough, 24, 24);
      tableMat.roughness = 0.62;
      tableMat.needsUpdate = true;
    }
    if (barkMat && tex.barkDiff) {
      barkMat.color.setHex(0x7c6a5c);
      barkMat.map = tex.barkDiff;
      barkMat.normalMap = tex.barkNor;
      barkMat.normalScale.set(0.7, 0.7);
      barkMat.needsUpdate = true;
    }
    if (boulderMat && tex.slateDiff) {
      boulderMat.color.setHex(0x8c8a85);
      boulderMat.map = makeCloneTex(tex.slateDiff, 0.9, 0.9);
      boulderMat.normalMap = makeCloneTex(tex.slateNor, 0.9, 0.9);
      boulderMat.normalScale.set(0.8, 0.8);
      boulderMat.roughnessMap = makeCloneTex(tex.slateRough, 0.9, 0.9);
      boulderMat.needsUpdate = true;
    }
  }
}

/* =====================================================================
   3. STANDING SEAM ROOF RIBS + HIDE DEFAULT LOW-POLY LANDSCAPE
   ===================================================================== */
function buildStandingSeamRibs() {
  const ribGeos = [];
  const ribW = 0.052;
  const ribH = 0.072;
  const step = 4 / 3;

  const addRib = (x, zA, yA, zB, yB) => {
    const dz = zB - zA, dy = yB - yA, len = Math.hypot(dz, dy);
    if (len < 0.25) return;
    let nz = -dy / len, ny = dz / len;
    if (ny < 0) { nz = -nz; ny = -ny; }
    const g = new THREE.BoxGeometry(ribW, ribH, len);
    g.rotateX(-Math.atan2(dy, dz));
    const lift = ribH * 0.5 - 0.012;
    g.translate(x, (yA + yB) * 0.5 + ny * lift, (zA + zB) * 0.5 + nz * lift);
    ribGeos.push(g);
  };

  const N = LV.ROOF_EDGE_N, S = LV.ROOF_EDGE_S, rz = LV.RIDGE_Z;
  const [dx0, dx1] = LV.DORMER_X;
  const [skyZ0, skyZ1] = SKY_Z;

  for (let x = -0.15; x <= 48.2; x += step) {
    const inSky = SKYLIGHTS.some(([s0, s1]) => x >= s0 - 0.06 && x <= s1 + 0.06);
    if (!inSky) {
      addRib(x, N + 0.05, roofTop(N + 0.05), rz - 0.34, roofTop(rz - 0.34));
    } else {
      addRib(x, N + 0.05, roofTop(N + 0.05), skyZ0 - 0.14, roofTop(skyZ0 - 0.14));
      addRib(x, skyZ1 + 0.04, roofTop(skyZ1 + 0.04), rz - 0.34, roofTop(rz - 0.34));
    }
  }
  for (let x = -0.15; x <= 48.2; x += step) {
    if (x < dx0 - 0.08 || x > dx1 + 0.08) {
      addRib(x, rz + 0.34, roofTop(rz + 0.34), S - 0.05, roofTop(S - 0.05));
    } else {
      addRib(x, rz + 0.34, roofTop(rz + 0.34), LV.DORMER_JOIN_Z - 0.04, roofTop(LV.DORMER_JOIN_Z - 0.04));
    }
  }
  for (let x = dx0 + 0.35; x <= dx1 - 0.35; x += step) {
    addRib(x, LV.DORMER_JOIN_Z + 0.04, LV.DORMER_JOIN_Y + 0.05, S + 0.04, LV.DORMER_EAVE_Y);
  }

  if (ribGeos.length) {
    const merged = mergeGeometries(ribGeos, false);
    for (const g of ribGeos) g.dispose();
    const ribMesh = new THREE.Mesh(merged, M('roof'));
    ribMesh.castShadow = true;
    ribMesh.receiveShadow = true;
    ribMesh.userData.phase = 'roofing';
    ribMesh.userData.nocut = true;
    G.mainRoof.add(ribMesh);
  }
}

function hideDefaultLandscape() {
  const terrain = LAND.getObjectByName('terrain');
  if (terrain) terrain.visible = false;
  for (const child of LAND.children) {
    if (!child.isMesh) continue;
    const gType = child.geometry?.type;
    if (gType === 'CircleGeometry' && child.material?.alphaMap) child.visible = false;
    if ((gType === 'CircleGeometry' || gType === 'BufferGeometry') && child.material?.color?.getHex() === 0x8f8270) {
      child.visible = false;
    }
    if (gType === 'ShapeGeometry' && child.material?.isMeshBasicMaterial) child.visible = false;
    // Hide the 4th bollard (parking/EV charger bollard at [73.5, 40.5]) outside plinth x1=68
    if (child.isInstancedMesh && child.count === 6 && child !== PLANTS.meshes?.[2]) {
      const zMtx = new THREE.Matrix4().makeScale(0, 0, 0);
      child.setMatrixAt(3, zMtx);
      child.instanceMatrix.needsUpdate = true;
    }
  }
  for (const m of [trunks, canopies, twigs, cones]) {
    if (m) m.visible = false;
  }
  if (PLANTS.meshes) {
    if (PLANTS.meshes[0]) PLANTS.meshes[0].visible = false;
    if (PLANTS.meshes[1]) PLANTS.meshes[1].visible = false;
    if (PLANTS.meshes[2]) PLANTS.meshes[2].visible = false;
  }
  if (PLANTS.boulders) PLANTS.boulders.visible = false;

  // Hide EV car and charger assembly outside the tight display plinth
  if (CAR) {
    if (CAR.car) CAR.car.visible = false;
    if (CAR.cable) CAR.cable.visible = false;
    if (CAR.plug) CAR.plug.visible = false;
    if (Array.isArray(CAR.chargerMeshes)) {
      CAR.chargerMeshes.forEach(m => { if (m) m.visible = false; });
    }
  }

  // Strip simple default birch trunks, crowns, alliums & patio cone grass inside PATIO.grp before batchGroupDeep runs
  if (PATIO.grp) {
    const stripHexes = new Set([0xedebe4, 0xe0c04a, 0x8e6fc9, 0x5e7a3e]);
    for (const child of PATIO.grp.children.slice()) {
      if (!child.isMesh) continue;
      const hx = child.material?.color?.getHex?.();
      if (child.material === PLANTS.grassMat || stripHexes.has(hx)) {
        PATIO.grp.remove(child);
      }
    }
  }
  if (PATIO.crowns) {
    for (const c of PATIO.crowns) if (c.parent) c.parent.remove(c);
  }

  // Soften firepit smoke sprites (replace square SpriteMaterial quads with soft radial puffs)
  if (Array.isArray(smoke) && smoke.length) {
    const smokePuffTex = makeCanvasTex(64, (g, s) => {
      const gr = g.createRadialGradient(s * 0.5, s * 0.5, 0, s * 0.5, s * 0.5, s * 0.48);
      gr.addColorStop(0.0, 'rgba(225,220,214,0.48)');
      gr.addColorStop(0.45, 'rgba(225,220,214,0.18)');
      gr.addColorStop(1.0, 'rgba(225,220,214,0.0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    }, { repeat: false });
    for (const sp of smoke) {
      if (sp?.material) {
        sp.material.map = smokePuffTex;
        sp.material.transparent = true;
        sp.material.depthWrite = false;
        sp.material.needsUpdate = true;
      }
    }
  }

  // Feather night bollard glow discs into a smooth Gaussian gradient
  if (BOLLARD_HALOS?.material) {
    const bollardGlowTex = makeCanvasTex(128, (g, s) => {
      const gr = g.createRadialGradient(s * 0.5, s * 0.5, 0, s * 0.5, s * 0.5, s * 0.49);
      gr.addColorStop(0.0, 'rgba(255,204,138,0.42)');
      gr.addColorStop(0.35, 'rgba(255,204,138,0.16)');
      gr.addColorStop(0.68, 'rgba(255,204,138,0.03)');
      gr.addColorStop(0.94, 'rgba(255,204,138,0.0)');
      gr.addColorStop(1.0, 'rgba(255,204,138,0.0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, s, s);
    }, { repeat: false });
    BOLLARD_HALOS.material.map?.dispose?.();
    BOLLARD_HALOS.material.map = bollardGlowTex;
    BOLLARD_HALOS.material.blending = THREE.NormalBlending;
    BOLLARD_HALOS.material.opacity = 0.72;
    BOLLARD_HALOS.material.needsUpdate = true;
  }
}

/* =====================================================================
   4. SCULPTED MUSEUM PLINTH, CHARCOAL SKIRT, OAK TRAY & STUDIO TABLE
   ===================================================================== */
function buildPlinthAndTable() {
  const { x0, x1, z0, z1, yBase, trayH, trayOut } = PLINTH;
  const W = x1 - x0, D = z1 - z0;
  const nx = 88, nz = 70;

  // 1. Sculpted topographic plinth top with exact UVs matching Cycles baked_plinth_diff & baked_ao_ground
  const topGeo = new THREE.PlaneGeometry(W, D, nx, nz);
  topGeo.rotateX(-Math.PI / 2);
  topGeo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);

  const pos = topGeo.attributes.position;
  const uvArr = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const pz = pos.getZ(i);
    pos.setY(i, plinthY(px, pz));
    uvArr[i * 2] = (px - x0) / W;
    uvArr[i * 2 + 1] = (z1 - pz) / D;
  }
  const uvAttr = new THREE.BufferAttribute(uvArr, 2);
  topGeo.setAttribute('uv', uvAttr);
  topGeo.setAttribute('uv1', uvAttr.clone());
  topGeo.computeVertexNormals();

  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x7c7456, // warm olive-tan fallback until baked_plinth_diff.webp arrives
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.30,
  });
  exteriorLightsOnly(plinthMat);

  const plinthTop = new THREE.Mesh(topGeo, plinthMat);
  plinthTop.receiveShadow = true;
  plinthTop.castShadow = false;
  plinthTop.name = 'maquettePlinthTop';
  LAND.add(plinthTop);

  // 2. Sculpted matte charcoal museum-board plinth edge skirt
  const makeWall = (pts) => {
    const pArr = [], idx = [];
    for (let i = 0; i < pts.length; i++) {
      const [wx, wz] = pts[i];
      pArr.push(wx, plinthY(wx, wz), wz);
      pArr.push(wx, yBase, wz);
      if (i > 0) {
        const a = (i - 1) * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pArr, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const sideSamples = [];
  for (let i = 0; i <= nx; i++) sideSamples.push([x0 + (W * i) / nx, z1]);
  for (let i = 1; i <= nz; i++) sideSamples.push([x1, z1 - (D * i) / nz]);
  for (let i = 1; i <= nx; i++) sideSamples.push([x1 - (W * i) / nx, z0]);
  for (let i = 1; i <= nz; i++) sideSamples.push([x0, z0 + (D * i) / nz]);

  const sideMat = new THREE.MeshStandardMaterial({
    color: 0x262423,
    roughness: 0.74,
    metalness: 0.04,
    side: THREE.DoubleSide,
    envMapIntensity: 0.35,
  });
  exteriorLightsOnly(sideMat);
  const sides = new THREE.Mesh(makeWall(sideSamples), sideMat);
  sides.castShadow = true;
  sides.receiveShadow = true;
  LAND.add(sides);

  // 3. Natural warm oak museum display tray
  const trayMat = new THREE.MeshStandardMaterial({
    color: 0xd8b48a,
    roughness: 0.48,
    metalness: 0.04,
    envMapIntensity: 0.58,
  });
  exteriorLightsOnly(trayMat);
  const trayY0 = yBase - trayH;
  const trayY1 = yBase + 0.45;
  const addTrayBar = (bx0, bx1, bz0, bz1) => {
    const g = new THREE.BoxGeometry(bx1 - bx0, trayY1 - trayY0, bz1 - bz0);
    g.translate((bx0 + bx1) / 2, (trayY0 + trayY1) / 2, (bz0 + bz1) / 2);
    const m = new THREE.Mesh(g, trayMat);
    m.castShadow = true;
    m.receiveShadow = true;
    LAND.add(m);
  };
  addTrayBar(x0 - trayOut, x1 + trayOut, z1, z1 + trayOut);
  addTrayBar(x0 - trayOut, x1 + trayOut, z0 - trayOut, z0);
  addTrayBar(x0 - trayOut, x0, z0, z1);
  addTrayBar(x1, x1 + trayOut, z0, z1);

  // 4. Warm sunlit studio oak workbench tabletop (fades smoothly into fog at far horizon)
  const tableMat = new THREE.MeshStandardMaterial({
    color: 0xe5cca8,
    roughness: 0.62,
    metalness: 0.0,
    envMapIntensity: 0.38,
  });
  exteriorLightsOnly(tableMat);
  const tableMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(440, 440).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, trayY0 - 0.02, (z0 + z1) / 2),
    tableMat
  );
  tableMesh.receiveShadow = true;
  LAND.add(tableMesh);

  // Soft studio contact shadow plane directly beneath the oak tray
  const shTex = makeCanvasTex(256, (g, s) => {
    g.clearRect(0, 0, s, s);
    g.filter = 'blur(16px)';
    g.fillStyle = 'rgba(20,16,12,0.46)';
    g.fillRect(26, 26, s - 52, s - 52);
  }, { repeat: false });
  const shMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(W + trayOut * 2 + 22, D + trayOut * 2 + 22)
      .rotateX(-Math.PI / 2)
      .translate((x0 + x1) / 2 + 2.0, trayY0 + 0.01, (z0 + z1) / 2 + 2.0),
    new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })
  );
  LAND.add(shMesh);

  return { plinthMat, tableMat, sideMat, trayMat };
}

/* =====================================================================
   5. REAL 3D SCULPTED TREES, SPRUCES, BIRCHES, SHRUBS & STATIC GRASS
   ===================================================================== */
function prepBranchGeo(g) {
  const res = g.index ? g.toNonIndexed() : g;
  if (g.index) g.dispose();
  if (!res.attributes.normal) res.computeVertexNormals();
  if (!res.attributes.uv) {
    const cnt = res.attributes.position.count;
    res.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
  }
  for (const k of Object.keys(res.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv') res.deleteAttribute(k);
  }
  return res;
}

function addTaperedSegment(parts, p0, p1, r0, r1, segs = 5) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  if (len < 1e-4) return;
  const g = new THREE.CylinderGeometry(r1, r0, len, segs, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  g.applyQuaternion(q);
  g.translate((p0.x + p1.x) * 0.5, (p0.y + p1.y) * 0.5, (p0.z + p1.z) * 0.5);
  parts.push(prepBranchGeo(g));
}

function addSculptedCluster(parts, center, rad, rng, crownCenter, aoMin = 0.42, aoMax = 1.14, detail = 0, useOct = false) {
  const raw = useOct ? new THREE.OctahedronGeometry(1.0, detail) : new THREE.IcosahedronGeometry(1.0, detail);
  const g = raw.toNonIndexed();
  raw.dispose();

  const p = g.attributes.position;
  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;
  const sx = 0.85 + rng() * 0.45;
  const sy = 0.78 + rng() * 0.36;
  const sz = 0.85 + rng() * 0.45;
  const rotQ = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2)
  );
  const v = new THREE.Vector3();
  const nAttr = new Float32Array(p.count * 3);
  const cAttr = new Float32Array(p.count * 3);
  const crownDir = new THREE.Vector3();
  const vertDir = new THREE.Vector3();

  // Compute centroid height factor for organic vertical/radial ambient occlusion
  const clusterJitter = 0.88 + rng() * 0.24;
  const crDist = crownCenter ? center.distanceTo(crownCenter) : 0.2;

  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i));
    vertDir.copy(v).normalize();
    const w1 = Math.sin(v.x * 5.2 + phaseA) * Math.cos(v.z * 4.8 + phaseB);
    const w2 = Math.cos(v.y * 6.4 - phaseA) * 0.35;
    const bump = 0.66 + 0.52 * Math.max(0, Math.min(1, 0.5 + 0.45 * (w1 + w2)));
    v.set(v.x * sx, v.y * sy, v.z * sz).multiplyScalar(rad * bump).applyQuaternion(rotQ).add(center);
    p.setXYZ(i, v.x, v.y, v.z);

    if (crownCenter) {
      crownDir.subVectors(v, crownCenter);
      if (crownDir.lengthSq() > 1e-6) crownDir.normalize();
      else crownDir.set(0, 1, 0);
    } else {
      crownDir.copy(vertDir).applyQuaternion(rotQ);
    }

    // Smooth spherical outward-blended normal + gentle skyward lift so clusters never look faceted
    const nx = crownDir.x * 0.74 + vertDir.x * 0.26;
    const ny = crownDir.y * 0.74 + vertDir.y * 0.26 + 0.25;
    const nz = crownDir.z * 0.74 + vertDir.z * 0.26;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nAttr[i * 3] = nx / nLen;
    nAttr[i * 3 + 1] = ny / nLen;
    nAttr[i * 3 + 2] = nz / nLen;

    // Baked vertex AO + upper-crown sunlit warmth
    const radialT = Math.min(1, crDist / 0.34);
    const heightT = Math.max(0, Math.min(1, (v.y - (crownCenter ? crownCenter.y - 0.30 : 0.05)) / 0.58));
    const ao = (aoMin + (aoMax - aoMin) * (0.58 * heightT + 0.42 * radialT)) * clusterJitter;
    const shade = Math.max(0.32, Math.min(1.22, ao));
    cAttr[i * 3] = shade;
    cAttr[i * 3 + 1] = shade * (0.96 + 0.06 * heightT);
    cAttr[i * 3 + 2] = shade * (0.90 + 0.10 * heightT);
  }

  g.setAttribute('normal', new THREE.BufferAttribute(nAttr, 3));
  g.setAttribute('color', new THREE.BufferAttribute(cAttr, 3));
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  }
  parts.push(g);
}

function safeMergeAndDispose(parts) {
  if (!parts.length) return null;
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Maquette 3D landscape mergeGeometries failed due to mismatched attributes');
  return merged;
}

function buildDecidTreePrototype(seed) {
  const rng = makeRng(seed);
  const barkParts = [];
  const leafParts = [];

  const splitY = 0.35 + (rng() - 0.5) * 0.06;
  const midPt = new THREE.Vector3((rng() - 0.5) * 0.04, splitY, (rng() - 0.5) * 0.04);
  addTaperedSegment(barkParts, new THREE.Vector3(0, 0, 0), midPt, 0.036, 0.020, 6);

  const tips = [];
  const nMain = 7;
  for (let i = 0; i < nMain; i++) {
    const ang = (i / nMain) * Math.PI * 2 + (rng() - 0.5) * 0.50;
    const spread = 0.18 + rng() * 0.11;
    const yTop = 0.68 + rng() * 0.24;
    const bMid = new THREE.Vector3(
      midPt.x + Math.cos(ang) * spread * 0.55,
      midPt.y + (yTop - splitY) * 0.52,
      midPt.z + Math.sin(ang) * spread * 0.55
    );
    const bEnd = new THREE.Vector3(Math.cos(ang) * spread, yTop, Math.sin(ang) * spread);
    addTaperedSegment(barkParts, midPt, bMid, 0.017, 0.010, 5);
    addTaperedSegment(barkParts, bMid, bEnd, 0.010, 0.004, 4);
    tips.push(bEnd);

    const sa = ang + (rng() < 0.5 ? -1 : 1) * (0.38 + rng() * 0.32);
    const sr = spread * (0.72 + rng() * 0.36);
    const sy = yTop - (0.04 + rng() * 0.10);
    const sEnd = new THREE.Vector3(Math.cos(sa) * sr, sy, Math.sin(sa) * sr);
    addTaperedSegment(barkParts, bMid, sEnd, 0.008, 0.003, 4);
    tips.push(sEnd);
  }

  const leader = new THREE.Vector3((rng() - 0.5) * 0.05, 0.95, (rng() - 0.5) * 0.05);
  addTaperedSegment(barkParts, midPt, leader, 0.016, 0.005, 5);
  tips.push(leader);

  const crownCenter = new THREE.Vector3(0, 0.69, 0);
  for (const t of tips) {
    for (let k = 0; k < 9; k++) {
      const off = new THREE.Vector3(
        (rng() - 0.5) * 0.20,
        (rng() - 0.45) * 0.14,
        (rng() - 0.5) * 0.20
      );
      const rad = 0.020 + rng() * 0.017;
      addSculptedCluster(leafParts, t.clone().add(off), rad, rng, crownCenter, 0.38, 1.15, 0, false);
    }
  }

  return {
    barkGeo: safeMergeAndDispose(barkParts),
    leafGeo: safeMergeAndDispose(leafParts),
  };
}

function buildSprucePrototype(seed) {
  const rng = makeRng(seed);
  const barkParts = [];
  const pineParts = [];

  addTaperedSegment(barkParts, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.94, 0), 0.034, 0.008, 6);

  const crownCenter = new THREE.Vector3(0, 0.52, 0);
  const tiers = 10;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const yT = 0.14 + f * 0.80;
    const nBoughs = Math.max(4, Math.floor(8.0 - f * 4.2));
    const rBough = (0.31 * (1.0 - f * 0.78)) * (0.92 + rng() * 0.16);
    for (let b = 0; b < nBoughs; b++) {
      const ang = (b / nBoughs) * Math.PI * 2 + t * 0.65 + (rng() - 0.5) * 0.35;
      const pStart = new THREE.Vector3(0, yT, 0);
      const pTip = new THREE.Vector3(Math.cos(ang) * rBough, yT - rBough * 0.24, Math.sin(ang) * rBough);
      addTaperedSegment(barkParts, pStart, pTip, 0.007, 0.002, 4);

      const steps = rBough > 0.16 ? 3 : 2;
      for (let s = 1; s <= steps; s++) {
        const u = s / steps;
        const pt = pStart.clone().lerp(pTip, u);
        pt.y += (rng() - 0.5) * 0.015;
        const cRad = (0.036 + rng() * 0.020) * (1.0 - f * 0.42) * (1.14 - u * 0.30);
        addSculptedCluster(pineParts, pt, cRad, rng, crownCenter, 0.40, 1.06, 0, true);
        if (u > 0.45) {
          for (const sideSgn of [-1, 1]) {
            const sa = ang + sideSgn * 0.36;
            const sp = new THREE.Vector3(
              pt.x + Math.cos(sa) * cRad * 1.15,
              pt.y - 0.005,
              pt.z + Math.sin(sa) * cRad * 1.15
            );
            addSculptedCluster(pineParts, sp, cRad * 0.85, rng, crownCenter, 0.42, 1.08, 0, true);
          }
        }
      }
    }
  }
  addSculptedCluster(pineParts, new THREE.Vector3(0, 0.97, 0), 0.042, rng, crownCenter, 0.65, 1.10, 0, true);

  return {
    barkGeo: safeMergeAndDispose(barkParts),
    pineGeo: safeMergeAndDispose(pineParts),
  };
}

function buildShrubPrototype(seed) {
  const rng = makeRng(seed);
  const parts = [];
  const center = new THREE.Vector3(0, 0.18, 0);
  for (let i = 0; i < 24; i++) {
    const a = rng() * Math.PI * 2;
    const rr = Math.pow(rng(), 0.7) * 0.36;
    const cy = 0.06 + rng() * 0.25;
    addSculptedCluster(
      parts,
      new THREE.Vector3(Math.cos(a) * rr, cy, Math.sin(a) * rr),
      0.080 + rng() * 0.055,
      rng,
      center,
      0.45,
      1.08,
      0,
      true
    );
  }
  return safeMergeAndDispose(parts);
}

function buildGrassTuftPrototype(seed) {
  const rng = makeRng(seed);
  const nBlades = 13;
  const pArr = [];
  const nArr = [];
  const cArr = [];

  const pushTri = (a, b, c, ca, cb, cc) => {
    const ab = new THREE.Vector3().subVectors(b, a);
    const ac = new THREE.Vector3().subVectors(c, a);
    const fn = new THREE.Vector3().crossVectors(ab, ac);
    if (fn.lengthSq() > 1e-10) fn.normalize();
    else fn.set(0, 1, 0);
    // Bias vertex normals skyward so miniature grass reads soft and blends cleanly into turf
    const nx = fn.x * 0.38;
    const ny = fn.y * 0.38 + 0.62;
    const nz = fn.z * 0.38;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const ux = nx / nl, uy = ny / nl, uz = nz / nl;

    pArr.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    nArr.push(ux, uy, uz, ux, uy, uz, ux, uy, uz);
    cArr.push(...ca, ...cb, ...cc);
  };

  // Warm earthy olive-straw palette matching Blender static flock (avoid pale cream spikes)
  const cBase = [0.22, 0.18, 0.09];
  const cMid = [0.42, 0.34, 0.16];
  const cTip = [0.58, 0.46, 0.22];

  for (let i = 0; i < nBlades; i++) {
    const a = (i / nBlades) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const r0 = rng() * 0.20;
    const h = 0.72 + rng() * 0.70;
    const lean = 0.22 + rng() * 0.46;
    const w = 0.024 + rng() * 0.014;
    const dx = Math.cos(a), dz = Math.sin(a);
    const px = -dz * w, pz = dx * w;

    const bL = new THREE.Vector3(dx * r0 - px, 0, dz * r0 - pz);
    const bR = new THREE.Vector3(dx * r0 + px, 0, dz * r0 + pz);
    const mR = new THREE.Vector3(dx * (r0 + lean * 0.44) + px * 0.55, h * 0.56, dz * (r0 + lean * 0.44) + pz * 0.55);
    const mL = new THREE.Vector3(dx * (r0 + lean * 0.44) - px * 0.55, h * 0.56, dz * (r0 + lean * 0.44) - pz * 0.55);
    const tip = new THREE.Vector3(dx * (r0 + lean), h, dz * (r0 + lean));

    const tint = 0.85 + rng() * 0.28;
    const tBase = cBase.map(v => v * tint);
    const tMid = cMid.map(v => v * tint);
    const tTip = cTip.map(v => v * tint);

    pushTri(bL, bR, mR, tBase, tBase, tMid);
    pushTri(bL, mR, mL, tBase, tMid, tMid);
    pushTri(mL, mR, tip, tMid, tMid, tTip);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pArr, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nArr, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cArr, 3));
  return geo;
}

function buildHandcraftedLandscape() {
  const rng = makeRng(707);

  // Materials
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x7c6a5c,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.28,
  });
  exteriorLightsOnly(barkMat);

  const birchBarkTex = makeCanvasTex(256, (g, s) => {
    const r = makeRng(212);
    g.fillStyle = '#ddd8ce';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 65; i++) {
      const y = r() * s;
      const x = r() * s;
      const w = 10 + r() * 34;
      g.fillStyle = i % 3 === 0 ? 'rgba(38,34,30,0.68)' : 'rgba(92,86,78,0.34)';
      g.fillRect(x, y, w, 2 + r() * 2);
    }
  });
  const birchBarkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: birchBarkTex,
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  exteriorLightsOnly(birchBarkMat);

  const applyFlockGrain = (mat, scale, amp) => {
    const prevOBC = mat.onBeforeCompile;
    const prevKeyFn = mat.customProgramCacheKey;
    mat.onBeforeCompile = (shader, renderer) => {
      if (prevOBC) prevOBC(shader, renderer);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vFlockWp;'
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vec4 flockWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  flockWp = instanceMatrix * flockWp;
#endif
vFlockWp = (modelMatrix * flockWp).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vFlockWp;'
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
vec3 fp1 = vFlockWp * ${scale.toFixed(2)};
vec3 fp2 = vFlockWp * ${(scale * 2.37).toFixed(2)} + vec3(1.7, 3.1, 2.3);
float n1 = (sin(fp1.x + cos(fp1.y * 1.31)) * cos(fp1.z + sin(fp1.x * 1.17)) + sin(fp1.y * 1.23 - fp1.z * 1.09)) * 0.5;
float n2 = (cos(fp2.x * 1.13 + sin(fp2.z)) * sin(fp2.y * 1.27 - cos(fp2.x)) + cos(fp2.z * 0.97 + fp2.x * 1.11)) * 0.5;
float flockGrain = 1.0 + (${amp.toFixed(3)}) * (0.58 * n1 + 0.42 * n2);
diffuseColor.rgb *= clamp(flockGrain, 0.72, 1.28);`
        );
    };
    mat.customProgramCacheKey = () =>
      `${prevKeyFn ? prevKeyFn() + '_' : ''}flock_${scale}_${amp}${mat.userData?.extLights ? '_ext' : ''}`;
    mat.needsUpdate = true;
  };

  const decidLeafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.28,
  });
  exteriorLightsOnly(decidLeafMat);
  applyFlockGrain(decidLeafMat, 14.0, 0.20);

  const pineMat = new THREE.MeshStandardMaterial({
    color: 0x224621,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
  exteriorLightsOnly(pineMat);
  applyFlockGrain(pineMat, 18.0, 0.16);

  const birchLeafMat = new THREE.MeshStandardMaterial({
    color: 0xe0aa2c,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    envMapIntensity: 0.30,
  });
  exteriorLightsOnly(birchLeafMat);

  const shrubMat = new THREE.MeshStandardMaterial({
    color: 0x2b5024,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
  exteriorLightsOnly(shrubMat);
  applyFlockGrain(shrubMat, 18.0, 0.16);

  const grassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMapIntensity: 0.26,
  });
  exteriorLightsOnly(grassMat);

  const alliumStemMat = new THREE.MeshStandardMaterial({ color: 0x3b5c2b, roughness: 0.84 });
  const alliumBloomMat = new THREE.MeshStandardMaterial({ color: 0x6c48ad, vertexColors: true, roughness: 0.76 });
  exteriorLightsOnly(alliumStemMat);
  exteriorLightsOnly(alliumBloomMat);

  // 1. Exact hero tree positions ported from render_blender_maquette.py:952-959
  const heroTrees = [
    [-28, -14, 28, false], [-15, -16, 34, true], [-3, -15, 29, false], [9, -17, 34, false],
    [21, -15, 31, true], [32, -17, 33, false], [44, -15, 31, false], [55, -14, 30, true], [64, -14, 31, false],
    [-29, -4, 29, false], [-19, -9, 27, true], [-8, -11, 28, false], [4, -11, 26, false],
    [16, -9, 27, false], [28, -10, 26, false], [40, -10, 29, true], [51, -9, 26, false], [60, -8, 29, false],
    [-29, 7, 28, false], [-25, 16, 26, true], [-29, 27, 29, false], [-28, 38, 26, false],
    [59, -1, 27, false], [64, 4, 31, true], [63, 14, 26, false], [64, 21, 24, false],
  ];

  const decidProtos = [buildDecidTreePrototype(101), buildDecidTreePrototype(202)];
  const spruceProto = buildSprucePrototype(404);

  const decidLists = [[], []];
  const pineList = [];
  heroTrees.forEach(([px, pz, hFt, isPine], idx) => {
    const py = plinthY(px, pz) - 0.14;
    const h = hFt * (0.92 + rng() * 0.16);
    const w = h * (isPine ? 0.64 : (0.78 + rng() * 0.18));
    const item = {
      x: px,
      y: py,
      z: pz,
      w,
      h,
      ry: rng() * Math.PI * 2,
      rx: (rng() - 0.5) * 0.045,
      rz: (rng() - 0.5) * 0.045,
      toneVar: 0.90 + rng() * 0.20,
      seedIdx: idx,
    };
    if (isPine) pineList.push(item);
    else decidLists[idx % 2].push(item);
  });

  const dummy = new THREE.Object3D();
  const decidInsts = decidProtos.map((proto, pIdx) => {
    const list = decidLists[pIdx];
    const barkInst = new THREE.InstancedMesh(proto.barkGeo, barkMat, list.length);
    const leafInst = new THREE.InstancedMesh(proto.leafGeo, decidLeafMat, list.length);
    barkInst.castShadow = true;
    barkInst.receiveShadow = true;
    leafInst.castShadow = true;
    leafInst.receiveShadow = true;

    list.forEach((t, i) => {
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(t.rx, t.ry, t.rz);
      dummy.scale.set(t.w, t.h, t.w);
      dummy.updateMatrix();
      barkInst.setMatrixAt(i, dummy.matrix);
      leafInst.setMatrixAt(i, dummy.matrix);
    });
    barkInst.instanceMatrix.needsUpdate = true;
    leafInst.instanceMatrix.needsUpdate = true;
    LAND.add(barkInst, leafInst);
    return { barkInst, leafInst, list };
  });

  const spruceBarkInst = new THREE.InstancedMesh(spruceProto.barkGeo, barkMat, pineList.length);
  const sprucePineInst = new THREE.InstancedMesh(spruceProto.pineGeo, pineMat, pineList.length);
  spruceBarkInst.castShadow = false;
  sprucePineInst.castShadow = true;
  sprucePineInst.receiveShadow = true;
  pineList.forEach((t, i) => {
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(t.rx, t.ry, t.rz);
    dummy.scale.set(t.w, t.h, t.w);
    dummy.updateMatrix();
    spruceBarkInst.setMatrixAt(i, dummy.matrix);
    sprucePineInst.setMatrixAt(i, dummy.matrix);
  });
  spruceBarkInst.instanceMatrix.needsUpdate = true;
  sprucePineInst.instanceMatrix.needsUpdate = true;
  LAND.add(spruceBarkInst, sprucePineInst);

  // 2. Delicate sculpted patio birches (following patio local coords)
  const patioCx = PATIO.grp ? PATIO.grp.position.x : -15.0;
  const patioCz = PATIO.grp ? PATIO.grp.position.z : 41.0;
  const patioRot = PATIO.grp ? PATIO.grp.rotation.y : 0.55;
  const cosR = Math.cos(patioRot), sinR = Math.sin(patioRot);
  const patioLocalToPlan = (lx, lz, lyFt = 0) => {
    const wx = patioCx + lx * cosR + lz * sinR;
    const wz = patioCz - lx * sinR + lz * cosR;
    return new THREE.Vector3(wx, plinthY(wx, wz) + lyFt, wz);
  };

  const birchBarkParts = [];
  const birchLeafParts = [];
  for (const [lx, lz, nStems, hBase] of [[-8.6, -5.2, 3, 17.5], [-10.2, 3.2, 2, 14.5]]) {
    for (let s = 0; s < nStems; s++) {
      const sx = lx + (s - 0.5) * 0.48;
      const sz = lz + (s % 2) * 0.40;
      const lean = (s - (nStems - 1) * 0.5) * 0.14;
      const h = hBase + s * 1.8;
      const baseW = patioLocalToPlan(sx, sz, -0.15);
      const midW = baseW.clone().add(new THREE.Vector3(-Math.sin(lean) * h * 0.65, h * 0.68, (rng() - 0.5) * 1.2));
      const topW = baseW.clone().add(new THREE.Vector3(-Math.sin(lean) * h * 0.92, h, (rng() - 0.5) * 1.6));
      addTaperedSegment(birchBarkParts, baseW, midW, 0.145, 0.078, 6);
      addTaperedSegment(birchBarkParts, midW, topW, 0.078, 0.030, 5);

      const twigFork = midW.clone().lerp(topW, 0.48);
      for (let k = 0; k < 6; k++) {
        const ta = rng() * Math.PI * 2;
        const tr = 1.8 + rng() * 2.6;
        const tip = midW.clone().lerp(topW, 0.35 + rng() * 0.65).add(
          new THREE.Vector3(Math.cos(ta) * tr, 0.5 + rng() * 2.5, Math.sin(ta) * tr)
        );
        addTaperedSegment(birchBarkParts, twigFork, tip, 0.036, 0.010, 4);
        for (let c = 0; c < 14; c++) {
          const lp = tip.clone().add(
            new THREE.Vector3((rng() - 0.5) * 2.6, (rng() - 0.42) * 1.8, (rng() - 0.5) * 2.6)
          );
          addSculptedCluster(birchLeafParts, lp, 0.14 + rng() * 0.10, rng, tip, 0.72, 1.15, 0, true);
        }
      }
    }
  }
  const birchBarkMesh = new THREE.Mesh(safeMergeAndDispose(birchBarkParts), birchBarkMat);
  birchBarkMesh.castShadow = true;
  birchBarkMesh.receiveShadow = true;
  const birchLeafMesh = new THREE.Mesh(safeMergeAndDispose(birchLeafParts), birchLeafMat);
  birchLeafMesh.castShadow = true;
  birchLeafMesh.receiveShadow = true;
  LAND.add(birchBarkMesh, birchLeafMesh);

  // 3. Delicate purple patio alliums (48 stems + 3D globular blooms)
  const alliumStemParts = [];
  const alliumBloomParts = [];
  for (let i = 0; i < 48; i++) {
    const a = rng() * Math.PI * 2;
    const rx = (12.2 + 0.4 + rng() * 1.8) * Math.cos(a);
    const rz = (6.6 + 0.4 + rng() * 1.6) * Math.sin(a);
    if (rz > 6.0 && Math.abs(rx) < 3.0) continue;
    const p0 = patioLocalToPlan(rx, rz, -0.04);
    const h = 1.4 + rng() * 1.0;
    const p1 = p0.clone().add(new THREE.Vector3((rng() - 0.5) * 0.45, h, (rng() - 0.5) * 0.45));
    addTaperedSegment(alliumStemParts, p0, p1, 0.026, 0.018, 4);
    addSculptedCluster(alliumBloomParts, p1, 0.16 + rng() * 0.09, rng, p1, 0.78, 1.12, 0, false);
  }
  const alliumStems = new THREE.Mesh(safeMergeAndDispose(alliumStemParts), alliumStemMat);
  const alliumBlooms = new THREE.Mesh(safeMergeAndDispose(alliumBloomParts), alliumBloomMat);
  alliumBlooms.castShadow = true;
  LAND.add(alliumStems, alliumBlooms);

  // 4. Sculpted foundation & patio shrubs (13 exact coordinates)
  const shrubCoords = [
    [-1.3, -3.2, 1.4], [49.9, -3.3, 1.5], [51.0, 18.9, 1.3], [-1.0, 29.2, 1.25],
    [47.9, 20.6, 1.15], [24.9, 20.2, 1.05],
    [26.5, 20.0, 0.85], [32.8, 19.8, 0.9], [39.6, 19.9, 0.85], [44.8, 20.0, 0.8],
    [4.5, 29.6, 0.85], [11.5, 29.6, 0.85], [-0.7, 23.0, 0.82],
  ];
  const shrubGeo = buildShrubPrototype(701);
  const shrubInst = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubCoords.length);
  shrubInst.castShadow = true;
  shrubInst.receiveShadow = true;
  shrubCoords.forEach(([sx, sz, sk], i) => {
    const sy = plinthY(sx, sz) - 0.06;
    const s = sk * 1.55;
    dummy.position.set(sx, sy, sz);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(s, s * 0.92, s);
    dummy.updateMatrix();
    shrubInst.setMatrixAt(i, dummy.matrix);
  });
  shrubInst.instanceMatrix.needsUpdate = true;
  LAND.add(shrubInst);

  // 5. Displaced granite boulders with slate PBR texture
  const boulderMat = new THREE.MeshStandardMaterial({
    color: 0x8c8a85,
    roughness: 0.88,
    metalness: 0.02,
    envMapIntensity: 0.35,
  });
  exteriorLightsOnly(boulderMat);
  const boulderCoords = [[25.5, 36.2, 1.3], [17.0, 33.4, 1.0], [52.5, 37.2, 1.1], [-3.5, -4.6, 1.1]];
  boulderCoords.forEach(([bx, bz, bk], idx) => {
    const g = new THREE.IcosahedronGeometry(1.48 * bk, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const w = 1.0 + 0.22 * Math.sin(vx * 1.6 + idx) * Math.cos(vz * 1.45);
      p.setXYZ(i, vx * w * 1.15, vy * w * 0.62, vz * w * 0.95);
    }
    g.computeVertexNormals();
    const bm = new THREE.Mesh(g, boulderMat);
    bm.position.set(bx, plinthY(bx, bz) + 0.20 * bk, bz);
    bm.rotation.set(0, rng() * Math.PI * 2, 0);
    bm.castShadow = true;
    bm.receiveShadow = true;
    LAND.add(bm);
  });

  // 6. Real 3D tapered curved static-grass tufts (620 desktop / 320 mobile)
  const grassTarget = LITE ? 320 : 620;
  const grassPlaces = [];
  for (let i = 0; i < 3200 && grassPlaces.length < grassTarget; i++) {
    const px = PLINTH.x0 + 1.5 + rng() * (PLINTH.x1 - PLINTH.x0 - 3.0);
    const pz = PLINTH.z0 + 1.5 + rng() * (PLINTH.z1 - PLINTH.z0 - 3.0);
    if (px > -9.5 && px < 50.5 && pz > -2.6 && pz < 19.8) continue;
    if (px > -0.5 && px < 25.0 && pz > 16.8 && pz < 31.0) continue;
    if (Math.hypot(px + 15.0, pz - 41.0) < 12.2) continue;
    if (px > 19.0 && px < 64.0 && Math.abs(pz - (30.8 + (px - 20.7) * 0.22)) < 2.3) continue;
    const clump = Math.sin(px * 0.14 + 0.7) * Math.cos(pz * 0.16 - 0.4) + Math.sin((px + pz) * 0.09);
    if (clump < -0.18 && rng() < 0.78) continue;
    grassPlaces.push([px, pz, 0.72 + rng() * 0.66, 0.78 + rng() * 0.47, rng() * Math.PI * 2]);
  }
  const grassGeo = buildGrassTuftPrototype(601);
  const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassPlaces.length);
  grassInst.castShadow = false;
  grassInst.receiveShadow = true;
  grassPlaces.forEach(([px, pz, sc, sy, rot], i) => {
    dummy.position.set(px, plinthY(px, pz) - 0.03, pz);
    dummy.rotation.set(0, rot, 0);
    dummy.scale.set(sc, sc * sy, sc);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
  });
  grassInst.instanceMatrix.needsUpdate = true;
  LAND.add(grassInst);

  // 7. Season reactivity matching maquette materials & restoring patio bluestone after outdoor-living.js
  const seasonPalettes = {
    fall:   [0x7d2317, 0xa83e18, 0xcc6c1b, 0xe09f24, 0xb65418, 0x8f2e19],
    spring: [0x588c34, 0x6ba244, 0x4f7f2d, 0x7cb556, 0x60963b],
    summer: [0x3c6b26, 0x4b7d31, 0x325a20, 0x568b38, 0x43712b],
    winter: [0x6f6259],
  };

  const applyMaquetteSeason = name => {
    const sName = seasonPalettes[name] ? name : 'fall';
    const pal = seasonPalettes[sName];
    const tmpCol = new THREE.Color();

    const isWinter = sName === 'winter';
    decidInsts.forEach(({ leafInst, list }) => {
      leafInst.visible = !isWinter;
      if (!isWinter) {
        list.forEach((t, i) => {
          tmpCol.setHex(pal[t.seedIdx % pal.length]).multiplyScalar(t.toneVar);
          leafInst.setColorAt(i, tmpCol);
        });
        if (leafInst.instanceColor) leafInst.instanceColor.needsUpdate = true;
      }
    });

    sprucePineInst.material.color.setHex(isWinter ? 0x2f4d2d : 0x224621);
    birchLeafMesh.visible = !isWinter;
    birchLeafMat.color.setHex((sName === 'spring' || sName === 'summer') ? 0x7da442 : 0xe0aa2c);

    alliumStems.visible = !isWinter;
    alliumBlooms.visible = !isWinter;

    shrubInst.material.color.setHex(
      isWinter ? 0x3b4832 : sName === 'spring' ? 0x3f6e30 : sName === 'summer' ? 0x2e5924 : 0x2b5024
    );
    grassMat.color.setHex(
      isWinter ? 0xc2bcb0 : sName === 'spring' ? 0x9dc270 : sName === 'summer' ? 0x8db25a : 0xffffff
    );

    // outdoor-living.js applySeason() resets brickMat.roughness to 0.9 before calling RT.onSeasonUpdate
    if (PATIO.brickMat) {
      PATIO.brickMat.color.setHex(0x9ca8b8);
      PATIO.brickMat.roughness = 0.76;
      PATIO.brickMat.metalness = 0.0;
    }
    if (PATIO.mortarMat) PATIO.mortarMat.roughness = 0.95;

    if (twigs) twigs.visible = false;
    if (trunks) trunks.visible = false;
    if (canopies) canopies.visible = false;
    if (cones) cones.visible = false;
    if (PLANTS.meshes) {
      if (PLANTS.meshes[0]) PLANTS.meshes[0].visible = false;
      if (PLANTS.meshes[1]) PLANTS.meshes[1].visible = false;
      if (PLANTS.meshes[2]) PLANTS.meshes[2].visible = false;
    }
    if (PLANTS.boulders) PLANTS.boulders.visible = false;
    if (CAR) {
      if (CAR.car) CAR.car.visible = false;
      if (CAR.cable) CAR.cable.visible = false;
      if (CAR.plug) CAR.plug.visible = false;
      if (Array.isArray(CAR.chargerMeshes)) CAR.chargerMeshes.forEach(m => { if (m) m.visible = false; });
    }
    if (MATS.roof) { MATS.roof.color.setHex(0x5c181f); MATS.roof.roughness = 0.38; MATS.roof.metalness = 0.28; }
    if (MATS.siding) MATS.siding.color.setHex(0x6a261f);
    if (MATS.sidingWood) MATS.sidingWood.color.setHex(0xe6d2ad);

    markShadows();
    wake(6);
  };

  return { barkMat, boulderMat, applyMaquetteSeason };
}

/* =====================================================================
   6. IDEMPOTENT STUDIO LIGHTING, INTERIOR LED GLOW & POST-PROCESSING
   ===================================================================== */
function setupStudioLights(envs) {
  const ledLights = [];
  const addLed = (parent, x, y, z, dist = 16) => {
    const L = new THREE.PointLight(0xffa642, 4.0, dist, 1.7);
    L.position.set(x, y, z);
    parent.add(L);
    ledLights.push(L);
  };
  addLed(G.loft, 32.0, LV.LOFT + 5.2, 11.4, 18); // Upper shed dormer bedroom cozy glow
  addLed(G.ground, 9.5, 4.4, 21.8, 15);           // Living room pavilion
  addLed(G.ground, 8.8, 5.4, 8.5, 16);            // Kitchen / dining

  // Small warm pendant bulb inside dormer visible through reflective acrylic windows
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe4b8,
    emissive: 0xffb24c,
    emissiveIntensity: 3.4,
    roughness: 0.25,
  });
  const dormerBulb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), bulbMat);
  dormerBulb.position.set(32.0, LV.LOFT + 6.4, 12.0);
  G.loft.add(dormerBulb);

  const glCtx = renderer.getContext();
  const dbgExt = glCtx?.getExtension?.('WEBGL_debug_renderer_info');
  const glRen = (dbgExt ? glCtx.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) : glCtx?.getParameter?.(glCtx?.RENDERER)) || '';
  const isSoftGL = /SwiftShader|llvmpipe|Software/i.test(glRen);
  const sz = isSoftGL ? 1024 : (LITE ? 1536 : 3072);
  sun.shadow.mapSize.set(sz, sz);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 18, bottom: -18, near: 1, far: 78 });
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.018;
  sun.shadow.radius = 3.5;
  sun.shadow.camera.updateProjectionMatrix();
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }

  if (isSoftGL && Array.isArray(nightRig)) {
    nightRig.forEach(item => {
      if (!item?.L?.castShadow) return;
      item.L.castShadow = !!item.L.userData?.ext;
      if (item.L.castShadow && item.L.shadow) {
        item.L.shadow.mapSize.set(128, 128);
        if (item.L.shadow.map) { item.L.shadow.map.dispose(); item.L.shadow.map = null; }
      }
    });
  }

  fill.position.set(18, 13, -14);

  const syncStudioLighting = () => {
    const night = RT.nightOn;
    renderer.toneMappingExposure = night ? 1.12 : 1.02;
    scene.environment = night ? envs.nightEnvTex : envs.dayEnvTex;

    const showLoft = state.floors !== 'ground';
    const isOpenCut = state.walls === 'cutaway' || !state.roof;
    dormerBulb.visible = showLoft;

    if (night) {
      fill.visible = false;
      fill.intensity = 0;
      bulbMat.emissiveIntensity = 1.6;
      ledLights.forEach(L => { L.visible = false; L.intensity = 0; });
    } else {
      // Idempotent day studio balance (do not compound sun/hemi across repeated calls)
      hemi.color.setHex(0xfbf7f0);
      hemi.groundColor.setHex(0xbca88e);
      hemi.intensity = 0.62;
      sun.intensity = 2.65;
      fill.visible = true;
      fill.color.setHex(0xdce6f5);
      fill.intensity = 0.44;
      const cutScale = isOpenCut ? 0.35 : 1.0;
      bulbMat.emissiveIntensity = showLoft ? 3.2 : 0;
      ledLights[0].visible = showLoft;
      ledLights[0].intensity = (showLoft ? 5.8 : 0) * cutScale;
      ledLights[1].visible = true;
      ledLights[1].intensity = 4.0 * cutScale;
      ledLights[2].visible = true;
      ledLights[2].intensity = 3.2 * cutScale;
    }
  };

  const syncStudioTheme = () => {
    const bgHex = RT.nightOn ? 0x161c28 : 0xdcd7cf;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.Fog(bgHex, 68, 128);
    syncStudioLighting();
  };

  return { syncStudioLighting, syncStudioTheme };
}

const MaquetteOpticsShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1600, 900) },
    uBlurStrength: { value: 1.0 },
    uVignette: { value: 0.11 },
    uGrain: { value: 0.010 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uRes;
    uniform float uBlurStrength;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      float band = abs(vUv.y - 0.50);
      float coc = smoothstep(0.24, 0.50, band) * uBlurStrength;
      vec3 col = texture2D(tDiffuse, vUv).rgb;

      if (coc > 0.002) {
        vec2 texel = (1.0 / uRes) * (coc * 1.8);
        vec3 acc = col * 0.16;
        acc += texture2D(tDiffuse, clamp(vUv + vec2( 0.288,  0.000) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2(-0.301,  0.296) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2( 0.044, -0.517) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2( 0.369,  0.483) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2(-0.677, -0.143) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2( 0.556, -0.520) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2(-0.088,  0.822) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2(-0.640,  0.618) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2( 0.946,  0.041) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2(-0.660, -0.751) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2(-0.012, -1.036) * texel, 0.001, 0.999)).rgb * 0.07;
        acc += texture2D(tDiffuse, clamp(vUv + vec2( 0.742,  0.755) * texel, 0.001, 0.999)).rgb * 0.07;
        col = acc;
      }

      col = mix(col, col * vec3(1.015, 1.005, 0.988), smoothstep(0.35, 1.2, dot(col, vec3(0.333))));
      vec2 q = vUv - 0.5;
      float vig = 1.0 - dot(q, q) * uVignette * 2.2;
      col *= clamp(vig, 0.72, 1.0);
      float g = (hash12(gl_FragCoord.xy) - 0.5) * uGrain;
      col = max(vec3(0.0), col + g);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

async function initPostProcessing() {
  const [
    { EffectComposer },
    { RenderPass },
    { UnrealBloomPass },
    { ShaderPass },
    { OutputPass },
  ] = await Promise.all([
    import('three/addons/postprocessing/EffectComposer.js'),
    import('three/addons/postprocessing/RenderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'),
    import('three/addons/postprocessing/ShaderPass.js'),
    import('three/addons/postprocessing/OutputPass.js'),
  ]);

  const sz = new THREE.Vector2();
  renderer.getSize(sz);
  let lastPR = renderer.getPixelRatio();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const glCtx = renderer.getContext();
  const dbgExt = glCtx?.getExtension?.('WEBGL_debug_renderer_info');
  const glRen = (dbgExt ? glCtx.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) : glCtx?.getParameter?.(glCtx?.RENDERER)) || '';
  const isSoftGL = /SwiftShader|llvmpipe|Software/i.test(glRen);

  const rt = new THREE.WebGLRenderTarget(
    Math.max(1, Math.round(sz.x * lastPR)),
    Math.max(1, Math.round(sz.y * lastPR)),
    {
      type: THREE.HalfFloatType,
      samples: (isWebGL2 && !LITE && !isSoftGL) ? 4 : 0,
    }
  );

  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(lastPR);
  composer.setSize(sz.x, sz.y);

  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(sz.x, sz.y), 0.14, 0.45, 0.90);
  const opticsPass = new ShaderPass(MaquetteOpticsShader);
  const outputPass = new OutputPass();

  composer.addPass(renderPass);
  if (!LITE) composer.addPass(bloomPass);
  composer.addPass(opticsPass);
  composer.addPass(outputPass);

  const syncSize = (w, h) => {
    const curPR = renderer.getPixelRatio();
    lastPR = curPR;
    if (!w || !h) {
      renderer.getSize(sz);
      w = sz.x;
      h = sz.y;
    }
    composer.setPixelRatio(curPR);
    composer.setSize(w, h);
    bloomPass.resolution.set(w, h);
    opticsPass.uniforms.uRes.value.set(Math.max(1, w * curPR), Math.max(1, h * curPR));
  };

  RT.onResize = syncSize;
  RT.renderScene = () => {
    if (Math.abs(renderer.getPixelRatio() - lastPR) > 0.01) syncSize();
    opticsPass.uniforms.uBlurStrength.value = WALK.on ? 0.0 : 1.0;
    composer.render();
  };
  syncSize(sz.x, sz.y);
  wake(10);
}

/* =====================================================================
   PUBLIC INITIALIZER
   ===================================================================== */
export function initMaquetteStyle() {
  if (THREE.AgXToneMapping !== undefined) renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.02;

  // Frame initial landing camera to match the clean macro architectural view
  HOME.pos.set(76 * FT, 42 * FT, 68 * FT);
  HOME.target.set(-0.5, 0.2, 1.5);
  camera.position.copy(HOME.pos);
  controls.target.copy(HOME.target);
  controls.update();

  const envs = buildStudioEnvironmentFallback();
  const aoUniforms = createSharedAoUniforms();

  buildStandingSeamRibs();
  hideDefaultLandscape();

  const plinthData = buildPlinthAndTable();
  const landData = buildHandcraftedLandscape();
  const { syncStudioLighting, syncStudioTheme } = setupStudioLights(envs);

  RT.onSunUpdate = syncStudioLighting;
  RT.onThemeUpdate = syncStudioTheme;
  RT.onSeasonUpdate = name => landData.applyMaquetteSeason(name);

  upgradeMaterials({}, { ...plinthData, ...landData }, aoUniforms);
  landData.applyMaquetteSeason(state.season);
  syncStudioTheme();
  markShadows();

  RT.maquetteReady = Promise.all([
    loadMaquetteAssets(envs).then(tex => {
      upgradeMaterials(tex, { ...plinthData, ...landData }, aoUniforms);
      landData.applyMaquetteSeason(state.season);
      syncStudioLighting();
      markShadows();
      wake(10);
    }),
    initPostProcessing(),
  ]).catch(err => {
    console.warn('Maquette async setup fallback:', err);
  });
}
