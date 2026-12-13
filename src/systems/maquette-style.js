// Opt-in Tactile Museum Maquette style (?style=maquette):
// Real 360° studio HDRI IBL, photographed CC0 PBR textures, 3D standing-seam roof ribs,
// tight sculpted gallery plinth with baked contact AO on a warm oak tabletop,
// airy alpha-cutout trees/spruces/birches/shrubs with dappled shadows, wispy grass, and subtle bloom + tilt-shift optics.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LV, LITE, roofTop } from '../config/constants.js';
import { RT, WALK, state, nightRig, markShadows, wake } from '../core/state.js';
import { MATS, M, exteriorLightsOnly } from '../core/materials.js';
import { G } from '../house/site-and-floors.js';
import { SKYLIGHTS, SKY_Z } from '../house/loft-and-roof.js';
import { hemi, sun, fill } from '../house/lighting.js';
import { LAND, PATIO_AT, terrainY, trunks, canopies, twigs, cones, PLANTS, CAR } from '../landscape/terrain-and-trees.js';
import { PATIO } from '../landscape/outdoor-living.js';
import { renderer, scene, camera } from '../core/renderer.js';

// Tighter museum plinth in plan feet (house, decks, patio, stepping stones, foreground bollards)
const PLINTH = {
  x0: -34,
  x1: 72,
  z0: -24,
  z1: 60,
  yBase: LV.GRADE - 6.0,
  trayH: 2.2,
  trayOut: 1.6,
};

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function makeRng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function bleedAlphaRGB(ctx, size, fallbackRGB) {
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const [fr, fg, fb] = fallbackRGB;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 12) {
      d[i] = fr;
      d[i + 1] = fg;
      d[i + 2] = fb;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function makeCanvasTex(px, draw, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  draw(c.getContext('2d'), px);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

function plinthY(x, z) {
  const padY = LV.GRADE - 0.04;
  const houseD = Math.max(0, Math.abs(x - 21) - 30, Math.abs(z - 14) - 18);
  const patioD = Math.max(0, Math.hypot(x - PATIO_AT[0], z - PATIO_AT[1]) - 14);
  const pathD = Math.max(0, Math.hypot((x - 42) * 0.48, z - 35) - 12);
  const dClear = Math.min(houseD, patioD, pathD);
  if (dClear <= 0.01) return padY;

  const tRaw = terrainY(x, z) - LV.GRADE;
  const k = smoothstep(0, 14, dClear);
  const northLift = Math.max(0, (-6 - z) / 20) * 3.8;
  const edgeWave = Math.sin(x * 0.095) * Math.cos(z * 0.115) * 0.6;
  const h = Math.max(0, tRaw * 0.65 + northLift + edgeWave * k);
  return padY + Math.min(7.4, h * k);
}

/* =====================================================================
   1. REAL STUDIO HDRI & CC0 PHOTOGRAPHED PBR TEXTURE LOADING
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

  const loadTex = async (file, srgb) => {
    const t = await loader.loadAsync(`assets/maquette/${file}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = maxAniso;
    return t;
  };

  const texSpecs = {
    grassDiff:   ['ground_grass_diff.webp', true],
    grassNor:    ['ground_grass_nor.webp', false],
    grassRough:  ['ground_grass_rough.webp', false],
    gravelDiff:  ['ground_gravel_diff.webp', true],
    gravelNor:   ['ground_gravel_nor.webp', false],
    gravelRough: ['ground_gravel_rough.webp', false],
    cedarDiff:   ['wood_cedar_diff.webp', true],
    cedarNor:    ['wood_cedar_nor.webp', false],
    cedarRough:  ['wood_cedar_rough.webp', false],
    sidingDiff:  ['wood_siding_diff.webp', true],
    sidingNor:   ['wood_siding_nor.webp', false],
    sidingRough: ['wood_siding_rough.webp', false],
    oakDiff:     ['wood_oak_diff.webp', true],
    oakNor:      ['wood_oak_nor.webp', false],
    oakRough:    ['wood_oak_rough.webp', false],
    slateDiff:   ['stone_slate_diff.webp', true],
    slateNor:    ['stone_slate_nor.webp', false],
    slateRough:  ['stone_slate_rough.webp', false],
    barkDiff:    ['bark_diff.webp', true],
    barkNor:     ['bark_nor.webp', false],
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
    Object.entries(texSpecs).map(async ([k, [f, srgb]]) => [k, await loadTex(f, srgb)])
  );
  await hdrPromise;
  return Object.fromEntries(entries);
}

/* =====================================================================
   2. PHOTOGRAPHED ARCHITECTURAL PBR MATERIALS + ROOF RIBS
   ===================================================================== */
function makeCloneTex(tex, rx, ry) {
  const c = tex.clone();
  c.repeat.set(rx, ry);
  c.needsUpdate = true;
  return c;
}

function upgradeMaterials(tex, refs) {
  // Let every material inherit scene.environment (the real studio HDRI) instead of renderer.js's 256x128 gradient
  for (const m of Object.values(MATS)) {
    if (m && m.envMap) {
      m.envMap = null;
      m.needsUpdate = true;
    }
  }

  // Pale cedar / Japanese cypress wing siding (vertical planks)
  if (MATS.sidingWood && tex.cedarDiff) {
    const m = MATS.sidingWood;
    m.color.setHex(0xe5cfa9);
    m.map = tex.cedarDiff;
    m.normalMap = tex.cedarNor;
    m.normalScale.set(0.65, 0.65);
    m.roughnessMap = tex.cedarRough;
    m.roughness = 0.85;
    m.envMapIntensity = 0.72;
    m.needsUpdate = true;
  }

  // Burgundy / oxblood vertical board-and-batten siding
  if (MATS.siding && tex.sidingDiff) {
    const m = MATS.siding;
    m.color.setHex(0x6c2b21);
    m.map = tex.sidingDiff;
    m.normalMap = tex.sidingNor;
    m.normalScale.set(0.75, 0.75);
    m.roughnessMap = tex.sidingRough;
    m.roughness = 0.86;
    m.envMapIntensity = 0.62;
    m.needsUpdate = true;
  }

  // Cedar exterior deck boards
  if (MATS.deck && tex.cedarDiff) {
    const m = MATS.deck;
    m.color.setHex(0xc8a77f);
    m.map = tex.cedarDiff;
    m.normalMap = tex.cedarNor;
    m.normalScale.set(0.55, 0.55);
    m.roughnessMap = tex.cedarRough;
    m.roughness = 0.82;
    m.envMapIntensity = 0.60;
    m.needsUpdate = true;
  }

  // Standing-seam metal roof & soffits catching real HDRI highlights
  const seamBmp = makeCanvasTex(512, (g, s) => {
    g.fillStyle = '#dcdcdc';
    g.fillRect(0, 0, s, s);
    const n = 3, w = s / n;
    for (let i = 0; i < n; i++) {
      const x = i * w;
      g.fillStyle = '#363636';
      g.fillRect(x, 0, 5, s);
      g.fillStyle = '#ffffff';
      g.fillRect(x + 5, 0, 5, s);
    }
  }, { srgb: false });
  for (const name of ['roof', 'soffit']) {
    const m = MATS[name];
    if (!m) continue;
    m.color.setHex(0x7a2a30);
    m.bumpMap = seamBmp;
    m.bumpScale = 0.028;
    m.roughness = 0.34;
    m.metalness = 0.42;
    m.envMapIntensity = 1.25;
    m.needsUpdate = true;
  }

  // Matte EPDM flat roof membrane
  if (MATS.membrane) {
    MATS.membrane.color.setHex(0x2d2d2e);
    MATS.membrane.roughness = 0.92;
    MATS.membrane.envMapIntensity = 0.45;
    MATS.membrane.needsUpdate = true;
  }

  // Perimeter ballast gravel
  if (MATS.gravel && tex.gravelDiff) {
    MATS.gravel.color.setHex(0xbdb5a8);
    MATS.gravel.map = tex.gravelDiff;
    MATS.gravel.normalMap = tex.gravelNor;
    MATS.gravel.normalScale.set(0.85, 0.85);
    MATS.gravel.roughnessMap = tex.gravelRough;
    MATS.gravel.roughness = 0.96;
    MATS.gravel.envMapIntensity = 0.35;
    MATS.gravel.needsUpdate = true;
  }

  // Reflective dark acrylic glazing showing HDRI studio highlights + glowing interiors
  if (MATS.glass) {
    MATS.glass.color.setHex(0x1d252b);
    MATS.glass.roughness = 0.04;
    MATS.glass.metalness = 0.16;
    MATS.glass.opacity = 0.34;
    MATS.glass.envMapIntensity = 2.35;
    MATS.glass.needsUpdate = true;
  }

  // Bluestone patio & carved stepping-stone slabs (tiled fine slate stone surface)
  if (PATIO.brickMat && tex.slateDiff) {
    PATIO.brickMat.color.setHex(0xf2f6fa);
    PATIO.brickMat.map = makeCloneTex(tex.slateDiff, 0.42, 0.42);
    PATIO.brickMat.normalMap = makeCloneTex(tex.slateNor, 0.42, 0.42);
    PATIO.brickMat.normalScale.set(0.55, 0.55);
    PATIO.brickMat.roughnessMap = makeCloneTex(tex.slateRough, 0.42, 0.42);
    PATIO.brickMat.roughness = 0.78;
    PATIO.brickMat.envMapIntensity = 0.55;
    PATIO.brickMat.needsUpdate = true;
  }
  if (PATIO.mortarMat && tex.gravelDiff) {
    PATIO.mortarMat.color.setHex(0x88847c);
    PATIO.mortarMat.map = makeCloneTex(tex.gravelDiff, 5, 3);
    PATIO.mortarMat.normalMap = makeCloneTex(tex.gravelNor, 5, 3);
    PATIO.mortarMat.normalScale.set(0.5, 0.5);
    PATIO.mortarMat.roughness = 0.95;
    PATIO.mortarMat.needsUpdate = true;
  }
  const stoneMesh = PLANTS.meshes && PLANTS.meshes[3];
  if (stoneMesh?.material && tex.slateDiff) {
    stoneMesh.material.color.setHex(0xd0d6dc);
    stoneMesh.material.map = makeCloneTex(tex.slateDiff, 0.52, 0.28);
    stoneMesh.material.normalMap = makeCloneTex(tex.slateNor, 0.52, 0.28);
    stoneMesh.material.normalScale.set(0.65, 0.65);
    stoneMesh.material.roughnessMap = makeCloneTex(tex.slateRough, 0.52, 0.28);
    stoneMesh.material.roughness = 0.80;
    stoneMesh.material.flatShading = false;
    stoneMesh.material.envMapIntensity = 0.55;
    stoneMesh.material.needsUpdate = true;
  }

  // Upgrade plinth, oak tray, tabletop, bark & boulders with loaded CC0 maps
  if (refs) {
    const { plinthMat, plinthUniforms, trayMat, tableMat, barkMat, boulderMat } = refs;
    if (plinthMat && tex.grassDiff) {
      plinthMat.map = makeCloneTex(tex.grassDiff, 11, 9);
      plinthMat.normalMap = makeCloneTex(tex.grassNor, 11, 9);
      plinthMat.normalScale.set(0.75, 0.75);
      plinthMat.roughnessMap = makeCloneTex(tex.grassRough, 11, 9);
      plinthUniforms.uGravelMap.value = tex.gravelDiff;
      plinthUniforms.uHasPbrMaps.value = 1.0;
      plinthMat.needsUpdate = true;
    }
    if (trayMat && tex.oakDiff) {
      trayMat.color.setHex(0xdcb98f);
      trayMat.map = makeCloneTex(tex.oakDiff, 2, 1);
      trayMat.normalMap = makeCloneTex(tex.oakNor, 2, 1);
      trayMat.normalScale.set(0.45, 0.45);
      trayMat.roughnessMap = makeCloneTex(tex.oakRough, 2, 1);
      trayMat.roughness = 0.56;
      trayMat.needsUpdate = true;
    }
    if (tableMat && tex.oakDiff) {
      tableMat.color.setHex(0xe4d4bd);
      tableMat.map = makeCloneTex(tex.oakDiff, 22, 22);
      tableMat.normalMap = makeCloneTex(tex.oakNor, 22, 22);
      tableMat.normalScale.set(0.28, 0.28);
      tableMat.roughnessMap = makeCloneTex(tex.oakRough, 22, 22);
      tableMat.roughness = 0.72;
      tableMat.needsUpdate = true;
    }
    if (barkMat && tex.barkDiff) {
      barkMat.color.setHex(0xb49f8b);
      barkMat.map = tex.barkDiff;
      barkMat.normalMap = tex.barkNor;
      barkMat.normalScale.set(0.7, 0.7);
      barkMat.needsUpdate = true;
    }
    if (boulderMat && tex.slateDiff) {
      boulderMat.color.setHex(0xa8a69e);
      boulderMat.map = makeCloneTex(tex.slateDiff, 0.9, 0.9);
      boulderMat.normalMap = makeCloneTex(tex.slateNor, 0.9, 0.9);
      boulderMat.normalScale.set(0.8, 0.8);
      boulderMat.roughnessMap = makeCloneTex(tex.slateRough, 0.9, 0.9);
      boulderMat.needsUpdate = true;
    }
  }
}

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

/* =====================================================================
   3. SCULPTED MUSEUM PLINTH, BLENDED SOIL/AO SHADER, OAK TRAY & TABLETOP
   ===================================================================== */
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
    // Hide the 4th bollard (parking/EV charger bollard at [73.5, 40.5]) so nothing floats outside x1=72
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

  // Hide boxy EV car and charger assembly in maquette mode for clean foreground architecture
  if (CAR) {
    if (CAR.car) CAR.car.visible = false;
    if (CAR.cable) CAR.cable.visible = false;
    if (CAR.plug) CAR.plug.visible = false;
    if (Array.isArray(CAR.chargerMeshes)) {
      CAR.chargerMeshes.forEach(m => { if (m) m.visible = false; });
    }
  }

  // Strip simple default birch trunks & crowns inside PATIO.grp before batchGroupDeep runs
  if (PATIO.grp) {
    for (const child of PATIO.grp.children.slice()) {
      if (child.isMesh && child.material?.color?.getHex() === 0xEDEBE4) PATIO.grp.remove(child);
    }
  }
  if (PATIO.crowns) {
    for (const c of PATIO.crowns) if (c.parent) c.parent.remove(c);
  }
}

function buildMacroControlMap(aoProps = []) {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const rnd = makeRng(241);

  const toU = x => (x - PLINTH.x0) / (PLINTH.x1 - PLINTH.x0);
  const toV = z => (z - PLINTH.z0) / (PLINTH.z1 - PLINTH.z0);
  const px = x => toU(x) * S;
  const py = z => toV(z) * S;
  const sx = dx => (dx / (PLINTH.x1 - PLINTH.x0)) * S;
  const sy = dz => (dz / (PLINTH.z1 - PLINTH.z0)) * S;

  // Base fill: R=0 (grass/moss), G=128 (neutral tone), B=255 (full ambient illumination)
  g.fillStyle = 'rgb(0,128,255)';
  g.fillRect(0, 0, S, S);

  // R-channel canvas: organic dirt/gravel clearing around house, patio & stepping-stone trail
  const rC = document.createElement('canvas');
  rC.width = rC.height = S;
  const rg = rC.getContext('2d');
  rg.fillStyle = '#000000';
  rg.fillRect(0, 0, S, S);

  const paintClearBlob = (wx, wz, rx, rz, rot = 0, str = 0.85) => {
    rg.save();
    rg.translate(px(wx), py(wz));
    rg.rotate(rot);
    rg.scale(sx(rx), sy(rz));
    const gr = rg.createRadialGradient(0, 0, 0.25, 0, 0, 1);
    gr.addColorStop(0, `rgba(255,255,255,${str})`);
    gr.addColorStop(0.55, `rgba(255,255,255,${str * 0.58})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    rg.fillStyle = gr;
    rg.beginPath();
    rg.arc(0, 0, 1, 0, Math.PI * 2);
    rg.fill();
    rg.restore();
  };

  paintClearBlob(23, 14, 34, 21, 0.05, 0.72); // Main house yard pad
  paintClearBlob(PATIO_AT[0], PATIO_AT[1], 18, 13, 0.55, 0.78); // Patio apron
  // Softly undulating footpath + meadow wear spots
  const pathPts = [[20.5, 31], [28, 33], [38, 34], [50, 35.8], [62, 39.2], [70, 44]];
  for (let i = 0; i < pathPts.length; i++) {
    const [wx, wz] = pathPts[i];
    paintClearBlob(wx, wz, 8.5, 6.2, 0.2, 0.65);
  }
  // Organic mottled edge erosion across whole clearing
  for (let i = 0; i < 240; i++) {
    const wx = PLINTH.x0 + rnd() * (PLINTH.x1 - PLINTH.x0);
    const wz = PLINTH.z0 + rnd() * (PLINTH.z1 - PLINTH.z0);
    const nearClear = Math.hypot((wx - 20) * 0.5, wz - 22) < 28 || Math.hypot(wx - PATIO_AT[0], wz - PATIO_AT[1]) < 22;
    paintClearBlob(wx, wz, 3 + rnd() * 6, 2.5 + rnd() * 5, rnd() * 3, nearClear ? 0.42 : 0.16);
  }

  // G-channel canvas: warm straw vs cool olive moss variation
  const gC = document.createElement('canvas');
  gC.width = gC.height = S;
  const gg = gC.getContext('2d');
  gg.fillStyle = '#808080';
  gg.fillRect(0, 0, S, S);
  for (let i = 0; i < 260; i++) {
    const cx = rnd() * S, cy = rnd() * S, rad = 24 + rnd() * 75;
    const gr = gg.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad);
    const v = i % 2 === 0 ? 225 : 42;
    gr.addColorStop(0, `rgba(${v},${v},${v},0.26)`);
    gr.addColorStop(1, 'rgba(128,128,128,0)');
    gg.fillStyle = gr;
    gg.beginPath();
    gg.arc(cx, cy, rad, 0, Math.PI * 2);
    gg.fill();
  }

  // B-channel canvas: crisp baked contact AO under house, patio, stepping stones, boulders, shrubs & trees
  const bC = document.createElement('canvas');
  bC.width = bC.height = S;
  const bg = bC.getContext('2d');
  bg.fillStyle = '#ffffff';
  bg.fillRect(0, 0, S, S);

  // Batch rectangular AO shapes onto a compact 256x256 offscreen canvas and upscale smoothly
  const BS = 256;
  const bSmall = document.createElement('canvas');
  bSmall.width = bSmall.height = BS;
  const bsg = bSmall.getContext('2d');
  bsg.clearRect(0, 0, BS, BS);

  const aoRect = (x0, z0, x1, z1, alpha) => {
    bsg.fillStyle = `rgba(0,0,0,${alpha})`;
    bsg.fillRect(toU(x0) * BS, toV(z0) * BS, (x1 - x0) / (PLINTH.x1 - PLINTH.x0) * BS, (z1 - z0) / (PLINTH.z1 - PLINTH.z0) * BS);
  };
  aoRect(-0.5, -0.5, 48.6, 17.5, 0.78);  // Main house
  aoRect(-8.5, -0.5, -0.3, 17.5, 0.65);   // West deck
  aoRect(1.5, 17.3, 17.5, 27.5, 0.72);    // Living wing
  aoRect(17.3, 17.3, 24.2, 30.0, 0.64);   // Entry porch + steps

  // Exact stepping stone AO from PLANTS.meshes[3] matrices
  const stoneMesh = PLANTS.meshes && PLANTS.meshes[3];
  if (stoneMesh && stoneMesh.isInstancedMesh) {
    const tmpM = new THREE.Matrix4();
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
    const euler = new THREE.Euler();
    for (let i = 0; i < stoneMesh.count; i++) {
      stoneMesh.getMatrixAt(i, tmpM);
      tmpM.decompose(pos, quat, scl);
      euler.setFromQuaternion(quat);
      bsg.save();
      bsg.translate(toU(pos.x) * BS, toV(pos.z) * BS);
      bsg.rotate(-euler.y);
      bsg.fillStyle = 'rgba(0,0,0,0.72)';
      const w = (2.7 * scl.x) / (PLINTH.x1 - PLINTH.x0) * BS;
      const h = (1.35 * scl.z) / (PLINTH.z1 - PLINTH.z0) * BS;
      bsg.fillRect(-w * 0.5, -h * 0.5, w, h);
      bsg.restore();
    }
  }

  bg.save();
  bg.filter = 'blur(4px)';
  bg.drawImage(bSmall, 0, 0, S, S);
  bg.restore();

  const paintRadialAO = (wx, wz, rx, rz, rot = 0, alpha = 0.5) => {
    bg.save();
    bg.translate(px(wx), py(wz));
    bg.rotate(rot);
    bg.scale(sx(rx), sy(rz));
    const gr = bg.createRadialGradient(0, 0, 0.25, 0, 0, 1);
    gr.addColorStop(0, `rgba(0,0,0,${alpha})`);
    gr.addColorStop(0.6, `rgba(0,0,0,${alpha * 0.52})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    bg.fillStyle = gr;
    bg.beginPath();
    bg.arc(0, 0, 1, 0, Math.PI * 2);
    bg.fill();
    bg.restore();
  };

  // Brick/bluestone patio perimeter AO
  paintRadialAO(PATIO_AT[0], PATIO_AT[1], 13.4, 8.2, 0.55, 0.62);

  // Contact AO under every boulder, shrub, birch cluster & tree base
  for (const { x, z, rx, rz, alpha } of aoProps) {
    paintRadialAO(x, z, rx * 1.35, (rz ?? rx) * 1.35, 0, alpha);
  }

  // Pack R, G, B cleanly into final linear control texture
  const rD = rg.getImageData(0, 0, S, S).data;
  const gD = gg.getImageData(0, 0, S, S).data;
  const bD = bg.getImageData(0, 0, S, S).data;
  const out = g.createImageData(S, S);
  const od = out.data;
  for (let i = 0; i < od.length; i += 4) {
    od[i] = rD[i];
    od[i + 1] = gD[i];
    od[i + 2] = bD[i];
    od[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.NoColorSpace;
  map.anisotropy = 8;
  return map;
}

function buildPlinthAndTable() {
  const { x0, x1, z0, z1, yBase, trayH, trayOut } = PLINTH;
  const W = x1 - x0, D = z1 - z0;
  const nx = 96, nz = 76;

  // 1. Sculpted topographic plinth top with blended CC0 grass/gravel + macro contact AO shader
  const topGeo = new THREE.PlaneGeometry(W, D, nx, nz);
  topGeo.rotateX(-Math.PI / 2);
  topGeo.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
  const pos = topGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, plinthY(pos.getX(i), pos.getZ(i)));
  }
  topGeo.computeVertexNormals();

  const fallbackTex = makeCanvasTex(64, (g, s) => {
    g.fillStyle = '#8b7754';
    g.fillRect(0, 0, s, s);
  });
  const plinthUniforms = {
    uGravelMap: { value: fallbackTex },
    uMacroMap: { value: fallbackTex },
    uPlinthBounds: { value: new THREE.Vector4(x0, z0, W, D) },
    uSeasonTint: { value: new THREE.Color(1, 1, 1) },
    uHasPbrMaps: { value: 0.0 },
  };

  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: fallbackTex,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.32,
  });
  plinthMat.userData.extLights = true;
  plinthMat.customProgramCacheKey = () => 'maquettePlinth';
  plinthMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, plinthUniforms);

    // Chained exteriorLightsOnly behavior
    let lightChunk = THREE.ShaderChunk.lights_fragment_begin
      .replace('for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ )', 'for ( int i = 0; i < 0; i ++ )');
    if (LITE) {
      lightChunk = lightChunk.replace(
        /(for \( int i = 0; i < NUM_SPOT_LIGHTS; i \+\+ \) \{)([\s\S]*?)(\n\t\})/,
        '$1\n\t\t#if ( UNROLLED_LOOP_INDEX < 6 )\n$2\n\t\t#endif$3'
      );
    } else {
      lightChunk = lightChunk.replace('for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ )', 'for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ )');
    }

    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform vec4 uPlinthBounds;\nvarying vec2 vWorldUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvWorldUv = vec2((transformed.x - uPlinthBounds.x) / uPlinthBounds.z, 1.0 - (transformed.z - uPlinthBounds.y) / uPlinthBounds.w);`);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D uGravelMap;\nuniform sampler2D uMacroMap;\nuniform vec3 uSeasonTint;\nuniform float uHasPbrMaps;\nvarying vec2 vWorldUv;`)
      .replace('#include <map_fragment>', `
        #ifdef USE_MAP
          vec4 grassCol1 = texture2D( map, vMapUv );
          vec4 grassCol2 = texture2D( map, vMapUv * 0.43 + vec2(0.37, 0.61) );
          vec3 grassMix = mix(grassCol1.rgb, grassCol2.rgb, 0.35);
          vec3 gravelCol = texture2D( uGravelMap, vWorldUv * vec2(17.0, 14.0) ).rgb;
          vec4 macro = texture2D( uMacroMap, vWorldUv );
          vec3 seasonGrass = grassMix * mix(vec3(0.84, 0.79, 0.70), vec3(1.18, 1.08, 0.88), macro.g) * uSeasonTint;
          vec3 dirtBase = gravelCol * vec3(0.95, 0.88, 0.78);
          vec3 blended = mix(seasonGrass, dirtBase, macro.r * uHasPbrMaps);
          diffuseColor.rgb *= blended;
        #endif
      `)
      .replace('#include <aomap_fragment>', `
        #include <aomap_fragment>
        float contactAO = mix(0.24, 1.0, texture2D( uMacroMap, vWorldUv ).b);
        reflectedLight.indirectDiffuse *= contactAO;
        reflectedLight.directDiffuse *= mix(0.45, 1.0, texture2D( uMacroMap, vWorldUv ).b);
      `)
      .replace('#include <lights_fragment_begin>', lightChunk);
  };

  const plinthTop = new THREE.Mesh(topGeo, plinthMat);
  plinthTop.receiveShadow = true;
  plinthTop.castShadow = false;
  plinthTop.name = 'maquettePlinthTop';
  LAND.add(plinthTop);

  // 2. Sculpted matte charcoal museum-board plinth edge walls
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
    color: 0x22201e,
    roughness: 0.78,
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
    color: 0xd4b288,
    roughness: 0.56,
    metalness: 0.0,
    envMapIntensity: 0.60,
  });
  exteriorLightsOnly(trayMat);
  const trayY0 = yBase - trayH;
  const trayY1 = yBase + 0.55;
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

  // 4. Warm natural wood studio gallery tabletop fading smoothly into studio backdrop
  const tableAlpha = makeCanvasTex(256, (g, s) => {
    g.fillStyle = '#000000';
    g.fillRect(0, 0, s, s);
    const gr = g.createRadialGradient(s * 0.5, s * 0.5, s * 0.28, s * 0.5, s * 0.5, s * 0.49);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.55, '#d8d8d8');
    gr.addColorStop(1, '#000000');
    g.fillStyle = gr;
    g.fillRect(0, 0, s, s);
  }, { repeat: false, srgb: false });
  const tableMat = new THREE.MeshStandardMaterial({
    color: 0xe4d4bd,
    alphaMap: tableAlpha,
    transparent: true,
    roughness: 0.72,
    metalness: 0.0,
    envMapIntensity: 0.38,
  });
  exteriorLightsOnly(tableMat);
  const tableMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(W + 140, D + 120).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, trayY0, (z0 + z1) / 2),
    tableMat
  );
  tableMesh.receiveShadow = true;
  LAND.add(tableMesh);

  const shTex = makeCanvasTex(256, (g, s) => {
    g.clearRect(0, 0, s, s);
    g.filter = 'blur(16px)';
    g.fillStyle = 'rgba(20,16,12,0.52)';
    g.fillRect(26, 26, s - 52, s - 52);
  }, { repeat: false });
  const shMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(W + trayOut * 2 + 24, D + trayOut * 2 + 24)
      .rotateX(-Math.PI / 2)
      .translate((x0 + x1) / 2 + 2.2, trayY0 + 0.03, (z0 + z1) / 2 + 2.2),
    new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })
  );
  LAND.add(shMesh);

  return { plinthMat, plinthUniforms, tableMat, sideMat, trayMat };
}

/* =====================================================================
   4. AIRY BOTANICAL SCALE-MODEL TREES, SPRUCES, BIRCHES & WISPY GRASS
   ===================================================================== */
function makeBotanicalFoliageTextures() {
  // 1. Airy botanical leaf-sprig cluster (slender interior twigs + tiny elliptical leaves + sky gaps)
  const leafSprigTex = makeCanvasTex(512, (g, s) => {
    const rnd = makeRng(307);
    g.clearRect(0, 0, s, s);

    // Fine internal dark woody twigs branching out from lower-center
    g.strokeStyle = 'rgb(74,62,52)';
    g.lineCap = 'round';
    const twigEnds = [];
    for (let i = 0; i < 8; i++) {
      const ang = -Math.PI * 0.5 + (i - 3.5) * 0.42 + (rnd() - 0.5) * 0.25;
      const len = s * (0.24 + rnd() * 0.16);
      const sx = s * 0.5 + (rnd() - 0.5) * 18;
      const sy = s * 0.72 + (rnd() - 0.5) * 16;
      const ex = sx + Math.cos(ang) * len;
      const ey = sy + Math.sin(ang) * len;
      g.lineWidth = 3.2;
      g.beginPath();
      g.moveTo(sx, sy);
      g.quadraticCurveTo((sx + ex) * 0.5 + (rnd() - 0.5) * 18, (sy + ey) * 0.5 - 10, ex, ey);
      g.stroke();
      twigEnds.push([ex, ey], [(sx + ex) * 0.5, (sy + ey) * 0.5]);
    }

    // Sub-clusters of ~460 individual small pointed elliptical leaves around twig tips (zero opaque blob spheres)
    for (let i = 0; i < 460; i++) {
      const [cx, cy] = twigEnds[i % twigEnds.length];
      const rad = Math.pow(rnd(), 0.7) * 54;
      const a = rnd() * Math.PI * 2;
      const lx = Math.max(14, Math.min(s - 14, cx + Math.cos(a) * rad));
      const ly = Math.max(14, Math.min(s - 14, cy + Math.sin(a) * rad * 0.86));
      const rx = 2.6 + rnd() * 3.0;
      const ry = rx * (1.35 + rnd() * 0.65);
      const rot = rnd() * Math.PI * 2;
      const tipLight = 1 - Math.min(1, Math.hypot(lx - s * 0.5, ly - s * 0.5) / (s * 0.5));
      const v = Math.max(138, Math.min(254, Math.round(168 + rnd() * 76 + (1 - tipLight) * 16)));
      g.save();
      g.translate(lx, ly);
      g.rotate(rot);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath();
      g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    bleedAlphaRGB(g, s, [205, 195, 175]);
  }, { repeat: false });

  // 2. Lush feathered spruce bough-frond alpha texture (base stem left -> tapering needle tip right)
  const spruceFrondTex = makeCanvasTex(512, (g, s) => {
    const rnd = makeRng(311);
    g.clearRect(0, 0, s, s);

    const drawNeedles = (x0, y0, x1, y1, widthPx, count) => {
      const dx = x1 - x0, dy = y1 - y0, baseA = Math.atan2(dy, dx);
      g.strokeStyle = 'rgb(96,86,68)';
      g.lineWidth = Math.max(2.5, widthPx * 0.16);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();

      for (let i = 0; i < count; i++) {
        const t = i / count;
        const bx = x0 + dx * t, by = y0 + dy * t;
        const nLen = widthPx * (0.48 + 0.60 * Math.sin(t * Math.PI * 0.88 + 0.15));
        for (const sgn of [-1, 1]) {
          const na = baseA + sgn * (0.42 + rnd() * 0.48);
          const v = Math.round(176 + t * 52 + rnd() * 27);
          g.strokeStyle = `rgb(${Math.min(255, v)},${Math.min(255, v + 10)},${Math.min(255, v)})`;
          g.lineWidth = 3.2 + rnd() * 2.0;
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(bx, by);
          g.lineTo(bx + Math.cos(na) * nLen, by + Math.sin(na) * nLen);
          g.stroke();
        }
      }
    };

    const cy = s * 0.5;
    drawNeedles(10, cy, s - 12, cy, 62, 68);
    for (let k = 0; k < 12; k++) {
      const f = 0.05 + k * 0.075;
      const sx = 16 + (s - 36) * f;
      const span = (1 - f * 0.68) * (s * 0.39);
      for (const sgn of [-1, 1]) {
        const ex = sx + span * 0.85;
        const ey = cy + sgn * span * (0.66 + rnd() * 0.25);
        drawNeedles(sx, cy, ex, ey, 34 * (1 - f * 0.45), 26);
      }
    }
    bleedAlphaRGB(g, s, [96, 134, 96]);
  }, { repeat: false });

  // 3. Fine wispy dry-meadow static-grass tuft texture
  const grassTex = makeCanvasTex(256, (g, s) => {
    const rnd = makeRng(317);
    g.clearRect(0, 0, s, s);
    for (let i = 0; i < 52; i++) {
      const x0 = s * (0.30 + rnd() * 0.40);
      const lean = (x0 - s * 0.5) * (1.05 + rnd() * 1.1) + (rnd() - 0.5) * 32;
      const h = s * (0.40 + rnd() * 0.52);
      const v = 205 + Math.round(rnd() * 50);
      g.strokeStyle = `rgb(${v},${v},${v})`;
      g.lineWidth = 2.0 + rnd() * 2.2;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x0, s);
      g.quadraticCurveTo(x0 + lean * 0.42, s - h * 0.55, x0 + lean, s - h);
      g.stroke();
    }
    bleedAlphaRGB(g, s, [205, 185, 130]);
  }, { repeat: false });

  // 4. Crisp white birch bark texture with horizontal dark lenticels
  const birchBark = makeCanvasTex(256, (g, s) => {
    const rnd = makeRng(331);
    g.fillStyle = '#eeeae2';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) {
      const v = 216 + Math.round(rnd() * 28);
      g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.35)`;
      g.fillRect(0, rnd() * s, s, 2 + rnd() * 5);
    }
    for (let i = 0; i < 130; i++) {
      g.fillStyle = `rgba(36,32,30,${0.4 + rnd() * 0.45})`;
      g.fillRect(rnd() * s, rnd() * s, 8 + rnd() * 36, 1.4 + rnd() * 2.4);
    }
  });

  return { leafSprigTex, spruceFrondTex, grassTex, birchBark };
}

function buildScaleModelTreePrototypes() {
  const rnd = makeRng(349);

  // Cupped 2x2 subdivided botanical card so cards never read as flat rigid squares
  const makeBentCard = (w, h) => {
    const g = new THREE.PlaneGeometry(w, h, 2, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i);
      const bend = -((vx / (w * 0.5)) ** 2 + (vy / (h * 0.5)) ** 2) * (w * 0.14);
      p.setZ(i, bend);
    }
    return g;
  };

  // Deciduous airy branched tree prototype (trunk + 7 limbs + 16 twigs + ~42 spherical-normal leaf-sprig cards)
  const makeDecidVariant = (variantSeed, cardCount = 42, scaleSpread = 1.0) => {
    const vr = makeRng(variantSeed);
    const trunkParts = [];
    const cardParts = [];

    const addSeg = (p0, p1, r0, r1) => {
      const a = new THREE.Vector3(...p0), b = new THREE.Vector3(...p1);
      const dir = b.clone().sub(a), len = dir.length();
      const g = new THREE.CylinderGeometry(r1, r0, len, 7);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
      const mid = a.clone().add(b).multiplyScalar(0.5);
      g.translate(mid.x, mid.y, mid.z);
      trunkParts.push(g);
    };

    const splitY = 0.36 + vr() * 0.08;
    addSeg([0, 0, 0], [0.015, splitY, 0.01], 0.036, 0.022);

    const clusterCenters = [];
    const nBranches = 7;
    for (let i = 0; i < nBranches; i++) {
      const ang = (i / nBranches) * Math.PI * 2 + (vr() - 0.5) * 0.45;
      const spread = (0.16 + vr() * 0.13) * scaleSpread;
      const topY = 0.70 + vr() * 0.22;
      const mx = Math.cos(ang) * spread * 0.55;
      const mz = Math.sin(ang) * spread * 0.55;
      const my = splitY + (topY - splitY) * 0.52;
      addSeg([0, splitY, 0], [mx, my, mz], 0.017, 0.010);

      const tx = Math.cos(ang) * spread;
      const tz = Math.sin(ang) * spread;
      addSeg([mx, my, mz], [tx, topY, tz], 0.010, 0.004);
      clusterCenters.push([tx, topY, tz], [mx * 1.15, my + 0.08, mz * 1.15]);

      // Forked secondary twig
      const a2 = ang + (vr() < 0.5 ? 0.55 : -0.55);
      const sx = mx + Math.cos(a2) * 0.11 * scaleSpread;
      const sz = mz + Math.sin(a2) * 0.11 * scaleSpread;
      const sy = topY - 0.03 + (vr() - 0.5) * 0.08;
      addSeg([mx, my, mz], [sx, sy, sz], 0.008, 0.003);
      clusterCenters.push([sx, sy, sz]);
    }
    addSeg([0, splitY, 0], [0.01, 0.90, -0.01], 0.018, 0.006);
    clusterCenters.push([0, 0.92, 0], [0.04, 0.78, -0.04], [-0.04, 0.76, 0.05]);

    const crownCenter = new THREE.Vector3(0, 0.72, 0);
    const nDir = new THREE.Vector3();
    for (let c = 0; c < cardCount; c++) {
      const [bx, by, bz] = clusterCenters[c % clusterCenters.length];
      const cw = (0.28 + vr() * 0.14) * scaleSpread;
      const card = makeBentCard(cw, cw * (0.86 + vr() * 0.22));
      card.rotateY(vr() * Math.PI * 2);
      card.rotateX((vr() - 0.5) * 1.25);
      card.rotateZ((vr() - 0.5) * 0.65);
      const ox = bx + (vr() - 0.5) * 0.12 * scaleSpread;
      const oy = by + (vr() - 0.45) * 0.09;
      const oz = bz + (vr() - 0.5) * 0.12 * scaleSpread;
      card.translate(ox, oy, oz);

      const cp = card.attributes.position;
      const cn = card.attributes.normal;
      const cols = new Float32Array(cp.count * 3);
      const v = new THREE.Vector3();
      for (let vi = 0; vi < cp.count; vi++) {
        v.fromBufferAttribute(cp, vi);
        // Spherical volumetric crown normals so overlapping cards shade smoothly as one leafy volume
        nDir.set(v.x - crownCenter.x, (v.y - crownCenter.y * 0.85) + 0.18, v.z - crownCenter.z).normalize();
        cn.setXYZ(vi, nDir.x, nDir.y, nDir.z);
        const rCenter = Math.hypot(v.x - crownCenter.x, (v.y - crownCenter.y) * 0.85, v.z - crownCenter.z);
        const topLift = smoothstep(0.48, 1.02, v.y);
        const ao = Math.max(0.48, Math.min(1.08, 0.54 + rCenter * 1.15 + topLift * 0.34));
        cols[vi * 3] = cols[vi * 3 + 1] = cols[vi * 3 + 2] = ao;
      }
      card.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      cardParts.push(card);
    }

    const trunkGeo = mergeGeometries(trunkParts.map(g => (g.index ? g.toNonIndexed() : g)), false);
    const cardGeo = mergeGeometries(cardParts, false);
    for (const arr of [trunkParts, cardParts]) arr.forEach(g => g.dispose());
    return { trunkGeo, cardGeo };
  };

  // Lush scale-model spruce from central bark trunk + 74 overlapping pitched frond cards + dense inner needle core
  const makeSpruceGeo = () => {
    const frondParts = [];
    const total = 74;
    const v = new THREE.Vector3();
    const nDir = new THREE.Vector3();

    // Inner needle-textured dark green core so zero hollow skeleton gaps show inside
    const core = new THREE.ConeGeometry(0.18, 0.78, 9, 1).translate(0, 0.54, 0);
    const cpCore = core.attributes.position;
    const cCols = new Float32Array(cpCore.count * 3);
    for (let vi = 0; vi < cpCore.count; vi++) {
      const ao = 0.42 + smoothstep(0.15, 0.95, cpCore.getY(vi)) * 0.35;
      cCols[vi * 3] = cCols[vi * 3 + 1] = cCols[vi * 3 + 2] = ao;
    }
    core.setAttribute('color', new THREE.BufferAttribute(cCols, 3));
    frondParts.push(core);

    for (let i = 0; i < total; i++) {
      const f = i / (total - 1);
      const yBase = 0.13 + f * 0.84;
      const ang = i * 2.39996 + (rnd() - 0.5) * 0.22;
      const len = (0.37 * (1 - f * 0.80)) * (0.9 + rnd() * 0.2);
      const wid = len * 1.12;

      const g = new THREE.PlaneGeometry(len, wid, 3, 1);
      const p = g.attributes.position;
      const cols = new Float32Array(p.count * 3);
      for (let vi = 0; vi < p.count; vi++) {
        const tx = p.getX(vi) + len * 0.5;
        const u = tx / (len || 1);
        const py = p.getY(vi);
        const droop = -0.18 * len * (u * u) - Math.abs(py) * 0.22;
        p.setXYZ(vi, tx, droop, py);
        const ao = 0.52 + u * 0.44 + f * 0.16;
        cols[vi * 3] = cols[vi * 3 + 1] = cols[vi * 3 + 2] = Math.min(1.08, ao);
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      g.rotateX((rnd() - 0.5) * 0.42);
      g.rotateZ(-0.28 + f * 0.14);
      g.rotateY(ang);
      g.translate(0, yBase, 0);

      const np = g.attributes.position;
      const nn = g.attributes.normal;
      for (let vi = 0; vi < np.count; vi++) {
        v.fromBufferAttribute(np, vi);
        nDir.set(v.x, 0.22, v.z).normalize();
        nn.setXYZ(vi, nDir.x, nDir.y, nDir.z);
      }
      frondParts.push(g);
    }

    for (let k = 0; k < 2; k++) {
      const tip = new THREE.PlaneGeometry(0.11, 0.16).translate(0, 0.98, 0).rotateY(k * Math.PI * 0.5);
      const cp = tip.attributes.position;
      const cols = new Float32Array(cp.count * 3).fill(1.04);
      tip.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      frondParts.push(tip);
    }

    const spruceGeo = mergeGeometries(frondParts, false);
    frondParts.forEach(g => g.dispose());
    const spruceTrunkGeo = new THREE.CylinderGeometry(0.012, 0.038, 0.92, 7).translate(0, 0.46, 0);
    return { spruceGeo, spruceTrunkGeo };
  };

  // Rich 14-card airy leaf-sprig shrub geometry
  const makeShrubGeo = () => {
    const parts = [];
    const nDir = new THREE.Vector3();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + rnd() * 0.4;
      const r = i < 4 ? 0.16 : 0.38 + rnd() * 0.18;
      const cw = i < 4 ? 1.25 : 0.98 + rnd() * 0.28;
      const g = makeBentCard(cw, cw * 0.85);
      g.rotateY(a + rnd() * 0.6);
      g.rotateX((rnd() - 0.5) * 1.15);
      g.translate(Math.cos(a) * r, 0.44 + (i < 4 ? 0.18 : rnd() * 0.14), Math.sin(a) * r);
      const gp = g.attributes.position, gn = g.attributes.normal;
      const cols = new Float32Array(gp.count * 3);
      for (let vi = 0; vi < gp.count; vi++) {
        const vx = gp.getX(vi), vy = gp.getY(vi), vz = gp.getZ(vi);
        nDir.set(vx, vy + 0.35, vz).normalize();
        gn.setXYZ(vi, nDir.x, nDir.y, nDir.z);
        const ao = Math.max(0.62, Math.min(1.08, 0.64 + vy * 0.62));
        cols[vi * 3] = cols[vi * 3 + 1] = cols[vi * 3 + 2] = ao;
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      parts.push(g);
    }
    const geo = mergeGeometries(parts, false);
    parts.forEach(g => g.dispose());
    return geo;
  };

  // Wispy 3-plane crossed static-grass tuft with upward+outward normals (so tufts catch bright sunlight warmly!)
  const makeGrassTuftGeo = () => {
    const p1 = new THREE.PlaneGeometry(1.15, 0.90).translate(0, 0.43, 0);
    const p2 = p1.clone().rotateY(Math.PI * 0.33);
    const p3 = p1.clone().rotateY(Math.PI * 0.67);
    const geo = mergeGeometries([p1, p2, p3], false);
    p1.dispose(); p2.dispose(); p3.dispose();
    const gp = geo.attributes.position;
    const gn = geo.attributes.normal;
    const cols = new Float32Array(gp.count * 3);
    const nDir = new THREE.Vector3();
    for (let vi = 0; vi < gp.count; vi++) {
      const vx = gp.getX(vi), vy = gp.getY(vi), vz = gp.getZ(vi);
      nDir.set(vx * 0.45, 0.92, vz * 0.45).normalize();
      gn.setXYZ(vi, nDir.x, nDir.y, nDir.z);
      const ao = 0.68 + smoothstep(0.0, 0.85, vy) * 0.40;
      cols[vi * 3] = cols[vi * 3 + 1] = cols[vi * 3 + 2] = ao;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  };

  return {
    decidA: makeDecidVariant(353, 44, 1.0),
    decidB: makeDecidVariant(367, 42, 0.96),
    birchCrown: makeDecidVariant(379, 40, 0.88),
    ...makeSpruceGeo(),
    shrubGeo: makeShrubGeo(),
    grassTuftGeo: makeGrassTuftGeo(),
  };
}

function keepUpwardFoliageNormals(m) {
  if (!m) return;
  m.userData.extLights = true;
  m.customProgramCacheKey = () => 'extLightsFoliageUp';
  m.onBeforeCompile = sh => {
    let chunk = THREE.ShaderChunk.lights_fragment_begin
      .replace('for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ )', 'for ( int i = 0; i < 0; i ++ )');
    if (LITE) {
      chunk = chunk.replace(
        /(for \( int i = 0; i < NUM_SPOT_LIGHTS; i \+\+ \) \{)([\s\S]*?)(\n\t\})/,
        '$1\n\t\t#if ( UNROLLED_LOOP_INDEX < 6 )\n$2\n\t\t#endif$3'
      );
    } else {
      chunk = chunk.replace('for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ )', 'for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ )');
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_fragment_begin>', chunk)
      .replace('float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;', 'float faceDirection = 1.0;');
  };
  m.needsUpdate = true;
}

function buildHandcraftedLandscape(plinthData) {
  const tex = makeBotanicalFoliageTextures();
  const protos = buildScaleModelTreePrototypes();
  const rnd = makeRng(401);

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4e41,
    roughness: 0.94,
    envMapIntensity: 0.25,
  });
  const cardMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.leafSprigTex,
    alphaTest: 0.44,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });
  const cardDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex.leafSprigTex,
    alphaTest: 0.44,
  });
  const spruceMat = new THREE.MeshStandardMaterial({
    color: 0x3b633f,
    map: tex.spruceFrondTex,
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  const spruceDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: tex.spruceFrondTex,
    alphaTest: 0.38,
  });
  const shrubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.leafSprigTex,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.90,
    envMapIntensity: 0.38,
  });
  const grassTuftMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.grassTex,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.92,
    envMapIntensity: 0.35,
  });
  exteriorLightsOnly(barkMat);
  for (const m of [cardMat, spruceMat, shrubMat, grassTuftMat]) keepUpwardFoliageNormals(m);

  // 1. Place airy scale-model trees inside the tighter plinth margins
  const treeSpots = [];
  const tooClose = (x, z, list, minD) => list.some(p => Math.hypot(p.x - x, p.z - z) < minD);
  const heroBorder = [
    // North woodland ridge behind house
    [-25, -14, 31, false], [-15, -17, 36, true], [-4, -15, 30, false], [8, -17, 36, false],
    [20, -15, 32, true], [31, -17, 35, false], [43, -15, 33, false], [55, -14, 31, true], [65, -15, 34, false],
    [-29, -6, 32, false], [-19, -9, 29, true], [-9, -11, 30, false], [4, -11, 28, false],
    [16, -9, 29, false], [28, -10, 27, false], [40, -10, 30, true], [51, -9, 28, false], [61, -9, 32, false],
    // West flank behind patio
    [-29, 5, 31, false], [-25, 16, 28, true], [-30, 27, 32, false], [-28, 39, 29, false],
    // East flank (kept north of south-east cutaway/hero corridor so east gable stays clean)
    [59, -2, 29, false], [67, 2, 33, true], [64, 12, 27, false], [66, 18, 28, true],
  ];
  for (const [x, z, h, pine] of heroBorder) {
    if (x < PLINTH.x0 + 3.5 || x > PLINTH.x1 - 3.5 || z < PLINTH.z0 + 3.5 || z > PLINTH.z1 - 3.5) continue;
    treeSpots.push({ x, z, y: plinthY(x, z) - 0.15, h: h * (0.92 + rnd() * 0.18), pine, k: rnd(), variant: rnd() < 0.5 ? 0 : 1 });
  }
  for (let i = 0; i < 90 && treeSpots.length < 36; i++) {
    const x = PLINTH.x0 + 4 + rnd() * (PLINTH.x1 - PLINTH.x0 - 8);
    const z = PLINTH.z0 + 4 + rnd() * 19;
    if (x > -8 && x < 54 && z > -7 && z < 24) continue;
    if (tooClose(x, z, treeSpots, 8.6)) continue;
    treeSpots.push({ x, z, y: plinthY(x, z) - 0.15, h: 25 + rnd() * 12, pine: rnd() < 0.25, k: rnd(), variant: i % 2 });
  }

  const decidA = treeSpots.filter(t => !t.pine && t.variant === 0);
  const decidB = treeSpots.filter(t => !t.pine && t.variant === 1);
  const pines = treeSpots.filter(t => t.pine);

  const inst = (geo, mat, count, cast = true, depthMat = null) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    m.castShadow = cast;
    m.receiveShadow = true;
    if (depthMat) m.customDepthMaterial = depthMat;
    m.count = count;
    LAND.add(m);
    return m;
  };

  const mTrA = inst(protos.decidA.trunkGeo, barkMat, decidA.length);
  const mCdA = inst(protos.decidA.cardGeo, cardMat, decidA.length, true, cardDepthMat);

  const mTrB = inst(protos.decidB.trunkGeo, barkMat, decidB.length);
  const mCdB = inst(protos.decidB.cardGeo, cardMat, decidB.length, true, cardDepthMat);

  const mPineTr = inst(protos.spruceTrunkGeo, barkMat, pines.length);
  const mPine = inst(protos.spruceGeo, spruceMat, pines.length, true, spruceDepthMat);

  const dummy = new THREE.Object3D();
  const placeDecid = (list, mTr, mCd) => {
    list.forEach((t, i) => {
      const w = t.h * (0.72 + t.k * 0.25);
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set((rnd() - 0.5) * 0.04, t.k * Math.PI * 2, (rnd() - 0.5) * 0.04);
      dummy.scale.set(w, t.h, w);
      dummy.updateMatrix();
      mTr.setMatrixAt(i, dummy.matrix);
      mCd.setMatrixAt(i, dummy.matrix);
    });
  };
  placeDecid(decidA, mTrA, mCdA);
  placeDecid(decidB, mTrB, mCdB);

  pines.forEach((t, i) => {
    const w = t.h * (0.60 + t.k * 0.20);
    dummy.position.set(t.x, t.y, t.z);
    dummy.rotation.set(0, t.k * Math.PI * 2, 0);
    dummy.scale.set(w, t.h * 1.05, w);
    dummy.updateMatrix();
    mPineTr.setMatrixAt(i, dummy.matrix);
    mPine.setMatrixAt(i, dummy.matrix);
  });

  // 2. Hero delicate multi-stem white patio birches with airy golden crowns
  const birchBarkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.birchBark,
    roughness: 0.85,
    envMapIntensity: 0.28,
  });
  exteriorLightsOnly(birchBarkMat);

  const birchCrowns = [];
  const birchDefs = [
    { bx: -9.6, bz: -5.6, stems: 3, hBase: 21, crScale: 19.5, crY: 16.5 },
    { bx: -11.4, bz: 3.6, stems: 2, hBase: 17.5, crScale: 15.5, crY: 13.8 },
  ];
  const addBirchLimb = (p0, p1, r0, r1) => {
    const a = new THREE.Vector3(...p0), b = new THREE.Vector3(...p1);
    const dir = b.clone().sub(a), len = dir.length();
    const g = new THREE.CylinderGeometry(r1, r0, len, 7);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
    const mid = a.clone().add(b).multiplyScalar(0.5);
    g.translate(mid.x, mid.y, mid.z);
    const m = new THREE.Mesh(g, birchBarkMat);
    m.castShadow = m.receiveShadow = true;
    PATIO.grp.add(m);
  };
  for (const bd of birchDefs) {
    for (let k = 0; k < bd.stems; k++) {
      const lean = (k - (bd.stems - 1) / 2) * 0.14;
      const h = bd.hBase + k * 2.1;
      const sx = bd.bx + (k - 0.5) * 0.52;
      const sz = bd.bz + (k % 2) * 0.42;
      const topX = sx - Math.sin(lean) * h;
      const topY = Math.cos(lean) * h;
      addBirchLimb([sx, 0, sz], [topX, topY * 0.72, sz], 0.18, 0.10);
      addBirchLimb([topX, topY * 0.72, sz], [topX - Math.sin(lean) * 2.3, topY, sz + (k - 1) * 0.7], 0.10, 0.04);
      addBirchLimb([topX, topY * 0.70, sz], [topX + 1.9, topY * 0.94, sz - 1.5], 0.065, 0.022);
      addBirchLimb([topX, topY * 0.76, sz], [topX - 1.7, topY * 0.96, sz + 1.7], 0.055, 0.020);
    }
    const crownGrp = new THREE.Group();
    crownGrp.position.set(bd.bx, bd.crY - 9.2, bd.bz);
    crownGrp.scale.set(bd.crScale, bd.crScale * 0.90, bd.crScale);
    const cd = new THREE.Mesh(protos.birchCrown.cardGeo, cardMat.clone());
    cd.castShadow = true;
    cd.receiveShadow = true;
    cd.customDepthMaterial = cardDepthMat;
    cd.userData.noMerge = true;
    crownGrp.add(cd);
    PATIO.grp.add(crownGrp);
    birchCrowns.push({ grp: crownGrp, cdMat: cd.material });
  }
  PATIO.crowns.length = 0;

  // 3. Textured sculpted garden boulders
  const boulderMat = new THREE.MeshStandardMaterial({
    color: 0x9b9990,
    roughness: 0.92,
    envMapIntensity: 0.35,
  });
  exteriorLightsOnly(boulderMat);
  const boulderSpecs = [[25.5, 36.2, 1.3], [17.0, 33.4, 1.0], [52.5, 37.2, 1.1], [-3.5, -4.6, 1.1]];
  for (const [bx, bz, bk] of boulderSpecs) {
    const bg = new THREE.SphereGeometry(1, 12, 9);
    const gp = bg.attributes.position;
    for (let vi = 0; vi < gp.count; vi++) {
      const vx = gp.getX(vi), vy = gp.getY(vi), vz = gp.getZ(vi);
      const w = 1 + 0.18 * Math.sin(vx * 3.1 + bx) * Math.cos(vz * 2.9 + bz);
      gp.setXYZ(vi, vx * w, vy * w, vz * w);
    }
    bg.computeVertexNormals();
    const bm = new THREE.Mesh(bg, boulderMat);
    bm.position.set(bx, plinthY(bx, bz) + 0.22 * bk, bz);
    bm.rotation.set(rnd(), rnd() * 3, rnd() * 0.3);
    bm.scale.set(1.45 * bk, 0.72 * bk, 1.2 * bk);
    bm.castShadow = true;
    bm.receiveShadow = true;
    LAND.add(bm);
  }

  // 4. Airy miniature shrubs & ferns clustered organically around foundation & patio
  const shrubList = [];
  for (const [x, z, k] of [[-1.3, -3.2, 1.5], [49.9, -3.3, 1.6], [51.0, 18.9, 1.4], [-1.0, 29.2, 1.3], [47.9, 20.6, 1.2], [24.9, 20.2, 1.1]]) {
    shrubList.push({ x, z, k, kind: 'evergreen' });
  }
  const fernClusters = [
    [26.2, 19.8, 1.0], [27.4, 20.2, 0.85], [32.4, 19.7, 1.05], [33.8, 20.1, 0.85],
    [39.4, 19.9, 1.0], [44.2, 19.7, 0.95], [45.6, 20.2, 0.82],
    [3.8, 29.5, 0.95], [5.1, 29.9, 0.82], [11.2, 29.6, 1.0], [14.8, 29.4, 0.88],
    [-0.6, 20.1, 0.9], [-0.9, 24.4, 0.95], [-0.5, 25.8, 0.82],
  ];
  for (const [fx, fz, fk] of fernClusters) {
    shrubList.push({ x: fx, z: fz, k: fk, kind: rnd() < 0.72 ? 'fern' : 'evergreen' });
  }

  const mShrubs = inst(protos.shrubGeo, shrubMat, shrubList.length, true, cardDepthMat);
  shrubList.forEach((s, i) => {
    dummy.position.set(s.x, plinthY(s.x, s.z) - 0.04, s.z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.set(s.k, s.k * (0.82 + rnd() * 0.24), s.k);
    dummy.updateMatrix();
    mShrubs.setMatrixAt(i, dummy.matrix);
  });

  // 5. Wispy straw-gold static-grass tufts scattered in natural drifts across the plinth
  const tuftList = [];
  for (let i = 0; i < 1900 && tuftList.length < 900; i++) {
    const x = PLINTH.x0 + 1.8 + rnd() * (PLINTH.x1 - PLINTH.x0 - 3.6);
    const z = PLINTH.z0 + 1.8 + rnd() * (PLINTH.z1 - PLINTH.z0 - 3.6);
    if (x > -9.2 && x < 50.2 && z > -2.4 && z < 19.4) continue;
    if (x > -0.2 && x < 24.8 && z > 17.0 && z < 30.8) continue;
    if (Math.hypot(x - PATIO_AT[0], z - PATIO_AT[1]) < 12.2) continue;
    if (Math.abs(z - (30.8 + (x - 20.7) * 0.22)) < 2.2 && x > 19 && x < 64) continue;
    const clump = Math.sin(x * 0.14 + 0.7) * Math.cos(z * 0.16 - 0.4) + Math.sin((x + z) * 0.09);
    if (clump < -0.20 && rnd() < 0.76) continue;
    tuftList.push({ x, z, s: 0.8 + rnd() * 0.9, k: rnd() });
  }
  const mTufts = inst(protos.grassTuftGeo, grassTuftMat, tuftList.length, false);
  tuftList.forEach((t, i) => {
    dummy.position.set(t.x, plinthY(t.x, t.z) - 0.02, t.z);
    dummy.rotation.set(0, t.k * Math.PI * 2, 0);
    dummy.scale.set(t.s, t.s * (0.82 + t.k * 0.55), t.s);
    dummy.updateMatrix();
    mTufts.setMatrixAt(i, dummy.matrix);
  });

  // 6. Populate baked ground contact AO directly beneath every tree, birch cluster, shrub, and boulder!
  const aoProps = [
    ...boulderSpecs.map(([x, z, k]) => ({ x, z, rx: 1.7 * k, rz: 1.45 * k, alpha: 0.62, blur: 5 })),
    ...shrubList.map(s => ({ x: s.x, z: s.z, rx: 1.25 * s.k, rz: 1.25 * s.k, alpha: 0.54, blur: 4 })),
    ...treeSpots.map(t => ({ x: t.x, z: t.z, rx: t.pine ? 4.2 : 5.2, rz: t.pine ? 4.2 : 5.2, alpha: 0.46, blur: 10 })),
    { x: PATIO_AT[0] - 9.5, z: PATIO_AT[1] - 4.5, rx: 4.5, rz: 4.5, alpha: 0.42, blur: 9 },
  ];
  plinthData.plinthUniforms.uMacroMap.value?.dispose?.();
  plinthData.plinthUniforms.uMacroMap.value = buildMacroControlMap(aoProps);

  const MAQ_SEASONS = {
    fall: {
      plinthTint: [1.02, 1.02, 1.02],
      pine: 0x3e6842,
      birch: 0xf4cd4e,
      decid: [0xc8612b, 0xa03d27, 0xdba13b, 0xbc7932, 0x924e2b, 0xd4ac48],
      tufts: [0xd0b87c, 0xc0a56a, 0xdac690, 0xaa9660],
      evergreen: 0x3f6b41,
      fern: 0xb28446,
      bare: false,
    },
    winter: {
      plinthTint: [1.18, 1.22, 1.28],
      pine: 0x3b5346,
      birch: 0xd4c8aa,
      decid: [0x6f6259],
      tufts: [0xb4aa98, 0x9e9584],
      evergreen: 0x3a5244,
      fern: 0x766652,
      bare: true,
    },
    spring: {
      plinthTint: [0.95, 1.08, 0.88],
      pine: 0x325834,
      birch: 0x92bc56,
      decid: [0x76a64c, 0x88b468, 0x649240, 0x9ac05c],
      tufts: [0x8fb25c, 0x9ec068, 0x7ea050],
      evergreen: 0x335d36,
      fern: 0x5c8a44,
      bare: false,
    },
    summer: {
      plinthTint: [0.88, 1.02, 0.80],
      pine: 0x2c4e2e,
      birch: 0x799e44,
      decid: [0x4c7934, 0x5d8b3b, 0x3f6729, 0x6c9045],
      tufts: [0x7e9c4e, 0x6c8a42, 0x8ea858],
      evergreen: 0x2d5330,
      fern: 0x487634,
      bare: false,
    },
  };

  const tmpCol = new THREE.Color();
  const applyMaquetteSeason = (name) => {
    hideDefaultLandscape();
    const S = MAQ_SEASONS[name] || MAQ_SEASONS.fall;
    plinthData.plinthUniforms.uSeasonTint.value.setRGB(...S.plinthTint);
    spruceMat.color.setHex(S.pine);

    // outdoor-living.js applySeason() resets PATIO.brickMat.roughness = 0.9, so restore maquette slate stone sheen
    if (PATIO.brickMat) {
      PATIO.brickMat.roughness = 0.78;
      PATIO.brickMat.color.setHex(name === 'winter' ? 0xf6f8fa : 0xf2f6fa);
    }

    const showLeaves = !S.bare;
    mCdA.visible = mCdB.visible = showLeaves;
    if (showLeaves) {
      decidA.forEach((t, i) => {
        tmpCol.setHex(S.decid[Math.floor(t.k * 97) % S.decid.length]);
        mCdA.setColorAt(i, tmpCol);
      });
      decidB.forEach((t, i) => {
        tmpCol.setHex(S.decid[Math.floor(t.k * 101) % S.decid.length]);
        mCdB.setColorAt(i, tmpCol);
      });
      if (mCdA.instanceColor) mCdA.instanceColor.needsUpdate = true;
      if (mCdB.instanceColor) mCdB.instanceColor.needsUpdate = true;
    }

    birchCrowns.forEach(bc => {
      bc.grp.visible = showLeaves;
      bc.cdMat.color.setHex(S.birch);
    });

    shrubList.forEach((s, i) => {
      tmpCol.setHex(s.kind === 'evergreen' ? S.evergreen : S.fern);
      mShrubs.setColorAt(i, tmpCol);
    });
    if (mShrubs.instanceColor) mShrubs.instanceColor.needsUpdate = true;

    tuftList.forEach((t, i) => {
      tmpCol.setHex(S.tufts[Math.floor(t.k * 73) % S.tufts.length]);
      mTufts.setColorAt(i, tmpCol);
    });
    if (mTufts.instanceColor) mTufts.instanceColor.needsUpdate = true;
  };

  return { applyMaquetteSeason, barkMat, boulderMat };
}

/* =====================================================================
   5. STUDIO LIGHTING + COZY DAYTIME INTERIOR DORMER GLOW
   ===================================================================== */
function setupStudioLights(envs) {
  const ledLights = [];
  const addLed = (parent, x, y, z, dist = 16) => {
    const L = new THREE.PointLight(0xffa642, 4.0, dist, 1.7);
    L.position.set(x, y, z);
    parent.add(L);
    ledLights.push(L);
  };
  addLed(G.loft, 32.0, LV.LOFT + 5.2, 11.4, 18); // Upper shed dormer window cozy glow
  addLed(G.ground, 9.5, 4.4, 21.8, 15);           // Living room pavilion
  addLed(G.ground, 8.8, 5.4, 8.5, 16);            // Kitchen / dining

  // Small warm miniature ceiling pendant orb inside dormer visible through reflective windows
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe4b8,
    emissive: 0xffb24c,
    emissiveIntensity: 3.4,
    roughness: 0.25,
  });
  const dormerBulb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), bulbMat);
  dormerBulb.position.set(32.0, LV.LOFT + 6.4, 12.0);
  G.loft.add(dormerBulb);

  // Tighten directional sun frustum strictly to the new tighter plinth
  const glCtx = renderer.getContext();
  const dbgExt = glCtx?.getExtension?.('WEBGL_debug_renderer_info');
  const glRen = (dbgExt ? glCtx.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) : glCtx?.getParameter?.(glCtx?.RENDERER)) || '';
  const isSoftGL = /SwiftShader|llvmpipe|Software/i.test(glRen);
  const sz = (LITE || isSoftGL) ? 2048 : 3072;
  sun.shadow.mapSize.set(sz, sz);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 18, bottom: -18, near: 1, far: 78 });
  sun.shadow.bias = -0.00025;
  sun.shadow.normalBias = 0.018;
  sun.shadow.radius = 3.0;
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
    renderer.toneMappingExposure = night ? 1.12 : 1.04;
    scene.environment = night ? envs.nightEnvTex : envs.dayEnvTex;

    const showLoft = state.floors !== 'ground';
    dormerBulb.visible = showLoft;

    if (night) {
      fill.visible = false;
      fill.intensity = 0;
      bulbMat.emissiveIntensity = 1.6;
      ledLights.forEach(L => { L.visible = false; L.intensity = 0; });
    } else {
      hemi.color.setHex(0xfaf6ee);
      hemi.groundColor.setHex(0xbba88e);
      hemi.intensity = Math.max(0.50, hemi.intensity * 0.72);
      sun.intensity = Math.max(2.3, sun.intensity * 1.15);
      fill.visible = true;
      fill.color.setHex(0xdce6f5);
      fill.intensity = 0.42;
      bulbMat.emissiveIntensity = showLoft ? 3.4 : 0;
      ledLights[0].visible = showLoft;
      ledLights[0].intensity = showLoft ? 6.2 : 0;
      ledLights[1].visible = true;
      ledLights[1].intensity = 4.2;
      ledLights[2].visible = true;
      ledLights[2].intensity = 3.4;
    }
  };

  const syncStudioTheme = () => {
    scene.fog = null;
    const bgHex = RT.nightOn ? 0x141720 : 0xd6cec1;
    scene.background = new THREE.Color(bgHex);
    syncStudioLighting();
  };

  return { syncStudioLighting, syncStudioTheme };
}

/* =====================================================================
   6. POST-PROCESSING: SUBTLE BLOOM + TILT-SHIFT MINIATURE OPTICS
   ===================================================================== */
const MaquetteOpticsShader = {
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1600, 900) },
    uBlurStrength: { value: 1.0 },
    uVignette: { value: 0.11 },
    uGrain: { value: 0.011 },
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
      float coc = smoothstep(0.18, 0.49, band) * uBlurStrength;
      vec3 col = texture2D(tDiffuse, vUv).rgb;

      if (coc > 0.002) {
        vec2 texel = (1.0 / uRes) * (coc * 2.5);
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
  const envs = buildStudioEnvironmentFallback();
  buildStandingSeamRibs();
  hideDefaultLandscape();

  const plinthData = buildPlinthAndTable();
  const landData = buildHandcraftedLandscape(plinthData);
  const { syncStudioLighting, syncStudioTheme } = setupStudioLights(envs);

  RT.onSunUpdate = syncStudioLighting;
  RT.onThemeUpdate = syncStudioTheme;
  RT.onSeasonUpdate = name => landData.applyMaquetteSeason(name);

  upgradeMaterials({}, { ...plinthData, ...landData });
  landData.applyMaquetteSeason(state.season);
  syncStudioTheme();
  markShadows();

  RT.maquetteReady = Promise.all([
    loadMaquetteAssets(envs).then(tex => {
      upgradeMaterials(tex, { ...plinthData, ...landData });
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
