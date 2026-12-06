// Zero-dependency orbitable 3D architectural line-art renderer on 2D HiDPI canvas.
// Uses an exact perspective-correct software Z-buffer (1/cz) for hidden-line removal
// so cushions, coffee table, hearth tiles, and walls never disappear or sort out of order.

export function createLivingLineStage(container, { onHotspotChange } = {}) {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  container.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  const markImg = new Image();
  markImg.src = 'assets/brand/brand-mark.png';
  const markSprite = document.createElement('canvas');
  markSprite.width = 128;
  markSprite.height = 115;
  const markCtx = markSprite.getContext('2d');
  let markReady = false;
  let lastSpriteInk = '';
  markImg.onload = () => { markReady = true; dirty = true; };
  const target = [10.2, 3.0, 21.0];

  const initDx = 11.5 - target[0];
  const initDy = 5.5 - target[1];
  const initDz = 1.4 - target[2];
  const initR = Math.hypot(initDx, initDy, initDz);
  const initTheta = Math.atan2(initDx, initDz);
  const initPhi = Math.acos(initDy / initR);
  let theta = initTheta;
  let phi = initPhi;
  let radius = initR;

  let targetTheta = theta;
  let targetPhi = phi;
  let targetRadius = radius;

  function parseHexRGB(hex) {
    const h = hex.replace('#', '').trim();
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    if (h.length === 6) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    return [243, 240, 234];
  }

  let currentInkRGB = [232, 241, 122];
  let targetInkRGB = [232, 241, 122];
  let inkColor = 'rgb(232, 241, 122)';
  let animTime = 0;
  let idleTime = 0;
  let autoOrbit = true;
  let dirty = true;
  let inkSyncUntil = performance.now() + 5200;

  function syncInkFromCSS(el = document.documentElement) {
    const cs = getComputedStyle(el);
    const val = (cs.getPropertyValue('--line-ink') || cs.getPropertyValue('--ink')).trim();
    if (val) {
      targetInkRGB = parseHexRGB(val);
      inkSyncUntil = performance.now() + 5200;
      dirty = true;
    }
  }

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };

  function getCamPos() {
    return [
      target[0] + radius * Math.sin(phi) * Math.sin(theta),
      target[1] + radius * Math.cos(phi),
      target[2] + radius * Math.sin(phi) * Math.cos(theta),
    ];
  }

  function makeBox([x0, x1], [y0, y1], [z0, z1], tier = 'line', item = null, mood = null, tag = null) {
    const faces = [
      { n: [1, 0, 0], pts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]] },
      { n: [-1, 0, 0], pts: [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]] },
      { n: [0, 1, 0], pts: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]] },
      { n: [0, -1, 0], pts: [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]] },
      { n: [0, 0, 1], pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
      { n: [0, 0, -1], pts: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
    ];
    return { type: 'box', faces, tier, item, mood, tag };
  }

  function makeRotBox([cx, cz], [hx, hz], [y0, y1], ang, tier = 'line', item = null, mood = null, tag = null) {
    const c = Math.cos(ang), sn = Math.sin(ang);
    const pt = (lx, y, lz) => [cx + lx * c - lz * sn, y, cz + lx * sn + lz * c];
    const p00 = y => pt(-hx, y, -hz);
    const p10 = y => pt(hx, y, -hz);
    const p11 = y => pt(hx, y, hz);
    const p01 = y => pt(-hx, y, hz);
    const faces = [
      { n: [c, 0, sn], pts: [p10(y0), p10(y1), p11(y1), p11(y0)] },
      { n: [-c, 0, -sn], pts: [p01(y0), p01(y1), p00(y1), p00(y0)] },
      { n: [0, 1, 0], pts: [p00(y1), p01(y1), p11(y1), p10(y1)] },
      { n: [0, -1, 0], pts: [p01(y0), p00(y0), p10(y0), p11(y0)] },
      { n: [-sn, 0, c], pts: [p01(y0), p11(y0), p11(y1), p01(y1)] },
      { n: [sn, 0, -c], pts: [p10(y0), p00(y0), p00(y1), p10(y1)] },
    ];
    return { type: 'box', faces, tier, item, mood, tag };
  }

  function makeCyl([cx, cz], [y0, y1], r, segs = 28, tier = 'line', item = null, mood = null, tag = null) {
    const top = [], bot = [], faces = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      top.push([x, y1, z]);
      bot.push([x, y0, z]);
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const midA = ((i + 0.5) / segs) * Math.PI * 2;
      faces.push({
        n: [Math.cos(midA), 0, Math.sin(midA)],
        pts: [bot[i], top[i], top[j], bot[j]],
      });
    }
    faces.push({ n: [0, 1, 0], pts: top });
    faces.push({ n: [0, -1, 0], pts: [...bot].reverse() });
    return { type: 'cyl', top, bot, faces, tier, item, mood, tag };
  }

  const s = -1.5;
  const nx0 = 2.51, nx1 = 10.51, wz0 = 16.54, wz1 = 16.54 + 94 / 12;
  const depth = 38 / 12, nz1 = wz0 + depth, wx1 = nx0 + depth;
  const y0 = s + 0.6, ys = s + 1.18, armY = s + 2.0, backY = s + 2.38;
  const armT = 0.5, armN = nx1 - armT, armW = wz1 - armT, bk = 0.95, q = 0.03;
  const nMid = (wx1 + armN) / 2, wMid = (nz1 + armW) / 2;

  const solids = [
    // Top step riser (6" rise from -0.5 to main-floor 0.0 at x: [10.51, 15.01])
    makeBox([10.51, 15.01], [-0.5, 0], [16.54, 16.55], 'line'),
    // Sunken steps
    makeBox([10.51, 15.01], [s, -0.5], [16.54, 17.46], 'line'),
    makeBox([10.51, 15.01], [s, -1.0], [17.46, 18.38], 'line'),
    // Raised hearth bench (flush with west/east/south walls)
    makeBox([2.51, 16.52], [s, 0], [24.54, 26.55], 'line'),
    // Fireplace insert (flush with south wall z=26.55)
    makeBox([10.98, 13.48], [0, 2.0], [25.0, 26.55], 'line', 'stove', 'burgundy'),
    // Unified TV bench (flush with stairs z=16.54 and east wall x=16.52; 3 cubby cutouts on west face)
    makeBox([15.01, 16.52], [s, 0], [16.54, 24.54], 'line', 'tv', 'forest', 'tvBench'),
    makeBox([16.4, 16.52], [0.85, 4.05], [17.54, 22.98], 'cut', 'tv', 'forest', 'tv'),

    // L-Shaped Sectional Sofa: 6 Z-buffer solids tagged 'sofaFrame' (rendered as one seamless unibody)
    makeBox([nx0, armN], [s, armY], [wz0, wz0 + 0.45], 'line', null, null, 'sofaFrame'),
    makeBox([nx0, nx0 + 0.45], [s, armY], [wz0 + 0.45, armW], 'line', null, null, 'sofaFrame'),
    makeBox([armN, nx1], [s, armY], [wz0, nz1], 'line', null, null, 'sofaFrame'),
    makeBox([nx0, wx1], [s, armY], [armW, wz1], 'line', null, null, 'sofaFrame'),
    makeBox([nx0 + 0.45, armN], [s, y0], [wz0 + 0.45, nz1], 'line', null, null, 'sofaFrame'),
    makeBox([nx0 + 0.45, wx1], [s, y0], [nz1, armW], 'line', null, null, 'sofaFrame'),
    // 5 square seat cushions (y0 -> ys)
    makeBox([nx0 + bk + q, wx1 - q], [y0, ys], [wz0 + bk + q, nz1 - q], 'line'),
    makeBox([wx1 + q, nMid - q], [y0, ys], [wz0 + bk + q, nz1 - q], 'line'),
    makeBox([nMid + q, armN - q], [y0, ys], [wz0 + bk + q, nz1 - q], 'line'),
    makeBox([nx0 + bk + q, wx1 - q], [y0, ys], [nz1 + q, wMid - q], 'line'),
    makeBox([nx0 + bk + q, wx1 - q], [y0, ys], [wMid + q, armW - q], 'line'),
    // 6 loose back pillows rising above the back frame (ys - 0.05 -> backY)
    makeBox([nx0 + 0.45 + q, wx1 - q], [ys - 0.05, backY], [wz0 + 0.45 + q, wz0 + bk - q], 'line'),
    makeBox([wx1 + q, nMid - q], [ys - 0.05, backY], [wz0 + 0.45 + q, wz0 + bk - q], 'line'),
    makeBox([nMid + q, armN - q], [ys - 0.05, backY], [wz0 + 0.45 + q, wz0 + bk - q], 'line'),
    makeBox([nx0 + 0.45 + q, nx0 + bk - q], [ys - 0.05, backY], [wz0 + bk + q, nz1 - q], 'line'),
    makeBox([nx0 + 0.45 + q, nx0 + bk - q], [ys - 0.05, backY], [nz1 + q, wMid - q], 'line'),
    makeBox([nx0 + 0.45 + q, nx0 + bk - q], [ys - 0.05, backY], [wMid + q, armW - q], 'line'),

    // Coffee table: 4 chunky legs, tabletop, books (tucked closer to the right/west wing of the couch)
    makeCyl([8.2 + 0.304, 22.0 + 0.304], [s + 0.03, s + 1.09], 0.31, 16, 'thin', null, null, 'leg'),
    makeCyl([8.2 - 0.304, 22.0 + 0.304], [s + 0.03, s + 1.09], 0.31, 16, 'thin', null, null, 'leg'),
    makeCyl([8.2 - 0.304, 22.0 - 0.304], [s + 0.03, s + 1.09], 0.31, 16, 'thin', null, null, 'leg'),
    makeCyl([8.2 + 0.304, 22.0 - 0.304], [s + 0.03, s + 1.09], 0.31, 16, 'thin', null, null, 'leg'),
    makeCyl([8.2, 22.0], [s + 1.25 - 0.16, s + 1.25], 1.375, 32, 'line', null, null, 'tabletop'),
    makeRotBox([8.70, 22.36], [0.40, 0.30], [s + 1.25, s + 1.35], 0.36, 'thin', null, null, 'books'),
    makeCyl([7.52, 21.52], [s + 1.25, s + 1.25 + 0.36], 0.16, 16, 'thin', null, null, 'mug'),
  ];

  // Exposed 2x10 wood ceiling planks/joists from loft-and-roof.js:372 (y: [8.0, 8.83], z += 1.417)
  const ceilingPlanks = [];
  for (let z = 17.6; z < 26.4; z += 1.417) {
    ceilingPlanks.push(makeBox([2.51, 16.52], [8.0, 8.83], [z, z + 0.167], 'thin'));
  }

  // 4 brushed-metal ceiling cylinders (7.13" H x 5.5" Ø) from lighting.js:117-120
  const ceilingLights = [[5.75, 19.81], [13.2, 19.81], [5.75, 24.06], [13.2, 24.06]].map(
    ([lx, lz]) => makeCyl([lx, lz], [8.83 - 7.13 / 12, 8.83], 5.5 / 24, 16, 'line')
  );

  // North pit-edge wall (1'-6" tall, flush at z = 16.54)
  const northPitWall = makeBox([2.51, 16.52], [s, 0], [16.5, 16.54], 'line');
  // 3 cubby cutouts on the west face (x = 15.01) of the unified TV bench
  const cubbyBays = [[18.5, 20.67], [20.84, 22.75], [22.92, 24.4]];
  const cubbySurround = [
    [[15.01, -0.2, 16.54], [15.01, 0, 16.54], [15.01, 0, 24.54], [15.01, -0.2, 24.54]],
    [[15.01, s, 16.54], [15.01, -1.3, 16.54], [15.01, -1.3, 24.54], [15.01, s, 24.54]],
    [[15.01, -1.3, 16.54], [15.01, -0.2, 16.54], [15.01, -0.2, 18.5], [15.01, -1.3, 18.5]],
    [[15.01, -1.3, 20.67], [15.01, -0.2, 20.67], [15.01, -0.2, 20.84], [15.01, -1.3, 20.84]],
    [[15.01, -1.3, 22.75], [15.01, -0.2, 22.75], [15.01, -0.2, 22.92], [15.01, -1.3, 22.92]],
    [[15.01, -1.3, 24.4], [15.01, -0.2, 24.4], [15.01, -0.2, 24.54], [15.01, -1.3, 24.54]],
  ];
  const cubbyInteriors = cubbyBays.map(([z0, z1]) => [
    { n: [-1, 0, 0], pts: [[16.15, -1.3, z0], [16.15, -0.2, z0], [16.15, -0.2, z1], [16.15, -1.3, z1]] },
    { n: [0, 1, 0],  pts: [[15.01, -1.3, z0], [16.15, -1.3, z0], [16.15, -1.3, z1], [15.01, -1.3, z1]] },
    { n: [0, -1, 0], pts: [[15.01, -0.2, z1], [16.15, -0.2, z1], [16.15, -0.2, z0], [15.01, -0.2, z0]] },
    { n: [0, 0, 1],  pts: [[15.01, -1.3, z0], [15.01, -0.2, z0], [16.15, -0.2, z0], [16.15, -1.3, z0]] },
    { n: [0, 0, -1], pts: [[16.15, -1.3, z1], [16.15, -0.2, z1], [15.01, -0.2, z1], [15.01, -1.3, z1]] },
  ]);
  // 2 ft kitchen floor top plane at main-floor level (y = 0, flush with living room walls)
  const kitchenFloorPts = [
    [2.51, 0, 14.54],
    [16.52, 0, 14.54],
    [16.52, 0, 16.54],
    [2.51, 0, 16.54],
  ];
  // 3D window frame solids (4.2" deep jambs, head, sill) for W09 (east) & W08 (south)
  const w09Frames = [
    makeBox([16.52, 16.87], [0, 0.16], [23.55, 26.55], 'line'),
    makeBox([16.52, 16.87], [7.84, 8.0], [23.55, 26.55], 'line'),
    makeBox([16.52, 16.87], [0.16, 7.84], [23.55, 23.71], 'line'),
    makeBox([16.52, 16.87], [0.16, 7.84], [26.39, 26.55], 'line'),
  ];
  const w08Frames = [
    makeBox([3.01, 8.02], [0, 0.16], [26.55, 26.90], 'line'),
    makeBox([3.01, 8.02], [7.84, 8.0], [26.55, 26.90], 'line'),
    makeBox([3.01, 3.17], [0.16, 7.84], [26.55, 26.90], 'line'),
    makeBox([7.86, 8.02], [0.16, 7.84], [26.55, 26.90], 'line'),
  ];
  // 3D fireplace flue riser + 45° elbow to south wall thimble
  const flueVert = makeCyl([12.23, 25.7], [2.0, 2.6], 0.25, 20, 'line');
  const flueThimble = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    flueThimble.push([12.23 + Math.cos(a) * 0.25, 3.45 - Math.sin(a) * 0.25, 26.55]);
  }
  const flueElbowFaces = [];
  for (let i = 0; i < 20; i++) {
    const j = (i + 1) % 20;
    flueElbowFaces.push([flueVert.top[i], flueThimble[i], flueThimble[j], flueVert.top[j]]);
  }

  // Reusable software Z-buffer
  const coarseMQ = matchMedia('(pointer: coarse)');
  let zbuf = new Float32Array(1);
  let zw = 0, zh = 0;
  const hitPolys = [];

  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const aspect = w / h;
    const isMobile = coarseMQ.matches || w <= 700;
    const maxPixels = isMobile ? 360000 : 1200000;
    const zScale = isMobile ? 1.1 : Math.min(dpr, 1.35);
    let nextZW = Math.max(360, Math.round(w * zScale));
    let nextZH = Math.max(320, Math.round(nextZW / aspect));
    if (nextZW * nextZH > maxPixels) {
      const shrink = Math.sqrt(maxPixels / (nextZW * nextZH));
      nextZW = Math.max(320, Math.round(nextZW * shrink));
      nextZH = Math.max(320, Math.round(nextZH * shrink));
    }
    if (nextZW !== zw || nextZH !== zh) {
      zw = nextZW;
      zh = nextZH;
      zbuf = new Float32Array(zw * zh);
    } else {
      zbuf.fill(0);
    }

    const fovDeg = aspect < 1.0 ? 74 : aspect < 1.45 ? 54 : 46;
    const baseF = 1 / Math.tan((fovDeg * Math.PI / 180) / 2);
    const f = aspect < 1.0 ? Math.min(baseF, 2.65 * aspect) : baseF;
    const camPos = getCamPos();
    const forward = norm(sub(target, camPos));
    const right = norm(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);

    const cyOff = aspect < 1.0 ? 0.445 : 0.5;
    function proj(p) {
      const d = sub(p, camPos);
      const cx = dot(d, right);
      const cy = dot(d, up);
      const cz = dot(d, forward);
      if (cz <= 0.2) return null;
      const ndcX = (cx / cz) * (f / aspect);
      const ndcY = (cy / cz) * f;
      return [(ndcX * 0.5 + 0.5) * w, (cyOff - ndcY * 0.5) * h, 1 / cz];
    }

    const sxToZ = zw / w;
    const syToZ = zh / h;

    function rasterizeTri(a, b, c) {
      const ax = a[0] * sxToZ, ay = a[1] * syToZ, az = a[2];
      const bx = b[0] * sxToZ, by = b[1] * syToZ, bz = b[2];
      const cx = c[0] * sxToZ, cy = c[1] * syToZ, cz = c[2];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-4) return;
      const invArea = 1 / area;
      const dzdx = ((by - cy) * az + (cy - ay) * bz + (ay - by) * cz) * invArea;
      const dzdy = ((cx - bx) * az + (ax - cx) * bz + (bx - ax) * cz) * invArea;
      const maxInvZ = Math.max(az, bz, cz);
      const slopeOffset = Math.min((Math.abs(dzdx) + Math.abs(dzdy)) * 0.85 + 1e-5, maxInvZ * 0.008);
      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
      const maxX = Math.min(zw - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
      const maxY = Math.min(zh - 1, Math.ceil(Math.max(ay, by, cy)));

      for (let py = minY; py <= maxY; py++) {
        const y = py + 0.5;
        for (let px = minX; px <= maxX; px++) {
          const x = px + 0.5;
          const w0 = ((bx - x) * (cy - y) - (by - y) * (cx - x)) * invArea;
          const w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) * invArea;
          const w2 = 1 - w0 - w1;
          if (w0 >= -0.001 && w1 >= -0.001 && w2 >= -0.001) {
            const invZ = w0 * az + w1 * bz + w2 * cz - slopeOffset;
            const idx = py * zw + px;
            if (invZ > zbuf[idx]) zbuf[idx] = invZ;
          }
        }
      }
    }

    function rasterizePoly(pts3, zBias = 1) {
      const ps = pts3.map(proj);
      if (ps.some(p => !p)) return null;
      if (zBias !== 1) {
        for (const p of ps) p[2] *= zBias;
      }
      for (let i = 1; i < ps.length - 1; i++) {
        rasterizeTri(ps[0], ps[i], ps[i + 1]);
      }
      return ps;
    }

    // 1. FILL Z-BUFFER WITH ALL FRONT-FACING SOLID FACES
    hitPolys.length = 0;
    for (const obj of solids) {
      for (const face of obj.faces) {
        if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
        if (obj.tag === 'tvBench' && face.n[0] === -1) {
          for (const strip of cubbySurround) {
            const p2 = rasterizePoly(strip);
            if (p2) hitPolys.push({ item: obj.item, mood: obj.mood, poly: p2 });
          }
          for (const bay of cubbyInteriors) {
            for (const cFace of bay) {
              if (dot(cFace.n, sub(camPos, cFace.pts[0])) <= 0) continue;
              const p2 = rasterizePoly(cFace.pts);
              if (p2) hitPolys.push({ item: obj.item, mood: obj.mood, poly: p2 });
            }
          }
          continue;
        }
        const p2 = rasterizePoly(face.pts);
        if (p2 && obj.item) hitPolys.push({ item: obj.item, mood: obj.mood, poly: p2 });
      }
    }
    if (camPos[1] >= 0) {
      rasterizePoly(kitchenFloorPts);
    }
    if (camPos[1] >= 0 && camPos[2] <= 16.54) {
      rasterizePoly([[2.51, s, 16.54], [16.52, s, 16.54], [16.52, 0, 16.54], [2.51, 0, 16.54]], 1.012);
    } else if (camPos[2] > 16.54) {
      rasterizePoly([[2.51, s, 16.54], [15.01, s, 16.54], [15.01, 0, 16.54], [2.51, 0, 16.54]]);
    }
    if (camPos[0] >= 2.51 - 0.35) {
      rasterizePoly([[2.49, -1.5, 16.55], [2.49, 8.83, 16.55], [2.49, 8.83, 26.55], [2.49, 0, 26.55]]);
    }
    if (camPos[0] <= 16.52 + 0.35) {
      rasterizePoly([[16.54, -1.5, 16.55], [16.54, 8.83, 16.55], [16.54, 8.83, 23.55], [16.54, -1.5, 23.55]]);
      rasterizePoly([[16.54, 8.0, 23.55], [16.54, 8.83, 23.55], [16.54, 8.83, 26.55], [16.54, 8.0, 26.55]]);
      for (const box of w09Frames) {
        for (const face of box.faces) {
          if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
          rasterizePoly(face.pts);
        }
      }
    }
    if (camPos[2] <= 26.55 + 0.35) {
      rasterizePoly([[2.51, 0, 26.57], [3.01, 0, 26.57], [3.01, 8.83, 26.57], [2.51, 8.83, 26.57]]);
      rasterizePoly([[3.01, 8.0, 26.57], [8.02, 8.0, 26.57], [8.02, 8.83, 26.57], [3.01, 8.83, 26.57]]);
      rasterizePoly([[8.02, 0, 26.57], [16.52, 0, 26.57], [16.52, 8.83, 26.57], [8.02, 8.83, 26.57]]);
      for (const box of w08Frames) {
        for (const face of box.faces) {
          if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
          rasterizePoly(face.pts);
        }
      }
    }
    for (const face of flueVert.faces) {
      if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
      rasterizePoly(face.pts);
    }
    for (const pts of flueElbowFaces) {
      rasterizePoly(pts);
    }
    if (camPos[1] <= 8.83 + 0.35) {
      for (const plank of ceilingPlanks) {
        for (const face of plank.faces) {
          if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
          rasterizePoly(face.pts);
        }
      }
      for (const cyl of ceilingLights) {
        for (const face of cyl.faces) {
          if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
          rasterizePoly(face.pts);
        }
      }
    }

    // 2. PREPARE 2D CANVAS & DRAW DEPTH-TESTED SEGMENTS
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';

    const buckets = { cut: [], line: [], thin: [], tile: [], fx: [] };

    function pushSegment(a3, b3, tier = 'line', depthBias = 1.0015) {
      const pa = proj(a3), pb = proj(b3);
      if (!pa || !pb) return;
      const dx = pb[0] - pa[0], dy = pb[1] - pa[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.5) return;

      // With slope-scaled polygon offset in rasterizeTri + 4-step bisection, 1.5-2.5px coarse steps give sub-pixel accuracy
      const effBias = depthBias > 1.01 ? depthBias : 1 + (depthBias - 1) * 0.25;
      const steps = Math.max(2, Math.ceil(len / (isMobile ? 2.5 : 1.5)));
      const arr = buckets[tier];
      const isVis = t => {
        const x = pa[0] + dx * t;
        const y = pa[1] + dy * t;
        const invZ = (pa[2] + (pb[2] - pa[2]) * t) * effBias;
        const zx = Math.max(0, Math.min(zw - 1, Math.floor(x * sxToZ)));
        const zy = Math.max(0, Math.min(zh - 1, Math.floor(y * syToZ)));
        return invZ >= zbuf[zy * zw + zx];
      };
      const bisect = (tA, tB, visA) => {
        let lo = tA, hi = tB;
        for (let k = 0; k < 4; k++) {
          const mid = (lo + hi) * 0.5;
          if (isVis(mid) === visA) lo = mid;
          else hi = mid;
        }
        const tm = (lo + hi) * 0.5;
        return [pa[0] + dx * tm, pa[1] + dy * tm];
      };

      let runStart = null;
      let prevT = 0;
      let prevVis = false;

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const visible = isVis(t);
        if (visible && !prevVis) {
          runStart = i === 0 ? [pa[0], pa[1]] : bisect(prevT, t, false);
        } else if (!visible && prevVis && runStart) {
          const endPt = bisect(prevT, t, true);
          if (Math.hypot(endPt[0] - runStart[0], endPt[1] - runStart[1]) > 0.5) {
            arr.push(runStart[0], runStart[1], endPt[0], endPt[1]);
          }
          runStart = null;
        }
        prevT = t;
        prevVis = visible;
      }
      if (runStart) {
        if (Math.hypot(pb[0] - runStart[0], pb[1] - runStart[1]) > 0.5) {
          arr.push(runStart[0], runStart[1], pb[0], pb[1]);
        }
      }
    }

    function pushPolyEdges(pts3, tier = 'line', closed = true, depthBias = 1.004) {
      for (let i = 0; i < pts3.length - 1; i++) {
        pushSegment(pts3[i], pts3[i + 1], tier, depthBias);
      }
      if (closed && pts3.length > 2) {
        pushSegment(pts3[pts3.length - 1], pts3[0], tier, depthBias);
      }
    }

    function pushWindowFrame(ptsOuter, ptsInner, depthAxis, depthSign) {
      pushPolyEdges(ptsOuter, 'line', true);
      pushPolyEdges(ptsInner, 'thin', true);
      const d = 0.22 * depthSign;
      const ptsOuterBack = ptsOuter.map(p => { const q = [...p]; q[depthAxis] += d; return q; });
      const ptsInnerBack = ptsInner.map(p => { const q = [...p]; q[depthAxis] += d; return q; });
      pushPolyEdges(ptsOuterBack, 'thin', true);
      for (let i = 0; i < 4; i++) {
        pushSegment(ptsOuter[i], ptsOuterBack[i], 'thin');
        pushSegment(ptsInner[i], ptsInnerBack[i], 'thin');
      }
    }

    // Walls & ceiling (with automatic cutaway when camera is outside)
    const wallBaseY = camPos[1] >= 0 ? 0 : -1.5;
    if (camPos[0] >= 2.51 - 0.35) {
      pushPolyEdges([[2.51, wallBaseY, 16.55], [2.51, 8.83, 16.55], [2.51, 8.83, 26.55], [2.51, 0, 26.55]], 'cut', false);
    }
    function pushUnibodyWindow(ptsOuter, ptsInner, axis, depth, showOuterBack) {
      const outerBack = ptsOuter.map(p => { const q = [...p]; q[axis] += depth; return q; });
      const innerBack = ptsInner.map(p => { const q = [...p]; q[axis] += depth; return q; });
      pushPolyEdges(ptsOuter, 'line', true, 1.006);
      pushPolyEdges(ptsInner, 'line', true, 1.006);
      if (showOuterBack) pushPolyEdges(outerBack, 'line', true, 1.006);
      pushPolyEdges(innerBack, 'line', true, 1.006);
      for (let i = 0; i < 4; i++) {
        if (showOuterBack) pushSegment(ptsOuter[i], outerBack[i], 'line', 1.006);
        pushSegment(ptsInner[i], innerBack[i], 'line', 1.006);
      }
    }
    if (camPos[0] <= 16.52 + 0.35) {
      pushPolyEdges([[16.52, wallBaseY, 16.55], [16.52, 8.83, 16.55], [16.52, 8.83, 26.55], [16.52, 0, 26.55]], 'cut', false);
      pushUnibodyWindow(
        [[16.52, 0, 23.55], [16.52, 8.0, 23.55], [16.52, 8.0, 26.55], [16.52, 0, 26.55]],
        [[16.52, 0.16, 23.71], [16.52, 7.84, 23.71], [16.52, 7.84, 26.39], [16.52, 0.16, 26.39]],
        0, 0.35, camPos[0] > 16.52
      );
      const w09 = [[16.52, 0, 23.55], [16.52, 8.0, 23.55], [16.52, 8.0, 26.55], [16.52, 0, 26.55]].map(proj);
      if (w09.every(Boolean)) hitPolys.push({ item: 'window', mood: 'sky', poly: w09 });
    }
    if (camPos[2] <= 26.55 + 0.35) {
      pushPolyEdges([[16.52, 0, 26.55], [16.52, 8.83, 26.55], [2.51, 8.83, 26.55], [2.51, 0, 26.55]], 'cut', false);
      pushUnibodyWindow(
        [[8.02, 0, 26.55], [3.01, 0, 26.55], [3.01, 8.0, 26.55], [8.02, 8.0, 26.55]],
        [[7.86, 0.16, 26.55], [3.17, 0.16, 26.55], [3.17, 7.84, 26.55], [7.86, 7.84, 26.55]],
        2, 0.35, camPos[2] > 26.55
      );
      const w08 = [[8.02, 0, 26.55], [3.01, 0, 26.55], [3.01, 8.0, 26.55], [8.02, 8.0, 26.55]].map(proj);
      if (w08.every(Boolean)) hitPolys.push({ item: 'window', mood: 'sky', poly: w08 });
    }
    if (camPos[1] >= 0) {
      pushPolyEdges(
        [[15.01, 0, 16.54], [2.51, 0, 16.54], [2.51, 0, 14.54], [16.52, 0, 14.54], [16.52, 0, 16.54]],
        'line', false, 1.012
      );
    }
    if (camPos[1] >= 0 && camPos[2] <= 16.54) {
      pushPolyEdges(
        [[15.01, 0, 16.54], [2.51, 0, 16.54], [2.51, s, 16.54], [16.52, s, 16.54], [16.52, 0, 16.54]],
        'line', false, 1.015
      );
    } else if (camPos[2] > 16.54) {
      pushPolyEdges([[2.51, s, 16.54], [15.01, s, 16.54], [15.01, 0, 16.54], [2.51, 0, 16.54]], 'line', true, 1.005);
    }
    if (camPos[1] <= 8.83 + 0.35) {
      for (const plank of ceilingPlanks) {
        for (const face of plank.faces) {
          if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
          pushPolyEdges(face.pts, 'thin', true, 1.006);
        }
      }
      for (const cyl of ceilingLights) {
        pushPolyEdges(cyl.top, 'thin', true, 1.008);
        pushPolyEdges(cyl.bot, 'line', true, 1.012);
        const pTop = cyl.top.map(proj);
        if (pTop.every(Boolean)) {
          let minI = 0, maxI = 0;
          for (let i = 1; i < pTop.length; i++) {
            if (pTop[i][0] < pTop[minI][0]) minI = i;
            if (pTop[i][0] > pTop[maxI][0]) maxI = i;
          }
          pushSegment(cyl.top[minI], cyl.bot[minI], 'line', 1.012);
          pushSegment(cyl.top[maxI], cyl.bot[maxI], 'line', 1.012);
        }
      }
    }

    // Clipped 3D Catskills woods view inside W08 and W09 (real parallax + Z-buffer occlusion)
    const exteriorTrees = [
      // South woods (visible through W08, z = 34..62)
      { x: 1.5, z: 36, h: 16, pine: false },
      { x: 4.4, z: 42, h: 20, pine: true },
      { x: 6.2, z: 34, h: 15, pine: false },
      { x: 8.6, z: 48, h: 22, pine: false },
      { x: 11.0, z: 54, h: 19, pine: true },
      // East woods (visible through W09, x = 24..46)
      { x: 25, z: 24.5, h: 16, pine: false },
      { x: 31, z: 29.0, h: 20, pine: true },
      { x: 28, z: 34.0, h: 18, pine: false },
    ];
    const ridgePts = [
      [-12, 4.2, 68], [-2, 6.1, 68], [8, 5.2, 68], [20, 7.0, 68], [34, 5.4, 68], [48, 6.6, 52], [54, 4.8, 32], [54, 5.8, 16]
    ];

    function pushClippedWindowView(innerPts3, which) {
      const clip2 = innerPts3.map(proj);
      if (clip2.some(p => !p)) return;
      // Compute 2D screen bounding box & point-in-quad clipper for exterior segments
      function clipAndPush(a3, b3, tier) {
        const pa = proj(a3), pb = proj(b3);
        if (!pa || !pb) return;
        const dx = pb[0] - pa[0], dy = pb[1] - pa[1];
        const len = Math.hypot(dx, dy);
        if (len < 0.5) return;
        const steps = Math.max(2, Math.ceil(len / 2.0));
        const arr = buckets[tier];
        let runStart = null, prevPt = null;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = pa[0] + dx * t;
          const y = pa[1] + dy * t;
          const invZ = pa[2] + (pb[2] - pa[2]) * t;
          let visible = pointInPoly(x, y, clip2);
          if (visible) {
            const fx = x * sxToZ, fy = y * syToZ;
            const zx = Math.max(0, Math.min(zw - 1, Math.floor(fx)));
            const zy = Math.max(0, Math.min(zh - 1, Math.floor(fy)));
            if (invZ < zbuf[zy * zw + zx]) visible = false;
          }
          if (visible) {
            if (!runStart) runStart = [x, y];
            prevPt = [x, y];
          } else if (runStart && prevPt) {
            if (Math.hypot(prevPt[0] - runStart[0], prevPt[1] - runStart[1]) > 0.5) {
              arr.push(runStart[0], runStart[1], prevPt[0], prevPt[1]);
            }
            runStart = null;
            prevPt = null;
          }
        }
        if (runStart && prevPt && Math.hypot(prevPt[0] - runStart[0], prevPt[1] - runStart[1]) > 0.5) {
          arr.push(runStart[0], runStart[1], prevPt[0], prevPt[1]);
        }
      }

      // Distant ridgeline
      for (let i = 0; i < ridgePts.length - 1; i++) {
        clipAndPush(ridgePts[i], ridgePts[i + 1], 'thin');
      }
      // Trees (filtered to the exterior side of this window)
      const trees = exteriorTrees.filter(tr => which === 'w08' ? tr.z > 27 : tr.x > 17);
      for (const tr of trees) {
        const yBase = -1.5;
        clipAndPush([tr.x, yBase, tr.z], [tr.x, yBase + tr.h * 0.45, tr.z], 'line');
        if (tr.pine) {
          for (let tier = 0; tier < 3; tier++) {
            const y0 = yBase + tr.h * (0.28 + tier * 0.22);
            const y1 = yBase + tr.h * (0.62 + tier * 0.20);
            const r = (3 - tier) * 1.1;
            clipAndPush([tr.x - r, y0, tr.z], [tr.x, y1, tr.z], 'line');
            clipAndPush([tr.x + r, y0, tr.z], [tr.x, y1, tr.z], 'line');
            clipAndPush([tr.x - r, y0, tr.z], [tr.x + r, y0, tr.z], 'line');
          }
        } else {
          // Hardwood branch fork + airy crown
          const ySplit = yBase + tr.h * 0.42;
          const yTop = yBase + tr.h * 0.78;
          clipAndPush([tr.x, ySplit, tr.z], [tr.x - 1.4, yTop - 1.5, tr.z], 'line');
          clipAndPush([tr.x, ySplit, tr.z], [tr.x + 1.5, yTop - 1.2, tr.z], 'line');
          const rx = 2.6, ry = 2.4, cy = yTop - 1.0;
          for (let i = 0; i < 10; i++) {
            const a0 = (i / 10) * Math.PI * 2;
            const a1 = ((i + 1) / 10) * Math.PI * 2;
            clipAndPush(
              [tr.x + Math.cos(a0) * rx, cy + Math.sin(a0) * ry, tr.z],
              [tr.x + Math.cos(a1) * rx, cy + Math.sin(a1) * ry, tr.z],
              'line'
            );
          }
        }
      }

      // Falling 3D snowflakes strictly outside this window (hidden when window cuts away)
      const flakes = which === 'w08'
        ? [[3.6, 7.6, 29], [4.5, 5.2, 31], [5.4, 6.8, 28.5], [6.3, 4.2, 33], [7.2, 7.2, 30], [4.1, 3.4, 34], [6.8, 5.6, 32]]
        : [[19.5, 7.0, 24.4], [21.0, 4.8, 25.4], [22.5, 6.2, 24.8], [18.8, 3.6, 26.0], [20.4, 5.8, 26.1]];
      for (let i = 0; i < flakes.length; i++) {
        const [fx, fy, fz] = flakes[i];
        const fall = (animTime * (0.9 + (i % 3) * 0.25) + i * 1.1) % 7.5;
        const sway = Math.sin(animTime * 1.4 + i) * 0.25;
        const sx = fx + sway;
        const sy = 7.8 - ((8.0 - fy + fall) % 7.5);
        const sz = fz;
        const r = 0.14;
        clipAndPush([sx - r, sy, sz], [sx + r, sy, sz], 'fx');
        clipAndPush([sx, sy - r, sz], [sx, sy + r, sz], 'fx');
        clipAndPush([sx, sy, sz - r], [sx, sy, sz + r], 'fx');
      }
    }

    if (camPos[0] < 16.52) {
      pushClippedWindowView([[16.52, 0.16, 23.71], [16.52, 7.84, 23.71], [16.52, 7.84, 26.39], [16.52, 0.16, 26.39]], 'w09');
    }
    if (camPos[2] < 26.55) {
      pushClippedWindowView([[7.86, 0.16, 26.55], [3.17, 0.16, 26.55], [3.17, 7.84, 26.55], [7.86, 7.84, 26.55]], 'w08');
    }

    // Rug
    pushPolyEdges([[4.4, s + 0.03, 18.6], [14.6, s + 0.03, 18.6], [14.6, s + 0.03, 24.3], [4.4, s + 0.03, 24.3]], 'thin', true, 1.005);

    // All solid edges tested against Z-buffer
    for (let idx = 0; idx < solids.length; idx++) {
      const obj = solids[idx];
      if (obj.type === 'box') {
        for (const face of obj.faces) {
          if (dot(face.n, sub(camPos, face.pts[0])) <= 0) continue;
          // Make the north (-Z) back face of the stairs 1 clean rectangle (no y=-0.5 split line)
          if (face.n[2] === -1 && idx === 0) {
            pushSegment(face.pts[1], face.pts[2], obj.tier, 1.006); // left vertical
            pushSegment(face.pts[2], face.pts[3], obj.tier, 1.006); // top horizontal (y=0)
            pushSegment(face.pts[3], face.pts[0], obj.tier, 1.006); // right vertical
            continue;
          }
          if (face.n[2] === -1 && idx === 1) {
            pushSegment(face.pts[0], face.pts[1], obj.tier, 1.006); // bottom horizontal (y=-1.5)
            pushSegment(face.pts[1], face.pts[2], obj.tier, 1.006); // left vertical
            pushSegment(face.pts[3], face.pts[0], obj.tier, 1.006); // right vertical
            continue;
          }
          if (face.n[1] === 1 && idx === 1) {
            pushSegment(face.pts[0], face.pts[1], obj.tier, 1.006);
            pushSegment(face.pts[1], face.pts[2], obj.tier, 1.006);
            pushSegment(face.pts[2], face.pts[3], obj.tier, 1.006);
            continue;
          }
          if (obj.tag === 'sofaFrame') continue;
          if (obj.tag === 'tvBench' && face.n[2] === -1 && camPos[1] >= 0) continue;
          if (obj.tag === 'tvBench' && face.n[1] === 1 && camPos[1] >= 0) {
            pushPolyEdges([face.pts[0], face.pts[1], face.pts[2], face.pts[3]], 'line', false, 1.006);
            continue;
          }
          if (obj.tag === 'tvBench' && face.n[0] === -1) {
            pushPolyEdges(face.pts, obj.tier, true, 1.006);
            for (let b = 0; b < cubbyBays.length; b++) {
              const [z0, z1] = cubbyBays[b];
              pushPolyEdges(
                [[15.01, -1.3, z0], [15.01, -0.2, z0], [15.01, -0.2, z1], [15.01, -1.3, z1]],
                obj.tier, true, 1.006
              );
              for (const cFace of cubbyInteriors[b]) {
                if (dot(cFace.n, sub(camPos, cFace.pts[0])) <= 0) continue;
                pushPolyEdges(cFace.pts, obj.tier, true, 1.006);
              }
            }
            continue;
          }
          const bias = obj.tag === 'tv' ? 1.012 : 1.006;
          pushPolyEdges(face.pts, obj.tier, true, bias);
        }
      } else if (obj.type === 'cyl') {
        const isTabletop = obj.tag === 'tabletop';
        const bias = isTabletop ? 1.007 : 1.004;
        pushPolyEdges(obj.top, obj.tier, true, bias);
        pushPolyEdges(obj.bot, obj.tier, true, isTabletop ? 1.006 : 1.004);
        const pTop = obj.top.map(proj);
        if (pTop.every(Boolean)) {
          let minI = 0, maxI = 0;
          for (let i = 1; i < pTop.length; i++) {
            if (pTop[i][0] < pTop[minI][0]) minI = i;
            if (pTop[i][0] > pTop[maxI][0]) maxI = i;
          }
          pushSegment(obj.top[minI], obj.bot[minI], obj.tier, bias);
          pushSegment(obj.top[maxI], obj.bot[maxI], obj.tier, bias);
        }
      }
    }

    // Seamless 10-vertex L-shaped unibody sofa frame + inner plinth
    {
      const u = [
        [nx0, wz0], [nx1, wz0], [nx1, nz1], [armN, nz1], [armN, wz0 + 0.45],
        [nx0 + 0.45, wz0 + 0.45], [nx0 + 0.45, armW], [wx1, armW], [wx1, wz1], [nx0, wz1],
      ];
      pushPolyEdges(u.map(([x, z]) => [x, armY, z]), 'line', true, 1.006);
      pushPolyEdges(u.map(([x, z]) => [x, s, z]), 'line', true, 1.006);
      for (const [x, z] of u) {
        pushSegment([x, s, z], [x, armY, z], 'line', 1.006);
      }
      pushPolyEdges([[armN, y0, nz1], [wx1, y0, nz1], [wx1, y0, armW]], 'line', false, 1.006);
      pushPolyEdges([[armN, s, nz1], [wx1, s, nz1], [wx1, s, armW]], 'line', false, 1.006);
    }

    // 4"x4" (1/3 ft) square tile grid on hearth bench (auto-occluded by Z-buffer!)
    const step = 1 / 3;
    for (let x = 2.51 + step; x < 16.52 - 0.05; x += step) {
      pushSegment([x, -1.5, 24.54], [x, 0, 24.54], 'tile', 1.006);
      pushSegment([x, 0, 24.54], [x, 0, 26.55], 'tile', 1.006);
    }
    for (let y = -1.5 + step; y < 0 - 0.05; y += step) {
      pushSegment([2.51, y, 24.54], [16.52, y, 24.54], 'tile', 1.006);
    }
    for (let z = 24.54 + step; z < 26.55 - 0.05; z += step) {
      pushSegment([2.51, 0, z], [16.52, 0, z], 'tile', 1.006);
    }

    // Stair-to-couch profile along x = 10.51 so step treads connect cleanly against sofaNArm
    if (camPos[0] > 10.51) {
      pushPolyEdges(
        [
          [10.51, 0, 16.54],
          [10.51, -0.5, 16.54],
          [10.51, -0.5, 17.46],
          [10.51, -1.0, 17.46],
          [10.51, -1.0, 18.38],
          [10.51, s, 18.38],
        ],
        'line', false, 1.008
      );
    }

    // Stove firebox glass, flue + collars, console shelves, and hover effects
    pushPolyEdges([[11.2, 0.25, 24.97], [13.26, 0.25, 24.97], [13.26, 1.6, 24.97], [11.2, 1.6, 24.97]], 'thin', true, 1.006);
    {
      const drawPipeSilhouettes = (ringA, ringB, cA, cB) => {
        const pA = ringA.map(proj), pB = ringB.map(proj);
        const pcA = proj(cA), pcB = proj(cB);
        if (!pcA || !pcB || pA.some(p => !p) || pB.some(p => !p)) return;
        const dx = pcB[0] - pcA[0], dy = pcB[1] - pcA[1];
        const l = Math.hypot(dx, dy) || 1;
        const nx = -dy / l, ny = dx / l;
        let minI = 0, maxI = 0, minD = Infinity, maxD = -Infinity;
        for (let i = 0; i < pA.length; i++) {
          const d = (pA[i][0] - pcA[0]) * nx + (pA[i][1] - pcA[1]) * ny;
          if (d < minD) { minD = d; minI = i; }
          if (d > maxD) { maxD = d; maxI = i; }
        }
        pushSegment(ringA[minI], ringB[minI], 'line', 1.006);
        pushSegment(ringA[maxI], ringB[maxI], 'line', 1.006);
      };
      pushPolyEdges(flueVert.bot, 'line', true, 1.006);
      pushPolyEdges(flueVert.top, 'line', true, 1.006);
      pushPolyEdges(flueThimble, 'line', true, 1.006);
      drawPipeSilhouettes(flueVert.bot, flueVert.top, [12.23, 2.0, 25.7], [12.23, 2.6, 25.7]);
      drawPipeSilhouettes(flueVert.top, flueThimble, [12.23, 2.6, 25.7], [12.23, 3.45, 26.55]);
    }

    {
      const fl1 = 0.22 * Math.sin(animTime * 9.5);
      const fl2 = 0.18 * Math.cos(animTime * 7.2);
      pushPolyEdges([[11.75, 0.35, 24.94], [11.95, 1.0 + fl1, 24.94], [12.15, 0.65, 24.94], [12.26, 1.38 - fl2, 24.94], [12.42, 0.72, 24.94], [12.58, 1.12 + fl2, 24.94], [12.72, 0.35, 24.94]], 'fx', false, 1.02);
    }
    // Coffee mug handle & rising animated steam wisps
    {
      const mx = 7.52, mz = 21.52, my0 = s + 1.25, myTop = my0 + 0.36;
      pushPolyEdges([
        [mx - 0.16, my0 + 0.29, mz],
        [mx - 0.27, my0 + 0.29, mz],
        [mx - 0.30, my0 + 0.23, mz],
        [mx - 0.30, my0 + 0.13, mz],
        [mx - 0.27, my0 + 0.07, mz],
        [mx - 0.16, my0 + 0.07, mz],
      ], 'thin', false, 1.015);
      for (let wIdx = 0; wIdx < 2; wIdx++) {
        const ox = wIdx === 0 ? -0.05 : 0.06;
        const oz = wIdx === 0 ? 0.03 : -0.04;
        const phase = animTime * 1.45 + wIdx * 2.1;
        const rise = ((animTime * 0.22 + wIdx * 0.5) % 1) * 0.16;
        const pts = [];
        for (let k = 0; k <= 6; k++) {
          const t = k / 6;
          const sy = myTop + 0.08 + rise + t * 0.56;
          const sx = mx + ox + Math.sin(phase - t * 4.4) * (0.04 + t * 0.045);
          const sz = mz + oz + Math.cos(phase * 0.8 - t * 3.6) * (0.03 + t * 0.03);
          pts.push([sx, sy, sz]);
        }
        pushPolyEdges(pts, 'fx', false, 1.02);
      }
    }
    let tvMarkQuad = null;
    if (camPos[0] < 16.4) {
      // Thin inner TV screen bezel/bevel
      pushPolyEdges([
        [16.395, 0.93, 17.62],
        [16.395, 3.97, 17.62],
        [16.395, 3.97, 22.90],
        [16.395, 0.93, 22.90],
      ], 'thin', true, 1.015);
      // Bouncing literal brand-mark.png edge-to-edge inside the inner TV bezel (z: 17.62..22.90, y: 0.93..3.97)
      const tri = (t, span) => span - Math.abs(((t % (2 * span)) + 2 * span) % (2 * span) - span);
      const hz = 0.36, hy = 0.32;
      const cz = 17.62 + hz + tri(animTime * 0.85 + 1.2, (22.90 - 17.62) - 2 * hz);
      const cy = 0.93 + hy + tri(animTime * 0.61 + 0.7, (3.97 - 0.93) - 2 * hy);
      const pTL = proj([16.38, cy + hy, cz - hz]);
      const pTR = proj([16.38, cy + hy, cz + hz]);
      const pBL = proj([16.38, cy - hy, cz - hz]);
      const pC = proj([16.38, cy, cz]);
      if (pTL && pTR && pBL && pC) {
        const zx = Math.max(0, Math.min(zw - 1, Math.floor(pC[0] * sxToZ)));
        const zy = Math.max(0, Math.min(zh - 1, Math.floor(pC[1] * syToZ)));
        if (pC[2] * 1.02 >= zbuf[zy * zw + zx]) {
          tvMarkQuad = [pTL, pTR, pBL];
        }
      }
    }

    // 3. FLUSH ALL LINE BUCKETS IN ONE CLEAN PASS PER TIER
    const styles = {
      tile: { alpha: 0.34, lw: 0.7 },
      thin: { alpha: 1.0, lw: 1.2 },
      line: { alpha: 1.0, lw: 1.2 },
      cut:  { alpha: 1.0, lw: 1.2 },
      fx:   { alpha: 1.0, lw: 1.2 },
    };
    ctx.strokeStyle = inkColor;
    for (const tier of ['tile', 'thin', 'line', 'cut', 'fx']) {
      const arr = buckets[tier];
      if (!arr.length) continue;
      ctx.globalAlpha = styles[tier].alpha;
      ctx.lineWidth = styles[tier].lw;
      ctx.beginPath();
      for (let i = 0; i < arr.length; i += 4) {
        ctx.moveTo(arr[i], arr[i + 1]);
        ctx.lineTo(arr[i + 2], arr[i + 3]);
      }
      ctx.stroke();
    }

    if (tvMarkQuad && markReady) {
      if (lastSpriteInk !== inkColor) {
        lastSpriteInk = inkColor;
        markCtx.clearRect(0, 0, markSprite.width, markSprite.height);
        markCtx.globalCompositeOperation = 'source-over';
        markCtx.drawImage(markImg, 0, 0, markSprite.width, markSprite.height);
        markCtx.globalCompositeOperation = 'source-in';
        markCtx.fillStyle = inkColor;
        markCtx.fillRect(0, 0, markSprite.width, markSprite.height);
      }
      const [pTL, pTR, pBL] = tvMarkQuad;
      const mw = markSprite.width, mh = markSprite.height;
      ctx.save();
      ctx.globalAlpha = 1.0;
      ctx.transform(
        (pTR[0] - pTL[0]) / mw, (pTR[1] - pTL[1]) / mw,
        (pBL[0] - pTL[0]) / mh, (pBL[1] - pTL[1]) / mh,
        pTL[0], pTL[1]
      );
      ctx.drawImage(markSprite, 0, 0);
      ctx.restore();
    }
  }

  function pointInPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-6) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    for (let i = hitPolys.length - 1; i >= 0; i--) {
      if (pointInPoly(x, y, hitPolys[i].poly)) return hitPolys[i];
    }
    return null;
  }

  const activePointers = new Map();
  let moved = false;
  let lastX = 0, lastY = 0;
  let lastPinchDist = 0;

  let lastInteract = 0;

  canvas.addEventListener('pointerdown', e => {
    autoOrbit = false;
    lastInteract = performance.now();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
    if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', e => {
    if (activePointers.has(e.pointerId)) {
      lastInteract = performance.now();
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (lastPinchDist > 0) {
          targetRadius = Math.max(9, Math.min(28, targetRadius - (dist - lastPinchDist) * 0.04));
          dirty = true;
        }
        lastPinchDist = dist;
        moved = true;
        return;
      }
      if (activePointers.size === 1) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.hypot(dx, dy) > 2) moved = true;
        lastX = e.clientX;
        lastY = e.clientY;
        targetTheta -= dx * 0.006;
        targetPhi = Math.max(0.22, Math.min(Math.PI * 0.51, targetPhi - dy * 0.005));
        dirty = true;
        return;
      }
    }
  });

  function endPointer(e) {
    lastInteract = performance.now();
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = 0;
    if (activePointers.size === 1) {
      const rem = [...activePointers.values()][0];
      lastX = rem.x;
      lastY = rem.y;
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    autoOrbit = false;
    lastInteract = performance.now();
    targetRadius = Math.max(9, Math.min(28, targetRadius + e.deltaY * 0.015));
    dirty = true;
  }, { passive: false });

  canvas.addEventListener('dblclick', () => {
    targetTheta = initTheta;
    targetPhi = initPhi;
    targetRadius = initR;
    idleTime = 0;
    autoOrbit = true;
    dirty = true;
  });

  const ro = new ResizeObserver(() => {
    dirty = true;
  });
  ro.observe(container);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let rafId = 0;
  let lastT = performance.now();
  function loop(now) {
    rafId = requestAnimationFrame(loop);
    if (document.hidden) {
      lastT = now;
      return;
    }
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    if (!reducedMotion.matches) {
      if (!autoOrbit && activePointers.size === 0 && now - lastInteract > 2500) {
        autoOrbit = true;
      }

      if (autoOrbit) {
        targetTheta += dt * 0.025;
        dirty = true;
      }
    }

    const dTheta = targetTheta - theta;
    const dPhi = targetPhi - phi;
    const dRadius = targetRadius - radius;
    const moving = Math.abs(dTheta) > 1e-4 || Math.abs(dPhi) > 1e-4 || Math.abs(dRadius) > 1e-3;

    if (moving) {
      theta += dTheta * 0.14;
      phi += dPhi * 0.14;
      radius += dRadius * 0.14;
      dirty = true;
    } else if (theta !== targetTheta || phi !== targetPhi || radius !== targetRadius) {
      theta = targetTheta;
      phi = targetPhi;
      radius = targetRadius;
      dirty = true;
    }

    if (now < inkSyncUntil) {
      const liveColor = getComputedStyle(document.body).color;
      if (liveColor && liveColor !== inkColor) {
        inkColor = liveColor;
        dirty = true;
      }
    }

    if (!reducedMotion.matches) {
      animTime += dt;
      dirty = true;
    }

    if (dirty) {
      dirty = false;
      render();
    }
  }

  inkColor = getComputedStyle(document.body).color || `rgb(${targetInkRGB[0]}, ${targetInkRGB[1]}, ${targetInkRGB[2]})`;
  render();
  dirty = false;
  rafId = requestAnimationFrame(loop);

  return {
    syncInkFromCSS,
    dispose() {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    },
  };
}
