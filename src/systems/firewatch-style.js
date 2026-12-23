// Opt-in Firewatch-inspired atmospheric indie 3D style (?style=firewatch):
// Zero external assets — layered GLSL sky dome with sun disc & stars, 360° atmospheric Catskills ridge rings,
// warm-vs-cool stylized lighting, matte painted-wood palette, crisp tiered pine & autumn canopies,
// drifting golden dust motes / dusk fireflies, and cozy glowing window interiors at 60 FPS.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FT, LV, LITE, DINING_CENTER } from '../config/constants.js';
import { RT, state, smoke, markShadows, wake } from '../core/state.js';
import { MATS, exteriorLightsOnly } from '../core/materials.js';
import { G } from '../house/site-and-floors.js';
import { hemi, sun, fill } from '../house/lighting.js';
import { LAND, CX, CZ, PATIO_AT, nearDrive, terrainY, TREES, decid, pines, trunks, canopies, twigs, cones, groundMat, clearMat, PLANTS, BOLLARD_HALOS, CAR } from '../landscape/terrain-and-trees.js';
import { PATIO } from '../landscape/outdoor-living.js';
import { renderer, scene, camera } from '../core/renderer.js';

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

function makeTiledCanvasTex(px, rx, ry, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  draw(c.getContext('2d'), px);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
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
      hemiSky: new THREE.Color(0x566a9e),
      hemiGround: new THREE.Color(0x232438),
      hemiI: 0.76,
      fillCol: new THREE.Color(0x5e76a8),
      fillI: 0.36,
      exposure: 1.16,
      stars: 1.0,
      ridgeCols: [0x141c32, 0x1a243e, 0x222c4a, 0x293354],
      glowScale: 1.0,
      windowDayScale: 0.0,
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
    sunI: 4.10 - duskT * 0.45,
    hemiSky,
    hemiGround,
    hemiI: 1.05 - duskT * 0.22,
    fillCol: lerpColor(new THREE.Color(), 0x92b4db, 0x8c9bc4, duskT),
    fillI: 0.0,
    exposure: 1.16 + duskT * 0.04,
    stars: Math.max(0, (duskT - 0.65) / 0.35) * 0.45,
    ridgeCols,
    // Keep fake warm interior glow lights OFF during full daylight; fade them in only at twilight/dusk
    glowScale: Math.max(0, (duskT - 0.62) / 0.38) * 0.85,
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

        // Subtle crisp round starfield at dusk / night
        if (uStars > 0.01 && d.y > 0.04) {
          vec2 g = vec2(atan(d.z, d.x) * 90.0, asin(clamp(d.y, -1.0, 1.0)) * 90.0);
          vec2 cell = floor(g);
          vec2 local = fract(g) - 0.5;
          float n = hash21(cell);
          float twinkle = smoothstep(0.9945, 0.9992, n);
          float dotMask = smoothstep(0.26, 0.04, length(local));
          float s = twinkle * dotMask * uStars * smoothstep(0.06, 0.34, d.y);
          col += vec3(0.98, 0.95, 0.88) * s * 1.1;
        }

        // Tiny dither to eliminate gradient banding
        col += (hash21(gl_FragCoord.xy) - 0.5) * 0.006;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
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
    const segs = 160;
    const pos = [];
    const ind = [];
    for (let i = 0; i <= segs; i++) {
      const a = i === segs ? 0 : (i / segs) * Math.PI * 2;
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
function buildSoftPillow(w, h, d, mat, room) {
  const g = new THREE.SphereGeometry(0.5, 14, 10);
  g.scale(w, h, d);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  m.userData = { room };
  return m;
}

function buildCozyInteriors() {
  const rustMat = new THREE.MeshStandardMaterial({ color: 0xb8523d, roughness: 0.92, envMapIntensity: 0.22 });
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xf2e6d0, roughness: 0.94, envMapIntensity: 0.22 });
  const ochreMat = new THREE.MeshStandardMaterial({ color: 0xd9a14a, roughness: 0.92, envMapIntensity: 0.22 });
  const sageMat = new THREE.MeshStandardMaterial({ color: 0x628070, roughness: 0.93, envMapIntensity: 0.22 });

  // Primary bedroom king bed (matches loft-and-roof.js bedSized(g, 32.9, 5.97, [76/12, 80/12], LV.LOFT, 'bedroom'))
  const by = LV.LOFT + 1.85; // mattress top
  const bzHead = 5.97 + 0.25;
  for (const dx of [-1.52, 1.52]) {
    const sp = buildSoftPillow(2.35, 0.62, 1.35, creamMat, 'bedroom');
    sp.position.set(32.9 + dx, by + 0.34, bzHead + 0.85);
    sp.rotation.x = 0.18;
    G.loft.add(sp);
  }
  const bp1 = buildSoftPillow(1.55, 0.72, 0.95, rustMat, 'bedroom');
  bp1.position.set(32.9 - 1.15, by + 0.38, bzHead + 1.62);
  bp1.rotation.set(0.28, 0.14, 0.04);
  G.loft.add(bp1);

  const bp2 = buildSoftPillow(1.45, 0.68, 0.90, sageMat, 'bedroom');
  bp2.position.set(32.9 + 1.12, by + 0.36, bzHead + 1.58);
  bp2.rotation.set(0.24, -0.16, -0.05);
  G.loft.add(bp2);

  // Soft rounded woven throw across the foot of the king bed
  const bedThrowGeo = (() => {
    const s = new THREE.Shape();
    const w = 6.25, d = 1.95, r = 0.36;
    s.moveTo(-w/2 + r, -d/2); s.lineTo(w/2 - r, -d/2); s.quadraticCurveTo(w/2, -d/2, w/2, -d/2 + r);
    s.lineTo(w/2, d/2 - r); s.quadraticCurveTo(w/2, d/2, w/2 - r, d/2);
    s.lineTo(-w/2 + r, d/2); s.quadraticCurveTo(-w/2, d/2, -w/2, d/2 - r);
    s.lineTo(-w/2, -d/2 + r); s.quadraticCurveTo(-w/2, -d/2, -w/2 + r, -d/2);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.10, bevelSize: 0.14, bevelSegments: 4 });
    g.rotateX(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  })();
  const bedThrow = new THREE.Mesh(bedThrowGeo, ochreMat);
  bedThrow.position.set(32.9, by + 0.04, bzHead + 5.35);
  bedThrow.castShadow = true;
  bedThrow.receiveShadow = true;
  bedThrow.userData = { room: 'bedroom' };
  G.loft.add(bedThrow);

  // Fix wood-stove flue vertical gap in living room (connects stove body top hy+2.0 cleanly up into angled elbow)
  const flueRiser = new THREE.Mesh(
    new THREE.CylinderGeometry(0.255, 0.255, 0.95, 16),
    MATS.steel || new THREE.MeshStandardMaterial({ color: 0x2a2d3a, roughness: 0.45, metalness: 0.35 })
  );
  flueRiser.position.set(12.23, LV.SUNKEN + 1.5 + 2.38, 25.7);
  flueRiser.castShadow = true;
  flueRiser.receiveShadow = true;
  flueRiser.userData = { room: 'living' };
  G.ground.add(flueRiser);

  // Framed Firewatch / Andy's Room inspired mountain prints (zero external downloads)
  const makeFramedPrint = (w, h, parent, pos, rotY, room, variant) => {
    const tex = makeMountainArtTex(variant);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xd9be95, roughness: 0.72, envMapIntensity: 0.22 }); // pale birch frame
    const artMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, envMapIntensity: 0.10 });
    const grp = new THREE.Group();
    grp.position.set(pos[0], pos[1], pos[2]);
    grp.rotation.y = rotY;
    grp.userData = { room };
    const backing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.26, h + 0.26, 0.09), frameMat);
    backing.castShadow = true;
    backing.receiveShadow = true;
    const art = new THREE.Mesh(new THREE.PlaneGeometry(w, h), artMat);
    art.position.z = 0.048;
    grp.add(backing, art);
    parent.add(grp);
  };
  // Primary bedroom north wall, centered above the king bed headboard
  makeFramedPrint(4.2, 2.8, G.loft, [32.9, LV.LOFT + 5.15, 6.02], 0, 'bedroom', 1);

  // Living room round coffee table accents (cx=10.4, cz=22.15, ty=LV.SUNKEN+1.25)
  const cty = LV.SUNKEN + 1.25;
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.14, 0.28, 14), creamMat);
  mug.position.set(10.95, cty + 0.14, 22.45);
  mug.castShadow = true;
  mug.userData = { room: 'living' };
  G.ground.add(mug);
  const book1 = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.11, 0.95), rustMat);
  book1.position.set(9.88, cty + 0.055, 21.75);
  book1.rotation.y = 0.22;
  book1.castShadow = true;
  book1.userData = { room: 'living' };
  G.ground.add(book1);
  const book2 = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.80), sageMat);
  book2.position.set(9.90, cty + 0.155, 21.77);
  book2.rotation.y = 0.08;
  book2.castShadow = true;
  book2.userData = { room: 'living' };
  G.ground.add(book2);

  // Dining table ceramic fruit bowl (cheerful Toy Story color pop against the green dining table)
  const [dtx, dtz] = DINING_CENTER;
  const dty = 2.50;
  const bowlGeo = new THREE.SphereGeometry(0.55, 18, 10, 0, Math.PI * 2, Math.PI * 0.60, Math.PI * 0.40);
  const bowl = new THREE.Mesh(bowlGeo, new THREE.MeshStandardMaterial({ color: 0xf4ecdc, roughness: 0.48, side: THREE.DoubleSide, envMapIntensity: 0.30 }));
  bowl.scale.set(1.0, 0.50, 1.0);
  bowl.position.set(dtx + 0.25, dty + 0.275, dtz + 0.55);
  bowl.castShadow = true;
  bowl.userData = { room: 'dining' };
  G.ground.add(bowl);
  const fruitSpecs = [
    [-0.18, 0.24, -0.08, 0.17, 0xe07b39], // orange
    [0.14, 0.23, -0.10, 0.16, 0xc74236],  // red apple
    [0.02, 0.26, 0.14, 0.16, 0xe5b94c],   // golden pear
  ];
  for (const [fx, fy, fz, fr, col] of fruitSpecs) {
    const f = new THREE.Mesh(
      new THREE.SphereGeometry(fr, 12, 10),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.52, envMapIntensity: 0.28 })
    );
    f.position.set(dtx + 0.25 + fx, dty + fy, dtz + 0.55 + fz);
    f.castShadow = true;
    f.userData = { room: 'dining' };
    G.ground.add(f);
  }
}

function makeBirchPlywoodTex() {
  // 1 wide rotary-cut Baltic birch sheet per 4ft worldUV tile — balanced warm honey-peach, whisper-subtle grain, zero horizontal seam
  return makeTiledCanvasTex(512, 1, 1, (g, s) => {
    const rng = makeRng(8317);
    g.fillStyle = '#e0b68a';
    g.fillRect(0, 0, s, s);

    // Very soft, wide rotary-cut birch veneer clouds (barely-there warmth variation)
    for (let i = 0; i < 20; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const rx = 64 + rng() * 120;
      const ry = 100 + rng() * 190;
      const rot = (rng() - 0.5) * 0.35;
      const warm = rng() < 0.52;
      const gr = g.createRadialGradient(x, y, rx * 0.1, x, y, Math.max(rx, ry));
      if (warm) {
        gr.addColorStop(0.0, 'rgba(238, 203, 164, 0.10)');
        gr.addColorStop(1.0, 'rgba(238, 203, 164, 0.0)');
      } else {
        gr.addColorStop(0.0, 'rgba(183, 132, 88, 0.07)');
        gr.addColorStop(1.0, 'rgba(183, 132, 88, 0.0)');
      }
      g.save();
      g.translate(x, y);
      g.rotate(rot);
      g.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
      g.fillStyle = gr;
      g.beginPath();
      g.arc(0, 0, Math.max(rx, ry), 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    // Whisper-subtle wavy grain lines
    for (let i = 0; i < 18; i++) {
      const x0 = rng() * s;
      const drift = (rng() - 0.5) * 70;
      g.strokeStyle = i % 3 === 0 ? 'rgba(165, 116, 74, 0.027)' : 'rgba(246, 217, 182, 0.032)';
      g.lineWidth = 5 + rng() * 9;
      g.beginPath();
      g.moveTo(x0, 0);
      g.bezierCurveTo(x0 + drift, s * 0.32, x0 - drift * 0.6, s * 0.68, x0 + drift * 0.25, s);
      g.stroke();
    }

    // Clean, quiet hairline joint seam between wide 4ft plywood sheets
    g.fillStyle = 'rgba(127, 86, 53, 0.25)';
    g.fillRect(0, 0, 1.5, s);
    g.fillStyle = 'rgba(248, 218, 183, 0.13)';
    g.fillRect(1.5, 0, 1, s);
  });
}

function makeFabricWeaveTex() {
  // High-key neutral weave so it adds tactile depth WITHOUT darkening or shifting the owner's chosen textile colors
  return makeTiledCanvasTex(128, 6, 6, (g, s) => {
    g.fillStyle = '#f5f5f5';
    g.fillRect(0, 0, s, s);
    const step = 4;
    for (let y = 0; y < s; y += step) {
      g.fillStyle = y % (step * 2) === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.06)';
      g.fillRect(0, y, s, 2);
    }
    for (let x = 0; x < s; x += step) {
      g.fillStyle = x % (step * 2) === 0 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.05)';
      g.fillRect(x, 0, 2, s);
    }
  });
}

function makeMountainArtTex(variant = 0) {
  return makeCanvasTex(256, (g, s) => {
    // Calm Firewatch + Andy's Room inspired sky & layered hills print
    const sky = g.createLinearGradient(0, 0, 0, s);
    if (variant === 0) {
      sky.addColorStop(0.0, '#4f7ea6');
      sky.addColorStop(0.55, '#a8c8dc');
      sky.addColorStop(1.0, '#f2d6b6');
    } else {
      sky.addColorStop(0.0, '#5a8ab5');
      sky.addColorStop(0.60, '#b5d4e6');
      sky.addColorStop(1.0, '#f5e4cb');
    }
    g.fillStyle = sky;
    g.fillRect(0, 0, s, s);

    // Puffy Andy's-room cream cloud
    g.fillStyle = '#fbf4e8';
    const cy = variant === 0 ? s * 0.28 : s * 0.32;
    g.beginPath();
    g.arc(s * 0.36, cy, s * 0.10, 0, Math.PI * 2);
    g.arc(s * 0.48, cy - s * 0.04, s * 0.12, 0, Math.PI * 2);
    g.arc(s * 0.62, cy + s * 0.01, s * 0.09, 0, Math.PI * 2);
    g.fill();

    // Soft glowing sun disc
    g.fillStyle = variant === 0 ? '#fff0c8' : '#ffe3ad';
    g.beginPath();
    g.arc(variant === 0 ? s * 0.72 : s * 0.24, s * 0.24, s * 0.075, 0, Math.PI * 2);
    g.fill();

    // 3 stepped Firewatch mountain silhouettes
    const layers = [
      { col: '#7c8fae', y: 0.56, a: 0.08, ph: 0.8 },
      { col: '#4e6c80', y: 0.68, a: 0.07, ph: 2.1 },
      { col: '#2f4e52', y: 0.80, a: 0.06, ph: 3.4 },
    ];
    for (const L of layers) {
      g.fillStyle = L.col;
      g.beginPath();
      g.moveTo(0, s);
      for (let x = 0; x <= s; x += 4) {
        const t = x / s;
        const y = s * (L.y - Math.sin(t * Math.PI * 2.2 + L.ph) * L.a - Math.cos(t * Math.PI * 4.5) * L.a * 0.35);
        g.lineTo(x, y);
      }
      g.lineTo(s, s);
      g.closePath();
      g.fill();
    }
  });
}

function styleMaterials(styleUniforms) {
  // Keep original architectural maps (vertical siding boards, standing-seam roof lines, deck planks, skirt boards)
  // and simply re-tint them into the calm Firewatch + Toy Story tactile palette.
  const tintMat = (name, hex, rough = 0.86, metal = 0.0, envI = 0.34, rim = 0.0, lift = 0.0) => {
    const m = MATS[name];
    if (!m) return;
    m.color.setHex(hex);
    m.roughness = rough;
    m.metalness = metal;
    m.envMapIntensity = envI;
    if (styleUniforms && (rim > 0 || lift > 0)) applyStylizedShading(m, styleUniforms, rim, lift);
    m.needsUpdate = true;
  };

  tintMat('siding', 0xa83b32, 0.85, 0.0, 0.28, 0.13, 0.20);      // Warm terracotta oxblood board-and-batten
  tintMat('sidingWood', 0xf0ba7c, 0.78, 0.0, 0.34, 0.14, 0.18);  // Sunlit honey pine wing boards (Toy Story warm amber)
  tintMat('deck', 0xe2a665, 0.78, 0.0, 0.32, 0.14, 0.18);        // Warm amber deck planks
  tintMat('roof', 0xc44b42, 0.46, 0.24, 0.58, 0.16, 0.16);       // Coral-crimson standing-seam roof
  tintMat('soffit', 0x9c3b34, 0.68, 0.12, 0.38, 0.10, 0.20);
  tintMat('membrane', 0x454759, 0.86, 0.05, 0.28, 0.12, 0.22);   // Slate-violet flat roof
  tintMat('foundation', 0x4b475e, 0.90, 0.0, 0.26, 0.10, 0.24);  // Dusty indigo-slate foundation
  tintMat('skirt', 0x423e54, 0.86, 0.0, 0.26, 0.10, 0.24);       // Vertical deck skirt boards
  tintMat('frame', 0x2a2d3a, 0.36, 0.38, 0.72, 0.12, 0.14);      // Crisp satin-gloss dark slate frames
  tintMat('steel', 0x2a2d3a, 0.36, 0.38, 0.72, 0.12, 0.14);
  tintMat('chalk', 0xf4e8d4, 0.94, 0.0, 0.12, 0.0, 0.0);         // Warm matte cream plaster (pure real sunlight & shadows)
  tintMat('gravel', 0x8e836a, 0.96, 0.0, 0.16, 0.0, 0.10);       // Soft earthy mossy drip-strip (less sharp cutout edge)

  // Wide-sheet warm honey-peach Baltic birch plywood paneling (shared by living/stair walls, stairs, millwork & tall kitchen oak panel)
  const birchPlyTex = makeBirchPlywoodTex();
  for (const name of ['woodPanel', 'woodStair', 'millwork', 'oak']) {
    const m = MATS[name];
    if (!m) continue;
    m.map = birchPlyTex;
    m.color.setHex(0xffffff);
    m.roughness = 0.62;
    m.metalness = 0.0;
    m.envMapIntensity = 0.22;
    m.needsUpdate = true;
  }

  // Keep owner's exact original textile colors — only add subtle high-key fabric weave texture
  const weaveTex = makeFabricWeaveTex();
  if (MATS.sofa) {
    MATS.sofa.map = weaveTex;
    MATS.sofa.color.setHex(0x6E7E98); // exact original blue-gray upholstery
    MATS.sofa.roughness = 0.96;
    MATS.sofa.metalness = 0.0;
    MATS.sofa.envMapIntensity = 0.10;
    MATS.sofa.shadowSide = THREE.FrontSide;
    MATS.sofa.needsUpdate = true;
  }
  if (MATS.sofaBase) {
    MATS.sofaBase.map = weaveTex;
    MATS.sofaBase.color.setHex(0x5F6E86); // exact original
    MATS.sofaBase.roughness = 0.96;
    MATS.sofaBase.envMapIntensity = 0.10;
    MATS.sofaBase.needsUpdate = true;
  }
  if (MATS.rug) {
    MATS.rug.map = weaveTex;
    MATS.rug.color.setHex(0x1E2C5C); // exact original navy wool rug
    MATS.rug.roughness = 0.98;
    MATS.rug.envMapIntensity = 0.08;
    MATS.rug.needsUpdate = true;
  }

  // Soften the parked EV sedan & charger post so they blend naturally into the Firewatch palette
  if (CAR?.paint) {
    CAR.paint.color.setHex(0xebe2d2);
    CAR.paint.roughness = 0.36;
    CAR.paint.metalness = 0.08;
    CAR.paint.envMapIntensity = 0.55;
    if (styleUniforms) applyStylizedShading(CAR.paint, styleUniforms, 0.18, 0.18);
    CAR.paint.needsUpdate = true;
  }
  if (CAR?.car) {
    CAR.car.traverse(ch => {
      if (ch.isMesh && ch.material?.color?.getHex?.() === 0x141b21) {
        ch.material.color.setHex(0x283647);
        ch.material.roughness = 0.18;
        ch.material.metalness = 0.32;
        if (styleUniforms) applyStylizedShading(ch.material, styleUniforms, 0.20, 0.18);
        ch.material.needsUpdate = true;
      }
    });
  }
  if (Array.isArray(CAR?.chargerMeshes)) {
    for (const cm of CAR.chargerMeshes) {
      if (cm?.material?.color?.getHex?.() === 0xff6a1a) {
        cm.material.color.setHex(0xc4683e); // muted terracotta-rust instead of neon traffic orange
        cm.material.roughness = 0.68;
        if (styleUniforms) applyStylizedShading(cm.material, styleUniforms, 0.14, 0.18);
        cm.material.needsUpdate = true;
      }
    }
  }

  // Crisp glossy twilight-tinted windows letting warm amber interiors shine (Toy Story wood-vs-glass contrast)
  if (MATS.glass) {
    MATS.glass.color.setHex(0x324d69);
    MATS.glass.roughness = 0.06;
    MATS.glass.metalness = 0.26;
    MATS.glass.opacity = 0.28;
    MATS.glass.envMapIntensity = 1.60;
    MATS.glass.needsUpdate = true;
  }

  // Stylized bluestone patio slate
  if (PATIO.brickMat) {
    PATIO.brickMat.color.setHex(0x788094);
    PATIO.brickMat.roughness = 0.84;
    PATIO.brickMat.metalness = 0.0;
    PATIO.brickMat.needsUpdate = true;
  }

  // Soften the faceted purple allium flower heads on the patio edge to muted painterly lavender
  if (PATIO.grp) {
    const seen = new Set();
    PATIO.grp.traverse(obj => {
      if (obj.isMesh && obj.material?.color?.getHex?.() === 0x8e6fc9 && !seen.has(obj.material)) {
        seen.add(obj.material);
        obj.material.color.setHex(0x9484ba);
        obj.material.roughness = 0.90;
        obj.material.flatShading = false;
        if (styleUniforms) applyStylizedShading(obj.material, styleUniforms, 0.22, 0.26);
        obj.material.needsUpdate = true;
      }
      if (obj.isMesh && obj.material?.color?.getHex?.() === 0x9484ba && obj.geometry) {
        obj.geometry.computeVertexNormals();
      }
    });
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

  // Additive cozy interior storytelling accents (pillows & folded throws)
  buildCozyInteriors();

  // Soft warm amber interior bounce lights (dusk/night only — OFF during full daylight so real sun shafts dominate!)
  const glowLights = [];
  const addGlow = (parent, x, y, z, dist = 18) => {
    const L = new THREE.PointLight(0xffa94d, 0, dist, 1.55);
    L.position.set(x, y, z);
    parent.add(L);
    glowLights.push(L);
  };
  addGlow(G.loft, 32.0, LV.LOFT + 5.2, 11.4, 22);
  addGlow(G.ground, 9.5, 4.4, 21.8, 19);
  addGlow(G.ground, 8.8, 5.4, 8.5, 20);
  addGlow(G.loft, 32.9, LV.LOFT + 4.2, 13.6, 16);

  return glowLights;
}

/* =====================================================================
   5. DRIFTING FLAT-BOTTOMED ILLUSTRATED CLOUDS
   ===================================================================== */
function buildStylizedClouds() {
  const rng = makeRng(808);
  const group = new THREE.Group();
  group.name = 'firewatchClouds';
  scene.add(group);

  const cloudMat = new THREE.MeshBasicMaterial({
    color: 0xf7eee3,
    transparent: false,
    depthWrite: true,
    fog: false,
  });

  const clouds = [];
  const count = LITE ? 8 : 12;
  for (let i = 0; i < count; i++) {
    const parts = [];
    const puffs = 3 + Math.floor(rng() * 3);
    const totalW = 24 + rng() * 28;
    for (let k = 0; k < puffs; k++) {
      const f = puffs === 1 ? 0.5 : k / (puffs - 1);
      const px = (f - 0.5) * totalW;
      const arch = 1 - Math.abs(f - 0.5) * 1.45;
      const rx = 10 + rng() * 8;
      const ry = 4.5 + arch * (6 + rng() * 4.5);
      const g = new THREE.SphereGeometry(1, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.54);
      g.scale(rx, ry, 5.5 + rng() * 3.5);
      g.translate(px, 0, (rng() - 0.5) * 3.5);
      parts.push(g);
    }
    const geo = mergeGeometries(parts, false);
    parts.forEach(p => p.dispose());
    if (!geo) continue;

    const mesh = new THREE.Mesh(geo, cloudMat);
    const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const dist = 230 + rng() * 130;
    const height = 24 + rng() * 32;
    const speed = (0.004 + rng() * 0.004) * (rng() < 0.5 ? 1 : -1);
    mesh.position.set(Math.cos(angle) * dist, height, Math.sin(angle) * dist);
    mesh.lookAt(0, height, 0);
    group.add(mesh);
    clouds.push({ mesh, angle, dist, height, speed });
  }

  const step = dt => {
    for (const c of clouds) {
      c.angle += c.speed * dt;
      c.mesh.position.set(Math.cos(c.angle) * c.dist, c.height, Math.sin(c.angle) * c.dist);
      c.mesh.lookAt(0, c.height, 0);
    }
  };

  return { group, cloudMat, step };
}

/* =====================================================================
   6. STYLIZED FIREWATCH FOREST, TIERED PINES, SHRUBS, BOULDERS & GRASS
   ===================================================================== */
function addVertexColorGradient(geo, cBottom, cTop, yMin, yMax) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const pos = g.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();
  const span = Math.max(1e-4, yMax - yMin);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - yMin) / span));
    tmp.copy(cBottom).lerp(cTop, t);
    cols[i * 3 + 0] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  }
  return g;
}

function buildFlatTaperSegment(p0, p1, r0, r1, segs = 5) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  const cyl = new THREE.CylinderGeometry(r1, r0, len, segs, 1);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
  cyl.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
  return cyl.index ? cyl.toNonIndexed() : cyl;
}

function applyWindSway(mat, windUniform, amp, heightScale) {
  const prevOBC = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, r) => {
    if (prevOBC) prevOBC(shader, r);
    shader.uniforms.uWindTime = windUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float fwH = clamp(position.y * ${heightScale.toFixed(4)}, 0.0, 1.0);
float fwPhase = uWindTime * 1.15;
#ifdef USE_INSTANCING
  fwPhase += (instanceMatrix[3].x + instanceMatrix[3].z) * 0.14;
#endif
transformed.x += sin(fwPhase) * ${amp.toFixed(4)} * fwH * fwH;
transformed.z += cos(fwPhase * 0.82 + 1.3) * ${(amp * 0.6).toFixed(4)} * fwH * fwH;`
      );
  };
  mat.customProgramCacheKey = () =>
    `${prevKey ? prevKey.call(mat) + '_' : ''}fwWind_${amp}_${heightScale}${mat.userData?.extLights ? '_ext' : ''}`;
  mat.needsUpdate = true;
}

function applyStylizedShading(mat, uniforms, rimStrength = 0.22, liftStrength = 0.14) {
  if (!mat || mat.userData?._fwStylized) return;
  mat.userData = mat.userData || {};
  mat.userData._fwStylized = true;
  const prevOBC = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, r) => {
    if (prevOBC) prevOBC(shader, r);
    shader.uniforms.uFwRimCol = uniforms.rimCol;
    shader.uniforms.uFwLiftCol = uniforms.liftCol;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uFwRimCol;\nuniform vec3 uFwLiftCol;'
      )
      .replace(
        '#include <opaque_fragment>',
        `// Subtle Firewatch teal-slate shadow lift + airy sky-colored Fresnel rim highlight
float fwLuma = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
float fwShadowMask = clamp(1.0 - fwLuma * 2.2, 0.0, 1.0);
outgoingLight += uFwLiftCol * diffuseColor.rgb * fwShadowMask * ${liftStrength.toFixed(3)};
outgoingLight += uFwLiftCol * fwShadowMask * ${(liftStrength * 0.24).toFixed(3)};
vec3 fwViewDir = normalize(vViewPosition);
float fwFres = pow(clamp(1.0 - abs(dot(normalize(normal), fwViewDir)), 0.0, 1.0), 3.0);
float fwSkyUp = clamp(normalize(normal).y * 0.5 + 0.55, 0.0, 1.0);
outgoingLight += uFwRimCol * fwFres * fwSkyUp * ${rimStrength.toFixed(3)};
#include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () =>
    `${prevKey ? prevKey.call(mat) + '_' : ''}fwStyle_${rimStrength.toFixed(2)}_${liftStrength.toFixed(2)}${mat.userData?.extLights ? '_ext' : ''}`;
  mat.needsUpdate = true;
}

function applyGroundDistanceFog(mat, uniforms, windUniform) {
  if (!mat || mat.userData?._fwGroundFog) return;
  mat.userData = mat.userData || {};
  mat.userData._fwGroundFog = true;
  const prevOBC = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, r) => {
    if (prevOBC) prevOBC(shader, r);
    shader.uniforms.uFwFogNearCol = uniforms.fogNearCol;
    shader.uniforms.uFwFogFarCol = uniforms.fogFarCol;
    shader.uniforms.uFwTime = windUniform || { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vFwWorldPos;\nvarying vec3 vFwWorldNrm;'
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 fwWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  fwWp = instanceMatrix * fwWp;
#endif
fwWp = modelMatrix * fwWp;
vFwWorldPos = fwWp.xyz;
vFwWorldNrm = normalize(mat3(modelMatrix) * objectNormal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uFwFogNearCol;
uniform vec3 uFwFogFarCol;
uniform float uFwTime;
varying vec3 vFwWorldPos;
varying vec3 vFwWorldNrm;
float fwHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float fwNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fwHash(i + vec2(0.0, 0.0)), fwHash(i + vec2(1.0, 0.0)), u.x),
    mix(fwHash(i + vec2(0.0, 1.0)), fwHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Rich Firewatch-style procedural splat blending + directional grass strokes + wind ripple (zero tiling)
vec2 fwXz = vFwWorldPos.xz;
float fwN1 = fwNoise(fwXz * 0.065);
float fwN2 = fwNoise(fwXz * 0.21 + 13.7);
float fwN3 = fwNoise(fwXz * 0.68 + 31.4);
float fwN4 = fwNoise(fwXz * 2.20 + 57.9);
float fwSplat = fwN1 * 0.44 + fwN2 * 0.28 + fwN3 * 0.18 + fwN4 * 0.10;
// Clear painterly meadow shifts: sunlit dry gold, muted sage-olive moss, and earthy warm shadow pockets
vec3 fwGold = vec3(1.18, 1.07, 0.80);
vec3 fwMoss = vec3(0.72, 0.82, 0.66);
vec3 fwDuff = vec3(0.68, 0.56, 0.44);
vec3 fwTint = mix(fwMoss, fwGold, smoothstep(0.26, 0.74, fwSplat));
// Organic woodland earth/duff patches blended in from the outer treeline inward
float fwPatch = smoothstep(0.45, 0.78, fwN2 * 0.65 + fwN1 * 0.35);
float fwWoods = smoothstep(10.0, 26.0, length(fwXz) + (fwN1 - 0.5) * 10.0);
float fwLawnMask = 1.0 - fwWoods;
fwTint = mix(fwTint, fwDuff, clamp(fwWoods * 0.78 + fwPatch * 0.22, 0.0, 0.90));
// Subtle isotropic grass stipple (no stretched stripes, fades smoothly with distance)
float fwCamD = length(vViewPosition);
float fwStrokeFade = (1.0 - smoothstep(10.0, 44.0, fwCamD)) * (0.35 + fwLawnMask * 0.65);
float fwStipple = (fwNoise(fwXz * 5.4 + 11.2) * 0.6 + fwNoise(fwXz * 11.8 + 29.7) * 0.4) - 0.5;
fwTint *= (1.0 + fwStipple * 0.22 * fwStrokeFade);
// Soft living wind-ripple wave rolling gently across the sunlit meadow
float fwWave = sin(fwXz.x * 0.24 + fwXz.y * 0.16 - uFwTime * 0.85 + fwN1 * 3.2);
fwTint *= (1.0 + fwWave * 0.055 * fwLawnMask);
// Subtle slope blend toward dusty warm rock/earth on steeper hillsides
float fwSlope = clamp(1.0 - max(0.0, vFwWorldNrm.y), 0.0, 1.0);
float fwRockT = smoothstep(0.03, 0.18, fwSlope) * 0.48;
fwTint = mix(fwTint, vec3(0.76, 0.70, 0.64), fwRockT);
// Fine soil/blade micro-variation
fwTint *= (0.94 + fwN4 * 0.12);
diffuseColor.rgb *= fwTint;`
      );
  };
  mat.customProgramCacheKey = () =>
    `${prevKey ? prevKey.call(mat) + '_' : ''}fwGroundGrass${mat.userData?.extLights ? '_ext' : ''}`;
  mat.needsUpdate = true;
}

function makePineBoughTex() {
  return makeCanvasTex(256, (g, s) => {
    g.clearRect(0, 0, s, s);
    const rng = makeRng(913);
    // Subtle dark woody branch spine reaching from bottom-center outward
    g.strokeStyle = '#3b3330';
    g.lineCap = 'round';
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(s * 0.5, s * 0.96);
    g.quadraticCurveTo(s * 0.49, s * 0.55, s * 0.5, s * 0.14);
    g.stroke();

    // Sweeping stylized conifer needle fans with generous gaps between sprays
    const sprays = [
      { y: 0.85, span: 0.44, n: 22, col: '#84a69b' },
      { y: 0.72, span: 0.41, n: 22, col: '#94b5a9' },
      { y: 0.59, span: 0.36, n: 20, col: '#a7c8ba' },
      { y: 0.46, span: 0.30, n: 18, col: '#bcdbca' },
      { y: 0.33, span: 0.24, n: 16, col: '#d1e8db' },
      { y: 0.20, span: 0.16, n: 14, col: '#e3f3e9' },
    ];
    for (const sp of sprays) {
      for (const side of [-1, 1]) {
        const bx = s * 0.5;
        const by = s * sp.y;
        const tx = bx + side * s * (sp.span * (0.85 + rng() * 0.22));
        const ty = by + s * (0.06 + rng() * 0.05);
        // Sub-twig
        g.strokeStyle = '#4c433e';
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(bx, by);
        g.lineTo(tx, ty);
        g.stroke();
        // Bold painterly needle strokes fanning out along sub-twig
        for (let k = 0; k < sp.n; k++) {
          const t = k / Math.max(1, sp.n - 1);
          const nx = bx + (tx - bx) * t;
          const ny = by + (ty - by) * t;
          const len = s * (0.075 + (1 - t * 0.45) * 0.095) * (0.82 + rng() * 0.45);
          const ang = (side > 0 ? 0.25 : Math.PI - 0.25) + side * ((rng() - 0.42) * 1.35);
          g.strokeStyle = k % 3 === 0 ? '#729689' : k % 3 === 1 ? sp.col : '#e2f2e8';
          g.lineWidth = 6.8 + rng() * 3.0;
          g.beginPath();
          g.moveTo(nx, ny);
          g.lineTo(nx + Math.cos(ang) * len, ny + Math.sin(ang) * len * 0.85 - len * 0.16);
          g.stroke();
        }
      }
    }
    // Tip tuft
    g.fillStyle = '#e7f5ec';
    for (let k = 0; k < 11; k++) {
      const a = -Math.PI * 0.5 + (rng() - 0.5) * 1.5;
      const l = s * (0.05 + rng() * 0.07);
      g.strokeStyle = k % 2 === 0 ? '#d8ece0' : '#eef8f1';
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(s * 0.5, s * 0.14);
      g.lineTo(s * 0.5 + Math.cos(a) * l, s * 0.14 + Math.sin(a) * l);
      g.stroke();
    }
  });
}

function makeLeafClusterTex() {
  return makeCanvasTex(256, (g, s) => {
    g.clearRect(0, 0, s, s);
    const rng = makeRng(519);

    // Lush painterly layered leaf cluster (fuller core, feathery organic edges, no harsh sticker twig)
    const centers = [
      [0.50, 0.26, 0.18], [0.28, 0.40, 0.17], [0.72, 0.40, 0.17],
      [0.32, 0.62, 0.16], [0.68, 0.62, 0.16], [0.50, 0.48, 0.22],
      [0.50, 0.72, 0.15],
    ];
    // Darker soft interior foliage pass for depth
    for (const [cx, cy, rad] of centers) {
      for (let i = 0; i < 8; i++) {
        const a = rng() * Math.PI * 2;
        const rr = Math.pow(rng(), 0.72) * rad * 0.85 * s;
        const lx = cx * s + Math.cos(a) * rr;
        const ly = cy * s + Math.sin(a) * rr;
        const lw = s * (0.068 + rng() * 0.042);
        const lh = lw * (0.64 + rng() * 0.22);
        const v = Math.round(138 + (1 - cy) * 34 + (rng() - 0.5) * 20);
        g.save();
        g.translate(lx, ly);
        g.rotate(a + (rng() - 0.5) * 0.9);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.beginPath();
        g.ellipse(0, 0, lw, lh, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
    // Brighter outer sunlit leaf pass with organic dappled gaps
    for (const [cx, cy, rad] of centers) {
      for (let i = 0; i < 12; i++) {
        const a = rng() * Math.PI * 2;
        const rr = Math.pow(rng(), 0.65) * rad * s;
        const lx = cx * s + Math.cos(a) * rr;
        const ly = cy * s + Math.sin(a) * rr;
        const lw = s * (0.050 + rng() * 0.036);
        const lh = lw * (0.58 + rng() * 0.22);
        const v = Math.max(175, Math.min(255, Math.round(205 + (1 - cy) * 44 + (rng() - 0.4) * 28)));
        g.save();
        g.translate(lx, ly);
        g.rotate(a + (rng() - 0.5) * 1.1);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.beginPath();
        g.ellipse(0, 0, lw, lh, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
  });
}

function buildArchedCard(w, h, bend, pos, rotY, pitch, roll, crownCenter, cBot, cTop, yMin, yMax) {
  const g = new THREE.PlaneGeometry(w, h, 2, 2);
  g.translate(0, h * 0.48, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const ux = p.getX(i) / (w * 0.5);
    const uy = p.getY(i) / h;
    // Gentle cup/arch so cards never look paper-flat from oblique angles
    p.setZ(i, p.getZ(i) - bend * (ux * ux * 0.65 + uy * uy * 0.55));
  }
  const m = new THREE.Matrix4().compose(
    pos,
    new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, rotY, roll, 'YXZ')),
    new THREE.Vector3(1, 1, 1)
  );
  g.applyMatrix4(m);
  const ng = g.index ? g.toNonIndexed() : g.clone();
  g.dispose();

  const np = ng.attributes.position;
  const norms = new Float32Array(np.count * 3);
  const cols = new Float32Array(np.count * 3);
  const tmp = new THREE.Color();
  const dir = new THREE.Vector3();
  const span = Math.max(1e-4, yMax - yMin);

  for (let i = 0; i < np.count; i++) {
    const dx = np.getX(i) - crownCenter.x;
    const dy = np.getY(i) - crownCenter.y;
    const dz = np.getZ(i) - crownCenter.z;
    const rad = Math.hypot(dx, dy, dz);
    if (rad > 1e-6) dir.set(dx / rad, dy / rad, dz / rad);
    else dir.set(0, 1, 0);
    // Keep true outward 3D orientation so sun side and shadow side separate cleanly
    dir.y = dir.y * 0.85 + 0.18;
    dir.normalize();
    norms[i * 3 + 0] = dir.x;
    norms[i * 3 + 1] = dir.y;
    norms[i * 3 + 2] = dir.z;

    const hT = Math.max(0, Math.min(1, (np.getY(i) - yMin) / span));
    // Strong radial ambient occlusion: deep dark core inside the tree, sunlit outer tips
    const rT = Math.max(0, Math.min(1, rad / Math.max(0.18, span * 0.62)));
    const ao = Math.max(0, Math.min(1, hT * 0.42 + rT * 0.58));
    tmp.copy(cBot).lerp(cTop, Math.pow(ao, 0.85));
    cols[i * 3 + 0] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  ng.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
  ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return ng;
}

function buildPinePrototype(seed) {
  const rng = makeRng(seed);
  const trunkParts = [];
  const crownParts = [];

  // Slender, slightly crooked natural eastern white pine trunk with visible lower bark
  const leanX = (rng() - 0.5) * 0.032;
  const leanZ = (rng() - 0.5) * 0.032;
  const mid = new THREE.Vector3(leanX * 0.55, 0.46, leanZ * 0.55);
  const top = new THREE.Vector3(leanX, 0.96, leanZ);
  trunkParts.push(buildFlatTaperSegment(new THREE.Vector3(0, 0, 0), mid, 0.034, 0.020, 6));
  trunkParts.push(buildFlatTaperSegment(mid, top, 0.020, 0.006, 5));

  const crownCenter = new THREE.Vector3(leanX * 0.5, 0.58, leanZ * 0.5);
  const cBot = new THREE.Color(0x2a3832);
  const cTop = new THREE.Color(0xffffff);

  // Natural asymmetric whorls of gently drooping white-pine needle sprig fans
  const whorls = 12;
  for (let w = 0; w < whorls; w++) {
    const f = w / (whorls - 1);
    const y = 0.22 + f * 0.70;
    const xBase = leanX * f;
    const zBase = leanZ * f;
    const nBoughs = w < 6 ? 6 : 5;
    const bLen = (0.34 * (1 - f * 0.62) + 0.08) * (0.86 + rng() * 0.26);
    const bWid = bLen * (0.94 + rng() * 0.20);
    const baseAng = rng() * Math.PI * 2;
    for (let b = 0; b < nBoughs; b++) {
      const ang = baseAng + (b / nBoughs) * Math.PI * 2 + (rng() - 0.5) * 0.45;
      const pitch = -Math.PI * 0.5 + 0.58 - f * 0.22 + (rng() - 0.5) * 0.20;
      const roll = (rng() - 0.5) * 0.34;
      const g = new THREE.PlaneGeometry(bWid, bLen, 2, 2);
      g.translate(0, bLen * 0.45, 0);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const ux = p.getX(i) / (bWid * 0.5);
        const uy = p.getY(i) / bLen;
        p.setZ(i, p.getZ(i) - uy * uy * bLen * 0.24 - ux * ux * bWid * 0.10);
      }
      g.applyMatrix4(new THREE.Matrix4().compose(
        new THREE.Vector3(xBase, y + (rng() - 0.5) * 0.03, zBase),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, ang, roll, 'YXZ')),
        new THREE.Vector3(1, 1, 1)
      ));
      const ng = g.index ? g.toNonIndexed() : g.clone();
      g.dispose();
      const np = ng.attributes.position;
      const norms = new Float32Array(np.count * 3);
      const cols = new Float32Array(np.count * 3);
      const tmp = new THREE.Color();
      const dir = new THREE.Vector3();
      for (let i = 0; i < np.count; i++) {
        const dx = np.getX(i) - crownCenter.x;
        const dy = np.getY(i) - crownCenter.y;
        const dz = np.getZ(i) - crownCenter.z;
        const rad = Math.hypot(dx, dy, dz);
        if (rad > 1e-6) dir.set(dx / rad, dy / rad, dz / rad); else dir.set(0, 1, 0);
        dir.y = dir.y * 0.85 + 0.18;
        dir.normalize();
        norms[i * 3 + 0] = dir.x; norms[i * 3 + 1] = dir.y; norms[i * 3 + 2] = dir.z;
        const hT = Math.max(0, Math.min(1, (np.getY(i) - 0.18) / 0.80));
        const rT = Math.max(0, Math.min(1, rad / Math.max(0.14, 0.34 * (1 - f * 0.45))));
        const ao = Math.max(0, Math.min(1, hT * 0.40 + rT * 0.60));
        tmp.copy(cBot).lerp(cTop, Math.pow(ao, 0.85));
        cols[i * 3 + 0] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
      }
      ng.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
      ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      crownParts.push(ng);
    }
  }
  // Delicate crown leader sprigs
  for (let k = 0; k < 4; k++) {
    crownParts.push(
      buildArchedCard(0.13, 0.16, 0.03, new THREE.Vector3(leanX, 0.88, leanZ), (k / 4) * Math.PI + rng() * 0.3, (rng() - 0.5) * 0.25, 0, crownCenter, cBot, cTop, 0.18, 1.05)
    );
  }

  const barkGeo = mergeGeometries(trunkParts, false);
  trunkParts.forEach(p => p.dispose());
  barkGeo.computeVertexNormals();
  const crownGeo = mergeGeometries(crownParts, false);
  crownParts.forEach(p => p.dispose());
  return { barkGeo, crownGeo };
}

function buildDecidPrototype(seed) {
  const rng = makeRng(seed);
  const trunkParts = [];
  const leafParts = [];

  // Natural multi-level hardwood branching (curved trunk → primary limbs → forked twigs)
  const bendX = (rng() - 0.5) * 0.075;
  const bendZ = (rng() - 0.5) * 0.075;
  const splitY = 0.42 + (rng() - 0.5) * 0.05;
  const lowMid = new THREE.Vector3(bendX * 0.5, splitY * 0.55, bendZ * 0.5);
  const mid = new THREE.Vector3(bendX, splitY, bendZ);
  trunkParts.push(buildFlatTaperSegment(new THREE.Vector3(0, 0, 0), lowMid, 0.030, 0.022, 6));
  trunkParts.push(buildFlatTaperSegment(lowMid, mid, 0.022, 0.015, 5));

  const tips = [];
  const nLimbs = 5;
  for (let i = 0; i < nLimbs; i++) {
    const ang = (i / nLimbs) * Math.PI * 2 + (rng() - 0.5) * 0.55;
    const sp = 0.10 + rng() * 0.06;
    const knee = new THREE.Vector3(
      bendX + Math.cos(ang) * sp * 0.65,
      splitY + 0.14 + rng() * 0.07,
      bendZ + Math.sin(ang) * sp * 0.65
    );
    trunkParts.push(buildFlatTaperSegment(mid, knee, 0.012, 0.007, 4));
    for (const s of [-1, 1]) {
      const a2 = ang + s * (0.42 + rng() * 0.25);
      const sp2 = 0.08 + rng() * 0.06;
      const tip = new THREE.Vector3(
        knee.x + Math.cos(a2) * sp2,
        knee.y + 0.11 + rng() * 0.09,
        knee.z + Math.sin(a2) * sp2
      );
      trunkParts.push(buildFlatTaperSegment(knee, tip, 0.006, 0.003, 4));
      tips.push({ pos: tip, ang: a2 });
    }
  }
  const topTip = new THREE.Vector3(bendX * 0.35, 0.85 + rng() * 0.07, bendZ * 0.35);
  trunkParts.push(buildFlatTaperSegment(mid, topTip, 0.010, 0.004, 4));
  tips.push({ pos: topTip, ang: rng() * Math.PI * 2 });

  const crownCenter = new THREE.Vector3(bendX * 0.5, 0.72, bendZ * 0.5);
  const cBot = new THREE.Color(0x2e2724);
  const cTop = new THREE.Color(0xffffff);

  // Smaller, denser overlapping leaf sprigs (2x count, ~half size) with deep inner-crown AO
  for (const t of tips) {
    const sprigs = 8;
    for (let k = 0; k < sprigs; k++) {
      const sz = 0.11 + rng() * 0.055;
      const rotY = t.ang + (k / sprigs) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const pitch = 0.25 + rng() * 0.95;
      const roll = (rng() - 0.5) * 0.55;
      const pos = t.pos.clone().add(new THREE.Vector3((rng() - 0.5) * 0.065, (rng() - 0.5) * 0.045, (rng() - 0.5) * 0.065));
      leafParts.push(buildArchedCard(sz, sz, 0.032, pos, rotY, pitch, roll, crownCenter, cBot, cTop, 0.50, 1.02));
    }
  }

  const barkGeo = mergeGeometries(trunkParts, false);
  trunkParts.forEach(p => p.dispose());
  barkGeo.computeVertexNormals();
  const leafGeo = mergeGeometries(leafParts, false);
  leafParts.forEach(p => p.dispose());
  return { barkGeo, leafGeo };
}

function buildShrubPrototype(seed) {
  const rng = makeRng(seed);
  const parts = [];
  const center = new THREE.Vector3(0, 0.28, 0);
  const cBot = new THREE.Color(0x27352e);
  const cTop = new THREE.Color(0xeef4ec);
  for (let i = 0; i < 20; i++) {
    const ang = (i / 20) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const rad = i < 4 ? 0.05 : 0.20 + rng() * 0.28;
    const sz = 0.46 + rng() * 0.22;
    const pos = new THREE.Vector3(Math.cos(ang) * rad, -0.02 + rng() * 0.20, Math.sin(ang) * rad);
    parts.push(buildArchedCard(sz, sz, 0.11, pos, ang + rng() * 0.8, 0.22 + rng() * 0.72, (rng() - 0.5) * 0.45, center, cBot, cTop, 0.0, 0.90));
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  return merged;
}

function buildMossyBoulderGeometry(idx, bk) {
  const g = new THREE.IcosahedronGeometry(1.45 * bk, 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const w = 1.0 + 0.14 * Math.sin(x * 1.4 + idx * 2.1) * Math.cos(z * 1.3 - idx);
    pos.setXYZ(i, x * w * 1.14, y * w * 0.58, z * w * 0.96);
  }
  g.computeVertexNormals();
  const nPos = g.attributes.position;
  const norm = g.attributes.normal;
  const cols = new Float32Array(nPos.count * 3);
  const stoneC = new THREE.Color(0x6e7380);
  const mossC = new THREE.Color(0x5e7861);
  const tmp = new THREE.Color();
  for (let i = 0; i < nPos.count; i++) {
    const up = Math.max(0, Math.min(1, (norm.getY(i) - 0.50) / 0.38));
    tmp.copy(stoneC).lerp(mossC, up * 0.68);
    cols[i * 3 + 0] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function drawWrapped(g, s, x, y, fn) {
  for (const ox of [-s, 0, s]) {
    for (const oy of [-s, 0, s]) {
      if (x + ox > -s * 0.25 && x + ox < s * 1.25 && y + oy > -s * 0.25 && y + oy < s * 1.25) {
        fn(x + ox, y + oy);
      }
    }
  }
}

function makeForestFloorTex() {
  // Neutral grayscale-to-warm painterly base multiplied by seasonal groundMat.color so fall/spring/summer/winter stay crisp
  return makeTiledCanvasTex(512, 22, 22, (g, s) => {
    const rng = makeRng(2107);
    g.fillStyle = '#cfcdc4';
    g.fillRect(0, 0, s, s);

    // Broad organic mossy & earth patches (toroidally wrapped for seamless tiling)
    for (let i = 0; i < 64; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const r = s * (0.07 + rng() * 0.14);
      const tone = rng() < 0.45 ? 'rgba(130, 128, 112, 0.24)' : rng() < 0.78 ? 'rgba(218, 210, 186, 0.22)' : 'rgba(98, 92, 82, 0.22)';
      drawWrapped(g, s, x, y, (px, py) => {
        const gr = g.createRadialGradient(px, py, r * 0.1, px, py, r);
        gr.addColorStop(0, tone);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(px, py, r, 0, Math.PI * 2);
        g.fill();
      });
    }

    // Painterly directional grass/pine-needle brush strokes
    for (let i = 0; i < 1100; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const len = 8 + rng() * 20;
      const ang = (rng() - 0.5) * Math.PI * 0.9;
      const v = Math.round(135 + rng() * 98);
      const alpha = 0.18 + rng() * 0.24;
      const w = 1.6 + rng() * 3.0;
      g.strokeStyle = `rgba(${v + 4},${v},${v - 10},${alpha})`;
      g.lineWidth = w;
      g.lineCap = 'round';
      drawWrapped(g, s, x, y, (px, py) => {
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len * 0.65);
        g.stroke();
      });
    }

    // Subtle scattered pebbles & fallen pine-needle flecks
    for (let i = 0; i < 360; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const rx = 2.0 + rng() * 4.5;
      const ry = rx * (0.45 + rng() * 0.35);
      const rot = rng() * Math.PI;
      const dark = rng() < 0.55;
      g.fillStyle = dark ? 'rgba(84, 78, 70, 0.28)' : 'rgba(232, 224, 200, 0.28)';
      drawWrapped(g, s, x, y, (px, py) => {
        g.save();
        g.translate(px, py);
        g.rotate(rot);
        g.beginPath();
        g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      });
    }
  });
}

function makeGroundBumpTex() {
  return makeTiledCanvasTex(256, 22, 22, (g, s) => {
    const rng = makeRng(3301);
    g.fillStyle = '#808080';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 120; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const r = 8 + rng() * 24;
      const v = rng() < 0.5 ? 105 : 155;
      drawWrapped(g, s, x, y, (px, py) => {
        const gr = g.createRadialGradient(px, py, 1, px, py, r);
        gr.addColorStop(0, `rgba(${v},${v},${v},0.25)`);
        gr.addColorStop(1, 'rgba(128,128,128,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(px, py, r, 0, Math.PI * 2);
        g.fill();
      });
    }
    for (let i = 0; i < 500; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const v = rng() < 0.5 ? 85 : 185;
      g.fillStyle = `rgba(${v},${v},${v},0.22)`;
      g.fillRect(x, y, 2 + rng() * 4, 2 + rng() * 3);
    }
  }, false);
}

function makeMeadowGroundTex() {
  // 1×1 organic painted clearing pad centered under the house (soft golden meadow, mossy patches, subtle worn soil)
  return makeCanvasTex(512, (g, s) => {
    const rng = makeRng(4419);
    g.fillStyle = '#d4d1c2';
    g.fillRect(0, 0, s, s);

    // Broad dappled meadow sunlight & cooler mossy patches around the yard
    for (let i = 0; i < 72; i++) {
      const a = rng() * Math.PI * 2;
      const rr = Math.pow(rng(), 0.72) * s * 0.48;
      const x = s * 0.5 + Math.cos(a) * rr;
      const y = s * 0.5 + Math.sin(a) * rr;
      const r = s * (0.06 + rng() * 0.12);
      const tone =
        rng() < 0.42 ? 'rgba(232, 224, 188, 0.28)' :
        rng() < 0.76 ? 'rgba(148, 154, 128, 0.26)' :
                       'rgba(182, 166, 134, 0.22)';
      const gr = g.createRadialGradient(x, y, r * 0.1, x, y, r);
      gr.addColorStop(0, tone);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }

    // Soft sweeping mowed/tufted meadow brushwork
    for (let i = 0; i < 1600; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const len = 6 + rng() * 14;
      const ang = -Math.PI * 0.5 + (rng() - 0.5) * 1.4;
      const v = Math.round(145 + rng() * 98);
      g.strokeStyle = `rgba(${v + 8},${v + 4},${v - 14},${0.16 + rng() * 0.22})`;
      g.lineWidth = 1.3 + rng() * 2.4;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      g.stroke();
    }

    // Very soft sandy earth wear around house/walkway zone
    const cx = s * 0.53, cy = s * 0.58;
    const wg = g.createRadialGradient(cx, cy, s * 0.04, cx, cy, s * 0.26);
    wg.addColorStop(0, 'rgba(196, 180, 152, 0.24)');
    wg.addColorStop(1, 'rgba(196, 180, 152, 0)');
    g.fillStyle = wg;
    g.beginPath();
    g.arc(cx, cy, s * 0.26, 0, Math.PI * 2);
    g.fill();
  });
}

function makeGravelDriveTex() {
  return makeTiledCanvasTex(512, 2, 2, (g, s) => {
    const rng = makeRng(5521);
    g.fillStyle = '#c8bca9';
    g.fillRect(0, 0, s, s);
    // Very subtle compacted earth variation (low contrast so it never looks like a repeating grid)
    for (let i = 0; i < 24; i++) {
      const x = rng() * s, y = rng() * s, r = 55 + rng() * 90;
      const v = rng() < 0.5 ? 'rgba(176,164,148,0.12)' : 'rgba(218,208,192,0.12)';
      drawWrapped(g, s, x, y, (px, py) => {
        const gr = g.createRadialGradient(px, py, 6, px, py, r);
        gr.addColorStop(0, v);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(px, py, r, 0, Math.PI * 2);
        g.fill();
      });
    }
    // Fine speckled gravel stones
    for (let i = 0; i < 1800; i++) {
      const x = rng() * s, y = rng() * s;
      const r = 1.2 + rng() * 2.6;
      const c = Math.round(138 + rng() * 92);
      g.fillStyle = `rgba(${c + 6},${c + 1},${c - 5},${0.20 + rng() * 0.22})`;
      drawWrapped(g, s, x, y, (px, py) => {
        g.beginPath();
        g.arc(px, py, r, 0, Math.PI * 2);
        g.fill();
      });
    }
  });
}

function makeGrassTuftTex() {
  return makeCanvasTex(128, (g, s) => {
    g.clearRect(0, 0, s, s);
    const rng = makeRng(6217);
    const n = 13;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const bx = s * (0.18 + t * 0.64) + (rng() - 0.5) * 8;
      const lean = (t - 0.5) * s * 0.52 + (rng() - 0.5) * 14;
      const h = s * (0.48 + (1 - Math.abs(t - 0.5) * 1.4) * 0.36 + rng() * 0.14);
      const bw = 7 + rng() * 4.5;
      // Soft gradient from darker grounded root to bright sunlit tip (tinted by grassMat color)
      const gr = g.createLinearGradient(bx, s, bx + lean, s - h);
      gr.addColorStop(0.0, '#787a6c');
      gr.addColorStop(0.45, '#cfd1be');
      gr.addColorStop(1.0, '#ffffff');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(bx - bw * 0.5, s);
      g.quadraticCurveTo(bx + lean * 0.25 - bw * 0.28, s - h * 0.55, bx + lean, s - h);
      g.quadraticCurveTo(bx + lean * 0.42 + bw * 0.32, s - h * 0.48, bx + bw * 0.5, s);
      g.closePath();
      g.fill();
    }
  });
}

function makeFallenLeafPatchTex() {
  return makeCanvasTex(256, (g, s) => {
    g.clearRect(0, 0, s, s);
    const rng = makeRng(7411);

    // Soft feathered earthy mulch wash so edges melt gently into the mossy grass
    const base = g.createRadialGradient(s * 0.5, s * 0.5, s * 0.04, s * 0.5, s * 0.5, s * 0.48);
    base.addColorStop(0.0, 'rgba(118, 86, 54, 0.34)');
    base.addColorStop(0.55, 'rgba(104, 78, 52, 0.16)');
    base.addColorStop(1.0, 'rgba(104, 78, 52, 0.0)');
    g.fillStyle = base;
    g.fillRect(0, 0, s, s);

    // Muted, varied autumn litter leaves fading out toward the rim
    const palette = ['#b85e38', '#c78342', '#9c5138', '#8e623d', '#c7a24f', '#73513a', '#a66b3a'];
    for (let i = 0; i < 64; i++) {
      const a = rng() * Math.PI * 2;
      const rrNorm = Math.pow(rng(), 0.78);
      const rr = rrNorm * s * 0.45;
      const x = s * 0.5 + Math.cos(a) * rr;
      const y = s * 0.5 + Math.sin(a) * rr;
      const w = s * (0.022 + rng() * 0.024);
      const h = w * (0.45 + rng() * 0.25);
      const rot = rng() * Math.PI * 2;
      const alpha = (1 - rrNorm * 0.78) * (0.52 + rng() * 0.36);
      g.save();
      g.globalAlpha = Math.max(0.08, Math.min(0.92, alpha));
      g.translate(x, y);
      g.rotate(rot);
      g.fillStyle = palette[Math.floor(rng() * palette.length)];
      g.beginPath();
      g.ellipse(0, 0, w, h, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  });
}

function buildGrassClumpPrototype() {
  const rng = makeRng(2718);
  const cBot = new THREE.Color(0x6f7350);
  const cTop = new THREE.Color(0xe6dfb8);
  const tmp = new THREE.Color();
  const verts = [];
  const cols = [];
  const nBlades = 11;
  for (let b = 0; b < nBlades; b++) {
    const a = (b / nBlades) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const rad = rng() * 0.58;
    const bx = Math.cos(a) * rad;
    const bz = Math.sin(a) * rad;
    const h = 0.72 + rng() * 0.62;
    const w = 0.055 + rng() * 0.025;
    const lean = 0.14 + rng() * 0.28; // graceful slight outward arc, still mostly upright
    const dx = Math.cos(a + (rng() - 0.5) * 0.5);
    const dz = Math.sin(a + (rng() - 0.5) * 0.5);
    // Perpendicular width axis
    const px = -dz;
    const pz = dx;
    const segs = 3;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const w0 = w * (1 - t0 * 0.85);
      const w1 = w * (1 - t1 * 0.96);
      const x0 = bx + dx * lean * t0 * t0, y0 = h * t0 - 0.04, z0 = bz + dz * lean * t0 * t0;
      const x1 = bx + dx * lean * t1 * t1, y1 = h * t1 - 0.04, z1 = bz + dz * lean * t1 * t1;
      const c0 = tmp.copy(cBot).lerp(cTop, Math.pow(t0, 0.85));
      const r0 = c0.r, g0 = c0.g, b0 = c0.b;
      const c1 = tmp.copy(cBot).lerp(cTop, Math.pow(t1, 0.85));
      const r1 = c1.r, g1 = c1.g, b1 = c1.b;
      if (s < segs - 1) {
        // Quad as 2 triangles
        verts.push(
          x0 - px * w0, y0, z0 - pz * w0,
          x0 + px * w0, y0, z0 + pz * w0,
          x1 + px * w1, y1, z1 + pz * w1,
          x0 - px * w0, y0, z0 - pz * w0,
          x1 + px * w1, y1, z1 + pz * w1,
          x1 - px * w1, y1, z1 - pz * w1
        );
        cols.push(r0, g0, b0, r0, g0, b0, r1, g1, b1, r0, g0, b0, r1, g1, b1, r1, g1, b1);
      } else {
        // Pointed grass blade tip
        verts.push(
          x0 - px * w0, y0, z0 - pz * w0,
          x0 + px * w0, y0, z0 + pz * w0,
          x1, y1, z1
        );
        cols.push(r0, g0, b0, r0, g0, b0, r1, g1, b1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const norms = new Float32Array(verts.length);
  for (let i = 0; i < norms.length; i += 3) { norms[i] = 0; norms[i + 1] = 1; norms[i + 2] = 0; }
  geo.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
  return geo;
}

function buildFirewatchForestAndYard(windUniform, styleUniforms) {
  // Hide default Classic single-cone pines, ball trees, round shrubs & simple boulders
  for (const m of [trunks, canopies, twigs, cones]) {
    if (m) m.visible = false;
  }
  if (PLANTS.meshes) {
    if (PLANTS.meshes[0]) PLANTS.meshes[0].visible = false;
    if (PLANTS.meshes[1]) PLANTS.meshes[1].visible = false;
    if (PLANTS.meshes[2]) PLANTS.meshes[2].visible = false;
  }
  if (PLANTS.boulders) PLANTS.boulders.visible = false;
  if (PATIO.crowns) {
    for (const c of PATIO.crowns) if (c) c.visible = false;
  }

  // Quiet Firewatch-style procedural splat ground (zero repeating canvas textures, zero pasted images, dead-matte)
  if (groundMat) {
    groundMat.map = null;
    groundMat.bumpMap = null;
    groundMat.roughness = 1.0;
    groundMat.metalness = 0.0;
    groundMat.envMapIntensity = 0.0;
    applyGroundDistanceFog(groundMat, styleUniforms, windUniform);
    groundMat.needsUpdate = true;
  }
  if (clearMat) {
    clearMat.map = null;
    clearMat.bumpMap = null;
    clearMat.roughness = 1.0;
    clearMat.metalness = 0.0;
    clearMat.envMapIntensity = 0.0;
    clearMat.polygonOffset = true;
    clearMat.polygonOffsetFactor = -1;
    clearMat.polygonOffsetUnits = -2;
    applyGroundDistanceFog(clearMat, styleUniforms, windUniform);
    clearMat.needsUpdate = true;
    // Lock transparent draw order: clearing pad (-2) → fallen leaves (-1) → window glass (0)
    // so looking through the big living room window never swaps draw order / flickers
    for (const ch of LAND.children) {
      if (ch.isMesh && ch.material === clearMat) ch.renderOrder = -2;
    }
  }
  const driveMeshes = LAND.children.filter(
    ch => ch.isMesh && ch.material?.isMeshStandardMaterial && ch.material.side === THREE.DoubleSide && ch.material.color
  );
  const fwDriveMat = driveMeshes[0]?.material;
  if (fwDriveMat) {
    fwDriveMat.map = makeGravelDriveTex();
    fwDriveMat.color.setHex(0xcab59c);
    fwDriveMat.roughness = 1.0;
    fwDriveMat.metalness = 0.0;
    fwDriveMat.envMapIntensity = 0.0;
    fwDriveMat.needsUpdate = true;
  }
  for (const dm of driveMeshes) {
    if (dm.geometry && !dm.geometry.attributes.uv && dm.geometry.attributes.position) {
      const pos = dm.geometry.attributes.position;
      const uvs = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uvs[i * 2 + 0] = pos.getX(i) / 36;
        uvs[i * 2 + 1] = pos.getZ(i) / 36;
      }
      dm.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
  }

  const texLoader = new THREE.TextureLoader();
  const pineTex = texLoader.load('./assets/firewatch/pine_sprig.png', () => wake(10));
  pineTex.colorSpace = THREE.SRGBColorSpace;
  pineTex.anisotropy = 4;
  const leafTex = texLoader.load('./assets/firewatch/leaf_sprig.png', () => wake(10));
  leafTex.colorSpace = THREE.SRGBColorSpace;
  leafTex.anisotropy = 4;
  const grassTuftTex = makeGrassTuftTex();
  const fallenLeafTex = makeFallenLeafPatchTex();

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x5c4445,
    roughness: 0.96,
    flatShading: false,
    envMapIntensity: 0.22,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pineTex,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.88,
    flatShading: false,
    envMapIntensity: 0.28,
  });
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: leafTex,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.84,
    flatShading: false,
    envMapIntensity: 0.30,
  });
  const shrubMat = new THREE.MeshStandardMaterial({
    color: 0x587a58,
    map: leafTex,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.86,
    flatShading: false,
    envMapIntensity: 0.28,
  });
  const pineDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: pineTex,
    alphaTest: 0.36,
  });
  const leafDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: leafTex,
    alphaTest: 0.36,
  });
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0xa2a96e,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
    flatShading: false,
    envMapIntensity: 0.0,
  });
  // Prevent gl_FrontFacing from flipping grass normals downward (fixes pitch-black backface blades)
  {
    const prevOBC = grassMat.onBeforeCompile;
    const prevKey = grassMat.customProgramCacheKey;
    grassMat.onBeforeCompile = (shader, r) => {
      if (prevOBC) prevOBC(shader, r);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);`
      );
    };
    grassMat.customProgramCacheKey = () => `${prevKey ? prevKey.call(grassMat) + '_' : ''}fwGrassUpNrm`;
  }
  const fallenLeavesMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: fallenLeafTex,
    transparent: true,
    alphaTest: 0.03,
    opacity: 0.88,
    roughness: 0.95,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    envMapIntensity: 0.16,
  });
  const boulderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    flatShading: false,
    envMapIntensity: 0.26,
  });
  for (const m of [barkMat, pineMat, leafMat, shrubMat, grassMat, fallenLeavesMat, boulderMat]) exteriorLightsOnly(m);
  applyWindSway(pineMat, windUniform, 0.018, 1.0);
  applyWindSway(leafMat, windUniform, 0.024, 1.0);
  applyWindSway(grassMat, windUniform, 0.16, 0.7);
  applyStylizedShading(barkMat, styleUniforms, 0.14, 0.14);
  applyStylizedShading(pineMat, styleUniforms, 0.14, 0.12);
  applyStylizedShading(leafMat, styleUniforms, 0.14, 0.14);
  applyStylizedShading(shrubMat, styleUniforms, 0.16, 0.14);
  applyStylizedShading(grassMat, styleUniforms, 0.12, 0.08);
  applyStylizedShading(boulderMat, styleUniforms, 0.18, 0.18);

  const dummy = new THREE.Object3D();

  // Extra denser, slender young trees for Firewatch (matches IMG_1914.jpg woods, zero extra draw calls)
  const fRng = makeRng(4242);
  const allPines = pines.map(t => ({ x: t.x, y: t.y, z: t.z, h: t.h, k: t.k, extra: false }));
  const allDecid = decid.map(t => ({ x: t.x, y: t.y, z: t.z, h: t.h, k: t.k, extra: false }));
  for (let i = 0; i < 620 && allDecid.length < decid.length + 340; i++) {
    const a = fRng() * Math.PI * 2;
    const r = 56 + Math.pow(fRng(), 0.72) * 234;
    const x = CX + Math.cos(a) * r;
    const z = CZ + Math.sin(a) * r;
    const southView = Math.sin(a) > 0.55 && r < 240;
    if ((southView && fRng() < 0.85) || nearDrive(x, z, 15)) continue;
    const t = { x, z, y: terrainY(x, z), h: 32 + fRng() * 28, k: fRng(), extra: true };
    if (fRng() < 0.12 && allPines.length < pines.length + 45) allPines.push(t);
    else allDecid.push(t);
  }

  // Tiered Firewatch Pines
  const pineProto = buildPinePrototype(303);
  const pineBarkInst = new THREE.InstancedMesh(pineProto.barkGeo, barkMat, allPines.length);
  const pineCrownInst = new THREE.InstancedMesh(pineProto.crownGeo, pineMat, allPines.length);
  pineCrownInst.customDepthMaterial = pineDepthMat;
  pineBarkInst.castShadow = true;
  pineCrownInst.castShadow = true;
  pineCrownInst.receiveShadow = true;
  allPines.forEach((t, i) => {
    const sy = t.h * (t.extra ? 0.64 : 0.72);
    const sx = (22 + t.k * 10) * (t.extra ? 0.72 : 0.85);
    dummy.position.set(t.x, t.y - 0.5, t.z);
    dummy.rotation.set(0, t.k * 6.28, 0);
    dummy.scale.set(sx, sy, sx);
    dummy.updateMatrix();
    pineBarkInst.setMatrixAt(i, dummy.matrix);
    pineCrownInst.setMatrixAt(i, dummy.matrix);
  });
  pineBarkInst.instanceMatrix.needsUpdate = true;
  pineCrownInst.instanceMatrix.needsUpdate = true;
  LAND.add(pineBarkInst, pineCrownInst);

  // Layered Branched Deciduous Trees
  const decidProto = buildDecidPrototype(505);
  const decidBarkInst = new THREE.InstancedMesh(decidProto.barkGeo, barkMat, allDecid.length);
  const decidLeafInst = new THREE.InstancedMesh(decidProto.leafGeo, leafMat, allDecid.length);
  decidLeafInst.customDepthMaterial = leafDepthMat;
  decidBarkInst.castShadow = true;
  decidLeafInst.castShadow = true;
  decidLeafInst.receiveShadow = true;
  allDecid.forEach((t, i) => {
    const sy = t.h * (t.extra ? 0.62 : 0.70);
    const sx = (24 + t.k * 12) * (t.extra ? 0.68 : 0.82);
    dummy.position.set(t.x, t.y - 0.5, t.z);
    dummy.rotation.set(0, t.k * 6.28, 0);
    dummy.scale.set(sx, sy, sx);
    dummy.updateMatrix();
    decidBarkInst.setMatrixAt(i, dummy.matrix);
    decidLeafInst.setMatrixAt(i, dummy.matrix);
  });
  decidBarkInst.instanceMatrix.needsUpdate = true;
  decidLeafInst.instanceMatrix.needsUpdate = true;
  LAND.add(decidBarkInst, decidLeafInst);

  // Layered Foundation & Patio Shrubs (matching exact original shrub positions)
  const rng = makeRng(707);
  const shrubCoords = [
    [-1.3, -3.2, 1.9], [49.9, -3.3, 2.1], [51.0, 18.9, 1.8],
    [-1.0, 29.2, 1.7], [47.9, 20.6, 1.6], [24.9, 20.2, 1.4],
    [29.5, 19.9, 1.05], [40.2, 20.0, 1.0], [10.5, 29.6, 0.95],
  ];
  const shrubGeo = buildShrubPrototype(717);
  const shrubInst = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubCoords.length);
  shrubInst.customDepthMaterial = leafDepthMat;
  shrubInst.castShadow = true;
  shrubInst.receiveShadow = true;
  shrubCoords.forEach(([sx, sz, sk], i) => {
    dummy.position.set(sx, terrainY(sx, sz) - 0.08, sz);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(sk, sk * 0.95, sk);
    dummy.updateMatrix();
    shrubInst.setMatrixAt(i, dummy.matrix);
  });
  shrubInst.instanceMatrix.needsUpdate = true;
  LAND.add(shrubInst);

  // Faceted Mossy Boulders (matching exact original boulder positions)
  const boulderCoords = [[25.5, 36.2, 1.3], [17.0, 33.4, 1.0], [52.5, 37.2, 1.1], [-3.5, -4.6, 1.1]];
  boulderCoords.forEach(([bx, bz, bk], idx) => {
    const bm = new THREE.Mesh(buildMossyBoulderGeometry(idx, bk), boulderMat);
    bm.position.set(bx, terrainY(bx, bz) + 0.16 * bk, bz);
    bm.rotation.set(0, rng() * Math.PI * 2, 0);
    bm.castShadow = true;
    bm.receiveShadow = true;
    LAND.add(bm);
  });

  // Replace hard rectangular stepping stones with organic rounded beveled flagstones at exact original positions
  if (PLANTS.meshes?.[3] && PLANTS.meshes[3].isInstancedMesh) {
    const srcStones = PLANTS.meshes[3];
    srcStones.visible = false;
    const fShape = new THREE.Shape();
    const hw = 1.28, hd = 0.68, cr = 0.34;
    fShape.moveTo(-hw + cr, -hd);
    fShape.quadraticCurveTo(0, -hd - 0.14, hw - cr, -hd);
    fShape.quadraticCurveTo(hw + 0.08, -hd, hw + 0.04, 0);
    fShape.quadraticCurveTo(hw + 0.08, hd, hw - cr, hd);
    fShape.quadraticCurveTo(0, hd + 0.12, -hw + cr, hd);
    fShape.quadraticCurveTo(-hw - 0.08, hd, -hw - 0.04, 0);
    fShape.quadraticCurveTo(-hw - 0.08, -hd, -hw + cr, -hd);
    const fGeo = new THREE.ExtrudeGeometry(fShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.075,
      bevelSegments: 3,
      curveSegments: 8,
    });
    fGeo.rotateX(-Math.PI / 2);
    fGeo.translate(0, 0.02, 0);
    fGeo.computeVertexNormals();
    const flagMat = new THREE.MeshStandardMaterial({
      color: 0x868a91,
      roughness: 0.90,
      flatShading: false,
      envMapIntensity: 0.24,
    });
    exteriorLightsOnly(flagMat);
    applyStylizedShading(flagMat, styleUniforms, 0.16, 0.22);
    const flagInst = new THREE.InstancedMesh(fGeo, flagMat, srcStones.count);
    flagInst.receiveShadow = true;
    flagInst.castShadow = false;
    const tmpM = new THREE.Matrix4();
    for (let i = 0; i < srcStones.count; i++) {
      srcStones.getMatrixAt(i, tmpM);
      flagInst.setMatrixAt(i, tmpM);
    }
    flagInst.instanceMatrix.needsUpdate = true;
    LAND.add(flagInst);
  }

  // Stylized Wind-Swaying Grass Meadow Carpet (1 draw call, low broad overlapping drifts + accent tufts)
  const grassTarget = LITE ? 520 : 1200;
  const grassPlaces = [];
  // Soften the straight house foundation drip-strip edge with low tucked grass tufts
  for (const [fx, fz] of [
    [25.6, 20.6], [28.4, 20.8], [33.5, 20.7], [37.8, 20.9], [43.2, 20.7], [47.2, 21.0],
    [49.4, 17.5], [49.8, 12.2], [49.7, 6.4], [49.5, 1.2],
    [1.8, 29.8], [6.2, 30.1], [11.8, 30.0], [15.8, 30.1], [-0.9, 25.0], [-0.8, 19.6],
  ]) {
    grassPlaces.push([fx + (rng() - 0.5) * 0.8, fz + (rng() - 0.5) * 0.6, 0.48 + rng() * 0.24, rng() * Math.PI * 2, true]);
  }
  // Cozy accent tufts near the entry boulders
  for (const [bx, bz] of [[25.5, 36.2], [17.0, 33.4], [52.5, 37.2], [29.0, 34.8], [41.5, 36.2], [10.0, 30.8]]) {
    for (let k = 0; k < 4; k++) {
      const a = rng() * Math.PI * 2;
      const rr = 1.6 + rng() * 2.8;
      grassPlaces.push([bx + Math.cos(a) * rr, bz + Math.sin(a) * rr, 0.65 + rng() * 0.36, rng() * Math.PI * 2, false]);
    }
  }
  // Continuous low broad lawn carpet across the clearing (gives immediate 3D parallax + wind shimmer)
  for (let i = 0; i < 1600 && grassPlaces.length < grassTarget; i++) {
    const a = rng() * Math.PI * 2;
    const r = 10 + Math.pow(rng(), 0.78) * 62;
    const cx = CX + Math.cos(a) * r;
    const cz = CZ + Math.sin(a) * r;
    if (nearDrive(cx, cz, 10.5) || Math.hypot(cx - PATIO_AT[0], cz - PATIO_AT[1]) < 11.2) continue;
    if (cx > -4.5 && cx < 52.5 && cz > -4.5 && cz < 22.5) continue;
    if (cx > 0.5 && cx < 17.5 && cz > 17.0 && cz < 29.0) continue;
    const clusterN = 4 + Math.floor(rng() * 5);
    const isCarpet = rng() < 0.68;
    for (let k = 0; k < clusterN && grassPlaces.length < grassTarget; k++) {
      const gx = cx + (rng() - 0.5) * 6.5;
      const gz = cz + (rng() - 0.5) * 6.5;
      if (nearDrive(gx, gz, 9.5) || Math.hypot(gx - PATIO_AT[0], gz - PATIO_AT[1]) < 10.5) continue;
      if (gx > -3.5 && gx < 51.5 && gz > -3.5 && gz < 21.5) continue;
      if (gx > 1.0 && gx < 17.0 && gz > 17.5 && gz < 28.5) continue;
      grassPlaces.push([gx, gz, 0.72 + rng() * 0.56, rng() * Math.PI * 2, isCarpet]);
    }
  }
  const grassGeo = buildGrassClumpPrototype();
  const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassPlaces.length);
  grassInst.castShadow = false;
  grassInst.receiveShadow = true;
  grassPlaces.forEach(([gx, gz, sc, rot, isCarpet], i) => {
    dummy.position.set(gx, terrainY(gx, gz) - 0.04, gz);
    dummy.rotation.set(0, rot, 0);
    const sy = isCarpet ? sc * (0.58 + rng() * 0.24) : sc * (0.76 + rng() * 0.30);
    const sx = isCarpet ? sc * 1.05 : sc * 0.92;
    dummy.scale.set(sx, sy, sx);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
  });
  grassInst.instanceMatrix.needsUpdate = true;
  LAND.add(grassInst);

  // Scattered Fallen Autumn Leaf Litter hugging deciduous tree bases, patio birch, and wooded clearing edge
  const leafPatchTarget = LITE ? 120 : 260;
  const leafPatchPlaces = [];
  // Hug the real deciduous trees near the house so litter looks naturally shed
  for (const t of decid) {
    if (leafPatchPlaces.length >= leafPatchTarget - 24) break;
    const dist = Math.hypot(t.x - CX, t.z - CZ);
    if (dist > 155) continue;
    const n = dist < 95 ? 2 : 1;
    for (let k = 0; k < n && leafPatchPlaces.length < leafPatchTarget - 24; k++) {
      const a = rng() * Math.PI * 2;
      const rr = 1.8 + rng() * 5.2;
      const lx = t.x + Math.cos(a) * rr;
      const lz = t.z + Math.sin(a) * rr;
      if (nearDrive(lx, lz, 9.5)) continue;
      leafPatchPlaces.push([lx, lz, 7.5 + rng() * 7.0, rng() * Math.PI * 2]);
    }
  }
  // Soft drifts around the clearing border & patio birch
  for (let i = 0; i < 400 && leafPatchPlaces.length < leafPatchTarget; i++) {
    const a = rng() * Math.PI * 2;
    const r = 42 + Math.pow(rng(), 0.72) * 70;
    const lx = CX + Math.cos(a) * r;
    const lz = CZ + Math.sin(a) * r;
    if (nearDrive(lx, lz, 10.5) || Math.hypot(lx - PATIO_AT[0], lz - PATIO_AT[1]) < 9.5) continue;
    if (lx > -4 && lx < 52 && lz > -4 && lz < 23) continue;
    leafPatchPlaces.push([lx, lz, 6.8 + rng() * 6.5, rng() * Math.PI * 2]);
  }
  const leafPatchGeo = new THREE.PlaneGeometry(1, 1);
  leafPatchGeo.rotateX(-Math.PI / 2);
  const fallenLeavesInst = new THREE.InstancedMesh(leafPatchGeo, fallenLeavesMat, leafPatchPlaces.length);
  fallenLeavesInst.castShadow = false;
  fallenLeavesInst.receiveShadow = true;
  fallenLeavesInst.renderOrder = -1;
  leafPatchPlaces.forEach(([lx, lz, sc, rot], i) => {
    const ly = terrainY(lx, lz) + 0.06;
    dummy.position.set(lx, ly, lz);
    dummy.rotation.set(0, rot, 0);
    dummy.scale.set(sc, 1, sc);
    dummy.updateMatrix();
    fallenLeavesInst.setMatrixAt(i, dummy.matrix);
  });
  fallenLeavesInst.instanceMatrix.needsUpdate = true;
  LAND.add(fallenLeavesInst);

  // Replace Classic polygon patio birch crowns with airy realistic golden leaf sprigs
  const birchCrownMat = new THREE.MeshStandardMaterial({
    color: 0xe6b64c,
    map: leafTex,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.84,
    flatShading: false,
    envMapIntensity: 0.30,
  });
  exteriorLightsOnly(birchCrownMat);
  applyWindSway(birchCrownMat, windUniform, 0.028, 1.0);
  applyStylizedShading(birchCrownMat, styleUniforms, 0.24, 0.30);
  const birchCrowns = [];
  if (PATIO.grp) {
    const birchSpecs = [
      [-9.6, 20.6, -5.6, 6.8, 811],
      [-11.4, 17.1, 3.6, 5.2, 823],
    ];
    for (const [bx, by, bz, crScale, seed] of birchSpecs) {
      const brng = makeRng(seed);
      const parts = [];
      const center = new THREE.Vector3(0, 0.18, 0);
      const cBot = new THREE.Color(0x3b3120);
      const cTop = new THREE.Color(0xffffff);
      for (let i = 0; i < 42; i++) {
        const a = (i / 42) * Math.PI * 2 + (brng() - 0.5) * 0.45;
        const rr = i < 8 ? brng() * 0.20 : 0.22 + brng() * 0.48;
        const py = (brng() - 0.45) * 0.72;
        const sz = 0.42 + brng() * 0.22;
        const pos = new THREE.Vector3(Math.cos(a) * rr, py - sz * 0.28, Math.sin(a) * rr);
        parts.push(buildArchedCard(sz, sz, 0.08, pos, a + brng() * 1.1, 0.20 + brng() * 0.85, (brng() - 0.5) * 0.55, center, cBot, cTop, -0.78, 1.02));
      }
      const bGeo = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      const bm = new THREE.Mesh(bGeo, birchCrownMat);
      bm.position.set(bx, by, bz);
      bm.scale.set(crScale * 1.12, crScale * 1.02, crScale * 1.12);
      bm.customDepthMaterial = leafDepthMat;
      bm.castShadow = true;
      bm.receiveShadow = true;
      bm.name = `firewatchBirchCrown_${seed}`;
      PATIO.grp.add(bm);
      birchCrowns.push(bm);
    }
  }

  return { pineCrownInst, decidLeafInst, shrubInst, grassInst, fallenLeavesInst, birchCrowns, birchCrownMat, pineMat, leafMat, shrubMat, grassMat, fallenLeavesMat, barkMat };
}

function applyFirewatchSeason(name, forest) {
  const palettes = {
    fall:   {
      ground: 0x76745b,
      clearing: 0xa8a268,
      leaves: [0xd96136, 0xe88b3a, 0xe8b54c, 0xb84838, 0xc97b38],
      birch: 0xe6b448,
      pine: 0x488278,
      grass: 0xc2b46b,
      fern: 0x996d42,
      shrub: 0x4d8771,
      showLeaves: true,
      showFallenLeaves: true,
    },
    spring: {
      ground: 0x667f64,
      clearing: 0x99bc72,
      leaves: [0x6ea34e, 0x87b85e, 0x558a48, 0x9ec46a],
      birch: 0x9cc464,
      pine: 0x2e5e57,
      grass: 0x98bf62,
      fern: 0x668e42,
      shrub: 0x3d7358,
      showLeaves: true,
      showFallenLeaves: false,
    },
    summer: {
      ground: 0x556f5a,
      clearing: 0x82ab5e,
      leaves: [0x3d7244, 0x4f8a48, 0x2e5e3c, 0x63994d],
      birch: 0x79a84c,
      pine: 0x28524e,
      grass: 0x84ad52,
      fern: 0x4d7a3c,
      shrub: 0x31664c,
      showLeaves: true,
      showFallenLeaves: false,
    },
    winter: {
      ground: 0xdce2ec,
      clearing: 0xeef2f7,
      leaves: [0x8b7268],
      birch: 0x8b7268,
      pine: 0x355863,
      grass: 0xc2bdb6,
      fern: 0x8c7b72,
      shrub: 0x45626b,
      showLeaves: false,
      showFallenLeaves: false,
    },
  };
  const p = palettes[name] || palettes.fall;

  if (groundMat) groundMat.color.setHex(p.ground);
  if (clearMat) clearMat.color.setHex(p.clearing);

  // Keep Classic default trees & simple props hidden (outdoor-living applySeason re-shows twigs & patio crowns!)
  for (const m of [trunks, canopies, twigs, cones]) {
    if (m) m.visible = false;
  }
  if (PLANTS.meshes) {
    if (PLANTS.meshes[0]) PLANTS.meshes[0].visible = false;
    if (PLANTS.meshes[1]) PLANTS.meshes[1].visible = false;
    if (PLANTS.meshes[2]) PLANTS.meshes[2].visible = false;
  }
  if (PLANTS.boulders) PLANTS.boulders.visible = false;
  if (PATIO.crowns) {
    for (const c of PATIO.crowns) if (c) c.visible = false;
  }

  if (forest) {
    forest.pineMat.color.setHex(p.pine);
    forest.shrubMat.color.setHex(p.shrub);
    forest.grassMat.color.setHex(p.grass);
    forest.decidLeafInst.visible = p.showLeaves;
    if (forest.fallenLeavesInst) forest.fallenLeavesInst.visible = !!p.showFallenLeaves;
    if (forest.birchCrownMat) forest.birchCrownMat.color.setHex(p.birch);
    if (forest.birchCrowns) {
      for (const bm of forest.birchCrowns) bm.visible = p.showLeaves;
    }
    if (p.showLeaves) {
      const col = new THREE.Color();
      for (let i = 0; i < forest.decidLeafInst.count; i++) {
        col.setHex(p.leaves[i % p.leaves.length]);
        forest.decidLeafInst.setColorAt(i, col);
      }
      if (forest.decidLeafInst.instanceColor) forest.decidLeafInst.instanceColor.needsUpdate = true;
    }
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
  renderer.toneMappingExposure = 1.08;

  // Start in calm late-afternoon golden hour Fall so the preview reads serenely
  RT.liveTime = false;
  state.season = 'fall';
  state.night = false;
  state.sun = 15.6;

  // Expand far clip plane for sky dome/ridges and raise near slightly for 2x better depth precision (reduces Z-fighting flicker)
  if (camera.far < 900 || camera.near < 0.35) {
    camera.near = Math.max(camera.near, 0.35);
    camera.far = Math.max(camera.far, 900);
    camera.updateProjectionMatrix();
  }

  // Position cool opposite fill light so the front south-east facade catches luminous blue-slate bounce
  fill.position.set(16, 12, 22);

  // Expand shadow box to ±72m (~236 ft radius) so all surrounding trees cast shadows while keeping soft edges
  const smRes = LITE ? 2048 : 4096;
  sun.shadow.mapSize.set(smRes, smRes);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  Object.assign(sun.shadow.camera, { left: -72, right: 72, top: 72, bottom: -72, near: 1, far: 220 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.radius = 2.6;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;

  const windUniform = { value: 0 };
  const styleUniforms = {
    rimCol: { value: new THREE.Color(0xcbd9e8) },
    liftCol: { value: new THREE.Color(0x3b5868) },
    fogNearCol: { value: new THREE.Color(0x3a5264) },
    fogFarCol: { value: new THREE.Color(0x7c8ea4) },
  };
  const { skyMat } = buildSkyDome();
  const ridgeRings = buildRidgeRings();
  const clouds = buildStylizedClouds();
  const motes = buildAtmosphereMotes();
  const glowLights = styleMaterials(styleUniforms);
  const forest = buildFirewatchForestAndYard(windUniform, styleUniforms);

  // Clear, fog-free view
  scene.fog = null;

  const syncFirewatchMood = () => {
    const m = getMoodPalette(state.season, state.sun, RT.nightOn);
    skyMat.uniforms.uHorizon.value.copy(m.horizon);
    skyMat.uniforms.uLow.value.copy(m.low);
    skyMat.uniforms.uMid.value.copy(m.mid);
    skyMat.uniforms.uZenith.value.copy(m.zenith);
    skyMat.uniforms.uSunDir.value.copy(sun.position).normalize();
    skyMat.uniforms.uSunCol.value.copy(m.sunDisc);
    skyMat.uniforms.uStars.value = m.stars;

    // Sync stylized rim highlight & cool teal-slate shadow lift to the active time of day
    styleUniforms.rimCol.value.copy(RT.nightOn ? m.hemiSky : m.horizon).lerp(m.mid, RT.nightOn ? 0.25 : 0.45);
    if (RT.nightOn) styleUniforms.rimCol.value.multiplyScalar(0.32);
    styleUniforms.liftCol.value.copy(m.hemiGround).lerp(new THREE.Color(RT.nightOn ? 0x253252 : 0x355c63), 0.55);
    if (RT.nightOn) styleUniforms.liftCol.value.multiplyScalar(0.45);

    // Sync posterized terrain gradient fog colors directly to the nearest ridge rings
    styleUniforms.fogNearCol.value.setHex(m.ridgeCols[0]);
    styleUniforms.fogFarCol.value.setHex(m.ridgeCols[2]);

    scene.background = m.fog.clone();
    if (scene.fog?.isFogExp2) {
      scene.fog.color.copy(m.fog);
      scene.fog.density = m.fogDensity;
    }

    ridgeRings.forEach((mesh, i) => {
      mesh.material.color.setHex(m.ridgeCols[i]);
    });

    clouds.cloudMat.color.copy(m.horizon).lerp(m.sunDisc, RT.nightOn ? 0.08 : 0.52);
    clouds.cloudMat.transparent = !!RT.nightOn;
    clouds.cloudMat.opacity = RT.nightOn ? 0.28 : 1.0;
    clouds.cloudMat.needsUpdate = true;

    sun.color.copy(m.sunCol);
    sun.intensity = m.sunI;
    hemi.color.copy(m.hemiSky);
    hemi.groundColor.copy(m.hemiGround);
    hemi.intensity = m.hemiI;
    // Keep shadowless fill strictly off during daylight so it never leaks evenly through walls
    fill.color.copy(m.fillCol);
    fill.intensity = m.fillI;
    fill.visible = m.fillI > 0.01;
    renderer.toneMappingExposure = m.exposure;

    const showLoft = state.floors !== 'ground';
    const isCut = state.walls === 'cutaway' || !state.roof;
    const gs = m.glowScale * (isCut ? 0.52 : 1.0);
    glowLights[0].visible = showLoft && gs > 0.01;
    glowLights[0].intensity = showLoft ? 4.6 * gs : 0;
    glowLights[1].visible = gs > 0.01;
    glowLights[1].intensity = 3.8 * gs;
    glowLights[2].visible = gs > 0.01;
    glowLights[2].intensity = 3.0 * gs;
    if (glowLights[3]) {
      glowLights[3].visible = showLoft && gs > 0.01;
      glowLights[3].intensity = showLoft ? 2.4 * gs : 0;
    }

    motes.mat.color.copy(m.moteCol);
    motes.mat.opacity = m.moteOpacity;
  };

  let baseExposure = 1.16;
  let curExposure = 1.16;
  const _inMinX = -23.6 * FT, _inMaxX = 24.0 * FT;
  const _inMinZ = -13.0 * FT, _inMaxZ = 13.1 * FT;

  const isCamIndoors = () => {
    const p = camera.position;
    if (p.y < -0.6 || p.y > 6.8) return false;
    return p.x > _inMinX && p.x < _inMaxX && p.z > _inMinZ && p.z < _inMaxZ;
  };

  RT.onSunUpdate = syncFirewatchMood;
  RT.onThemeUpdate = syncFirewatchMood;
  RT.onSeasonUpdate = name => {
    applyFirewatchSeason(name, forest);
    syncFirewatchMood();
  };
  RT.styleAnimating = true;
  RT.onStyleFrame = dt => {
    windUniform.value += dt;
    motes.step(dt);
    clouds.step(dt);
    // Gentle camera eye-exposure lift when walking indoors during daylight (no fake lights needed)
    const closed = state.roof && state.walls === 'up';
    const targetExp = (!RT.nightOn && closed && isCamIndoors()) ? baseExposure + 0.38 : baseExposure;
    if (Math.abs(targetExp - curExposure) > 0.002) {
      curExposure += (targetExp - curExposure) * Math.min(1, dt * 3.5);
      renderer.toneMappingExposure = curExposure;
    }
  };

  // Sync exterior grass/ground/trees cleanly
  const _origSync = syncFirewatchMood;
  RT.onSunUpdate = () => { _origSync(); baseExposure = renderer.toneMappingExposure; };
  RT.onThemeUpdate = RT.onSunUpdate;
  RT.onSeasonUpdate = name => { applyFirewatchSeason(name, forest); _origSync(); baseExposure = renderer.toneMappingExposure; };
  applyFirewatchSeason(state.season, forest);
  _origSync();
  baseExposure = curExposure = renderer.toneMappingExposure;
  markShadows();
  wake(10);
}
