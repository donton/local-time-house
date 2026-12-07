// Zero-dependency orbitable 3D architectural line-art renderer on WebGL.
// Uses hardware depth + stencil buffers with screen-space anti-aliased line ribbons
// so cushions, coffee table, hearth tiles, windows, and walls sort cleanly at 60-120fps.

export function createLivingLineStage(container) {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  container.appendChild(canvas);

  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: true,
    depth: true,
    stencil: true,
    premultipliedAlpha: true,
  });
  if (!gl) {
    return { syncInkFromCSS() {}, dispose() {} };
  }

  // Camera setup (identical target & orbit invariants)
  const target = [9.5, 3.0, 21.0];
  const initDx = 11.5 - target[0];
  const initDy = 5.5 - target[1];
  const initDz = 1.4 - target[2];
  const initR = Math.hypot(initDx, initDy, initDz);
  const initTheta = Math.atan2(initDx, initDz);
  const initPhi = Math.acos(initDy / initR);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let theta = reducedMotion.matches ? initTheta : initTheta - 0.11;
  let phi = reducedMotion.matches ? initPhi : initPhi - 0.06;
  let radius = reducedMotion.matches ? initR : initR + 2.8;
  let targetTheta = initTheta;
  let targetPhi = initPhi;
  let targetRadius = initR;

  let animTime = 0;
  let introElapsed = reducedMotion.matches ? 1.35 : 0;
  let introProgress = reducedMotion.matches ? 1 : 0;
  let autoOrbit = true;
  let dirty = true;
  let inkSyncUntil = performance.now() + 5200;

  function parseInkRGB01(str) {
    if (!str) return [0.95, 0.94, 0.92];
    const s = str.trim();
    if (s.startsWith('#')) {
      const h = s.slice(1);
      if (h.length === 3) {
        return [
          parseInt(h[0] + h[0], 16) / 255,
          parseInt(h[1] + h[1], 16) / 255,
          parseInt(h[2] + h[2], 16) / 255,
        ];
      }
      if (h.length === 6) {
        return [
          parseInt(h.slice(0, 2), 16) / 255,
          parseInt(h.slice(2, 4), 16) / 255,
          parseInt(h.slice(4, 6), 16) / 255,
        ];
      }
    }
    const srgb = s.match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
    if (srgb) return [+srgb[1], +srgb[2], +srgb[3]];
    const rgb = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (rgb) return [+rgb[1] / 255, +rgb[2] / 255, +rgb[3] / 255];
    return [0.95, 0.94, 0.92];
  }

  let lastInkStr = getComputedStyle(document.body).color || '';
  let inkRGB01 = parseInkRGB01(lastInkStr);

  function syncInkFromCSS() {
    inkSyncUntil = performance.now() + 5200;
    dirty = true;
  }

  const moodObserver = new MutationObserver(() => syncInkFromCSS());
  moodObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mood'] });

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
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

  // ---- Shader compilation ----
  function compileShader(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  }

  function createProgram(vsSrc, fsSrc, attribs) {
    const vs = compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    for (let i = 0; i < attribs.length; i++) {
      gl.bindAttribLocation(prog, i, attribs[i]);
    }
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }

  const solidProg = createProgram(
    `attribute vec3 a_pos;
     uniform mat4 u_vp;
     void main() { gl_Position = u_vp * vec4(a_pos, 1.0); }`,
    `precision mediump float;
     void main() { gl_FragColor = vec4(0.0); }`,
    ['a_pos']
  );
  const solidLocVP = gl.getUniformLocation(solidProg, 'u_vp');

  const lineProg = createProgram(
    `attribute vec3 a_a;
     attribute vec3 a_b;
     attribute vec2 a_uv;
     uniform mat4 u_vp;
     uniform vec2 u_res;
     uniform float u_halfW;
     uniform float u_intro;
     varying float v_dist;
     varying vec2 v_edge;
     varying float v_depth;
     varying float v_along;
     varying float v_segProg;
     void main() {
       vec4 cA = u_vp * vec4(a_a, 1.0);
       vec4 cB = u_vp * vec4(a_b, 1.0);
       v_edge = vec2(max(0.0, u_halfW - 0.5), u_halfW + 0.65);
       if (cA.w <= 0.05 && cB.w <= 0.05) {
         gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
         v_dist = 0.0;
         v_depth = 12.0;
         v_along = 0.0;
         v_segProg = 1.0;
         return;
       }
       if (cA.w < 0.05) {
         float t = (0.05 - cA.w) / (cB.w - cA.w);
         cA = mix(cA, cB, t);
       } else if (cB.w < 0.05) {
         float t = (0.05 - cB.w) / (cA.w - cB.w);
         cB = mix(cB, cA, t);
       }
       vec2 sA = (cA.xy / cA.w) * u_res * 0.5;
       vec2 sB = (cB.xy / cB.w) * u_res * 0.5;
       vec2 d = sB - sA;
       float len = length(d);
       vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
       vec2 perp = vec2(-dir.y, dir.x);
       float aa = 0.75;
       float expand = u_halfW + aa;
       float capSign = a_uv.x * 2.0 - 1.0;
       vec4 base = mix(cA, cB, a_uv.x);
       v_depth = base.w;
       v_along = a_uv.x;
       if (u_intro >= 0.999) {
         v_segProg = 1.0;
       } else {
         vec3 mid = 0.5 * (a_a + a_b);
         float hNorm = clamp((mid.y + 1.5) / 10.5, 0.0, 1.0);
         float dNorm = clamp(length(mid.xz - vec2(9.5, 21.0)) / 14.0, 0.0, 1.0);
         float delay = hNorm * 0.42 + dNorm * 0.16;
         float sp = clamp((u_intro - delay) / 0.42, 0.0, 1.0);
         v_segProg = sp * sp * (3.0 - 2.0 * sp);
       }
       vec2 offPx = perp * (a_uv.y * expand) + dir * (capSign * u_halfW * 0.45);
       base.xy += (offPx * 2.0 / u_res) * base.w;
       gl_Position = base;
       v_dist = a_uv.y * expand;
     }`,
    `precision mediump float;
     uniform vec3 u_color;
     uniform float u_alpha;
     varying float v_dist;
     varying vec2 v_edge;
     varying float v_depth;
     varying float v_along;
     varying float v_segProg;
     void main() {
       float cov = 1.0 - smoothstep(v_edge.x, v_edge.y, abs(v_dist));
       if (cov < 0.01) discard;
       float tipMask = v_segProg >= 0.999
         ? 1.0
         : smoothstep(0.0, 0.04, v_segProg) * (1.0 - smoothstep(v_segProg - 0.06, v_segProg + 0.005, v_along));
       if (tipMask < 0.01) discard;
       float depthFade = mix(1.0, 0.80, clamp((v_depth - 12.0) / 16.0, 0.0, 1.0));
       float a = cov * u_alpha * depthFade * tipMask;
       gl_FragColor = vec4(u_color * a, a);
     }`,
    ['a_a', 'a_b', 'a_uv']
  );
  const lineLocVP = gl.getUniformLocation(lineProg, 'u_vp');
  const lineLocRes = gl.getUniformLocation(lineProg, 'u_res');
  const lineLocHalfW = gl.getUniformLocation(lineProg, 'u_halfW');
  const lineLocIntro = gl.getUniformLocation(lineProg, 'u_intro');
  const lineLocColor = gl.getUniformLocation(lineProg, 'u_color');
  const lineLocAlpha = gl.getUniformLocation(lineProg, 'u_alpha');

  const tvProg = createProgram(
    `attribute vec3 a_pos;
     attribute vec2 a_uv;
     uniform mat4 u_vp;
     varying vec2 v_uv;
     void main() {
       gl_Position = u_vp * vec4(a_pos, 1.0);
       v_uv = a_uv;
     }`,
    `precision mediump float;
     uniform sampler2D u_tex;
     uniform vec3 u_color;
     uniform float u_alpha;
     varying vec2 v_uv;
     void main() {
       float a = texture2D(u_tex, v_uv).a * u_alpha;
       if (a < 0.02) discard;
       gl_FragColor = vec4(u_color * a, a);
     }`,
    ['a_pos', 'a_uv']
  );
  const tvLocVP = gl.getUniformLocation(tvProg, 'u_vp');
  const tvLocTex = gl.getUniformLocation(tvProg, 'u_tex');
  const tvLocColor = gl.getUniformLocation(tvProg, 'u_color');
  const tvLocAlpha = gl.getUniformLocation(tvProg, 'u_alpha');

  // Texture for TV bouncing brand mark
  const markTex = gl.createTexture();
  let markReady = false;
  const markImg = new Image();
  markImg.src = 'assets/brand/brand-mark.png';
  markImg.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, markTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, markImg);
    markReady = true;
    dirty = true;
  };

  // ---- Geometry builders ----
  const allBuffers = [];
  function makeStaticTriBuf(arr) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
    allBuffers.push(buf);
    return { buf, count: arr.length / 3 };
  }
  function makeStaticLineBuf(arr) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
    allBuffers.push(buf);
    return { buf, count: arr.length / 8 };
  }

  function addQuadTris(out, a, b, c, d) {
    out.push(
      a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
      a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]
    );
  }
  function addPolyTris(out, pts) {
    const p0 = pts[0];
    for (let i = 1; i < pts.length - 1; i++) {
      const p1 = pts[i], p2 = pts[i + 1];
      out.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    }
  }
  function addSeg(out, a, b) {
    const ax = a[0], ay = a[1], az = a[2];
    const bx = b[0], by = b[1], bz = b[2];
    out.push(
      ax, ay, az, bx, by, bz, 0, -1,
      ax, ay, az, bx, by, bz, 0,  1,
      ax, ay, az, bx, by, bz, 1,  1,
      ax, ay, az, bx, by, bz, 0, -1,
      ax, ay, az, bx, by, bz, 1,  1,
      ax, ay, az, bx, by, bz, 1, -1
    );
  }
  function addPolySegs(out, pts, closed = true) {
    for (let i = 0; i < pts.length - 1; i++) {
      addSeg(out, pts[i], pts[i + 1]);
    }
    if (closed && pts.length > 2) {
      addSeg(out, pts[pts.length - 1], pts[0]);
    }
  }

  function addBox(triOut, edgeOut, [x0, x1], [y0, y1], [z0, z1], drawEdges = true) {
    if (triOut) {
      addQuadTris(triOut, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]);
      addQuadTris(triOut, [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]);
      addQuadTris(triOut, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]);
      addQuadTris(triOut, [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]);
      addQuadTris(triOut, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
      addQuadTris(triOut, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    }
    if (edgeOut && drawEdges) {
      const p000 = [x0, y0, z0], p100 = [x1, y0, z0], p110 = [x1, y1, z0], p010 = [x0, y1, z0];
      const p001 = [x0, y0, z1], p101 = [x1, y0, z1], p111 = [x1, y1, z1], p011 = [x0, y1, z1];
      addSeg(edgeOut, p000, p100); addSeg(edgeOut, p100, p110); addSeg(edgeOut, p110, p010); addSeg(edgeOut, p010, p000);
      addSeg(edgeOut, p001, p101); addSeg(edgeOut, p101, p111); addSeg(edgeOut, p111, p011); addSeg(edgeOut, p011, p001);
      addSeg(edgeOut, p000, p001); addSeg(edgeOut, p100, p101); addSeg(edgeOut, p110, p111); addSeg(edgeOut, p010, p011);
    }
  }

  function addRotBox(triOut, edgeOut, [cx, cz], [hx, hz], [y0, y1], ang) {
    const c = Math.cos(ang), sn = Math.sin(ang);
    const pt = (lx, y, lz) => [cx + lx * c - lz * sn, y, cz + lx * sn + lz * c];
    const b00 = pt(-hx, y0, -hz), b10 = pt(hx, y0, -hz), b11 = pt(hx, y0, hz), b01 = pt(-hx, y0, hz);
    const t00 = pt(-hx, y1, -hz), t10 = pt(hx, y1, -hz), t11 = pt(hx, y1, hz), t01 = pt(-hx, y1, hz);
    if (triOut) {
      addQuadTris(triOut, b10, t10, t11, b11);
      addQuadTris(triOut, b01, t01, t00, b00);
      addQuadTris(triOut, t00, t01, t11, t10);
      addQuadTris(triOut, b01, b00, b10, b11);
      addQuadTris(triOut, b01, b11, t11, t01);
      addQuadTris(triOut, b10, b00, t00, t10);
    }
    if (edgeOut) {
      addPolySegs(edgeOut, [b00, b10, b11, b01], true);
      addPolySegs(edgeOut, [t00, t10, t11, t01], true);
      addSeg(edgeOut, b00, t00); addSeg(edgeOut, b10, t10); addSeg(edgeOut, b11, t11); addSeg(edgeOut, b01, t01);
    }
  }

  function makeCylData(triOut, edgeOut, [cx, cz], [y0, y1], r, segs = 28) {
    const top = [], bot = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      top.push([x, y1, z]);
      bot.push([x, y0, z]);
    }
    if (triOut) {
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        addQuadTris(triOut, bot[i], top[i], top[j], bot[j]);
      }
      addPolyTris(triOut, top);
      addPolyTris(triOut, [...bot].reverse());
    }
    if (edgeOut) {
      addPolySegs(edgeOut, top, true);
      addPolySegs(edgeOut, bot, true);
    }
    return { top, bot };
  }

  // ---- Build static scene buffers ----
  const s = -1.5;
  const nx0 = 2.51, nx1 = 10.51, wz0 = 16.54, wz1 = 16.54 + 94 / 12;
  const depth = 38 / 12, nz1 = wz0 + depth, wx1 = nx0 + depth;
  const y0 = s + 0.6, ys = s + 1.18, armY = s + 2.0, backY = s + 2.38;
  const armT = 0.5, armN = nx1 - armT, armW = wz1 - armT, bk = 0.95, q = 0.03;
  const nMid = (wx1 + armN) / 2, wMid = (nz1 + armW) / 2;

  const staticTris = [];
  const staticLines = [];
  const tileLines = [];

  // Sunken steps (clean north face without vertical or y=-0.5 seams across z=16.54)
  addBox(staticTris, null, [10.51, 15.01], [-0.5, 0], [16.54, 16.55], false);
  addSeg(staticLines, [10.51, 0, 16.54], [15.01, 0, 16.54]);
  addPolySegs(staticLines, [[10.51, 0, 16.55], [15.01, 0, 16.55]], false);
  addSeg(staticLines, [10.51, 0, 16.54], [10.51, 0, 16.55]);
  addSeg(staticLines, [15.01, 0, 16.54], [15.01, 0, 16.55]);
  addSeg(staticLines, [15.01, -0.5, 16.55], [15.01, 0, 16.55]);
  addSeg(staticLines, [10.51, -0.5, 16.55], [10.51, 0, 16.55]);
  addSeg(staticLines, [10.51, -0.5, 16.55], [15.01, -0.5, 16.55]);

  addBox(staticTris, null, [10.51, 15.01], [s, -0.5], [16.54, 17.46], false);
  addSeg(staticLines, [15.01, s, 16.54], [10.51, s, 16.54]);
  addPolySegs(staticLines, [[10.51, -0.5, 16.54], [10.51, -0.5, 17.46], [15.01, -0.5, 17.46], [15.01, -0.5, 16.54]], false);
  addPolySegs(staticLines, [[10.51, s, 17.46], [15.01, s, 17.46]], false);
  addSeg(staticLines, [10.51, s, 16.54], [10.51, s, 17.46]);
  addSeg(staticLines, [15.01, s, 16.54], [15.01, s, 17.46]);
  addSeg(staticLines, [10.51, s, 17.46], [10.51, -0.5, 17.46]);
  addSeg(staticLines, [15.01, s, 17.46], [15.01, -0.5, 17.46]);

  addBox(staticTris, staticLines, [10.51, 15.01], [s, -1.0], [17.46, 18.38], true);

  // Raised hearth bench + 4"x4" tile grid
  addBox(staticTris, staticLines, [2.51, 16.52], [s, 0], [24.54, 26.55], true);
  const tileStep = 1 / 3;
  for (let x = 2.51 + tileStep; x < 16.52 - 0.05; x += tileStep) {
    addSeg(tileLines, [x, -1.5, 24.54], [x, 0, 24.54]);
    addSeg(tileLines, [x, 0, 24.54], [x, 0, 26.55]);
  }
  for (let y = -1.5 + tileStep; y < 0 - 0.05; y += tileStep) {
    addSeg(tileLines, [2.51, y, 24.54], [16.52, y, 24.54]);
  }
  for (let z = 24.54 + tileStep; z < 26.55 - 0.05; z += tileStep) {
    addSeg(tileLines, [2.51, 0, z], [16.52, 0, z]);
  }

  // Recessed fireplace insert, firebox & 3D firewood logs
  {
    const fx0 = 10.98, fx1 = 13.48, fy0 = 0, fy1 = 2.0, fz0 = 25.0, fz1 = 26.55;
    const bx0 = 11.2, bx1 = 13.26, by0 = 0.25, by1 = 1.6, bz1 = 25.75;
    addBox(null, staticLines, [fx0, fx1], [fy0, fy1], [fz0, fz1], true);
    addQuadTris(staticTris, [fx0, fy0, fz1], [fx1, fy0, fz1], [fx1, fy1, fz1], [fx0, fy1, fz1]);
    addQuadTris(staticTris, [fx0, fy1, fz0], [fx1, fy1, fz0], [fx1, fy1, fz1], [fx0, fy1, fz1]);
    addQuadTris(staticTris, [fx0, fy0, fz0], [fx0, fy0, fz1], [fx1, fy0, fz1], [fx1, fy0, fz0]);
    addQuadTris(staticTris, [fx0, fy0, fz0], [fx0, fy1, fz0], [fx0, fy1, fz1], [fx0, fy0, fz1]);
    addQuadTris(staticTris, [fx1, fy0, fz0], [fx1, fy0, fz1], [fx1, fy1, fz1], [fx1, fy1, fz0]);
    // Front surround around firebox opening
    addQuadTris(staticTris, [fx0, fy0, fz0], [fx1, fy0, fz0], [fx1, by0, fz0], [fx0, by0, fz0]);
    addQuadTris(staticTris, [fx0, by1, fz0], [fx1, by1, fz0], [fx1, fy1, fz0], [fx0, fy1, fz0]);
    addQuadTris(staticTris, [fx0, by0, fz0], [bx0, by0, fz0], [bx0, by1, fz0], [fx0, by1, fz0]);
    addQuadTris(staticTris, [bx1, by0, fz0], [fx1, by0, fz0], [fx1, by1, fz0], [bx1, by1, fz0]);
    // Firebox interior walls + edges
    addBox(null, staticLines, [bx0, bx1], [by0, by1], [fz0, bz1], true);
    addQuadTris(staticTris, [bx0, by0, bz1], [bx1, by0, bz1], [bx1, by1, bz1], [bx0, by1, bz1]);
    addQuadTris(staticTris, [bx0, by0, fz0], [bx1, by0, fz0], [bx1, by0, bz1], [bx0, by0, bz1]);
    addQuadTris(staticTris, [bx0, by1, fz0], [bx0, by1, bz1], [bx1, by1, bz1], [bx1, by1, fz0]);
    addQuadTris(staticTris, [bx0, by0, fz0], [bx0, by0, bz1], [bx0, by1, bz1], [bx0, by1, fz0]);
    addQuadTris(staticTris, [bx1, by0, fz0], [bx1, by1, fz0], [bx1, by1, bz1], [bx1, by0, bz1]);
  }
  const fireLogs = [];
  {
    const makeLog = (cA, cB, r, segs = 10) => {
      const axis = norm(sub(cB, cA));
      const ref = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const u = norm(cross(axis, ref));
      const v = cross(axis, u);
      const ringA = [], ringB = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
        const off = [u[0] * ca + v[0] * sa, u[1] * ca + v[1] * sa, u[2] * ca + v[2] * sa];
        ringA.push([cA[0] + off[0], cA[1] + off[1], cA[2] + off[2]]);
        ringB.push([cB[0] + off[0], cB[1] + off[1], cB[2] + off[2]]);
      }
      addPolyTris(staticTris, [...ringA].reverse());
      addPolyTris(staticTris, ringB);
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        addQuadTris(staticTris, ringA[i], ringB[i], ringB[j], ringA[j]);
      }
      addPolySegs(staticLines, ringA, true);
      addPolySegs(staticLines, ringB, true);
      fireLogs.push({ ringA, ringB, cA, cB });
    };
    makeLog([11.55, 0.355, 25.18], [12.75, 0.355, 25.56], 0.105);
    makeLog([12.90, 0.350, 25.22], [11.82, 0.350, 25.58], 0.100);
    makeLog([12.56, 0.510, 25.16], [11.78, 0.480, 25.48], 0.092);
  }

  // Flue vertical riser + 45° elbow
  const flueVert = makeCylData(staticTris, staticLines, [12.23, 25.7], [2.0, 2.6], 0.25, 20);
  const flueThimble = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    flueThimble.push([12.23 + Math.cos(a) * 0.25, 3.45 - Math.sin(a) * 0.25, 26.55]);
  }
  addPolySegs(staticLines, flueThimble, true);
  for (let i = 0; i < 20; i++) {
    const j = (i + 1) % 20;
    addQuadTris(staticTris, flueVert.top[i], flueThimble[i], flueThimble[j], flueVert.top[j]);
  }

  // Unified TV bench with 3 cubby cutouts (solids + static edges; north seam drawn only when camPos[1] < 0)
  const cubbyStart = 18.5, cubbyEnd = 24.4, divW = 0.17;
  const bayW = (cubbyEnd - cubbyStart - 2 * divW) / 3;
  const cubbyBays = [
    [cubbyStart, cubbyStart + bayW],
    [cubbyStart + bayW + divW, cubbyStart + 2 * bayW + divW],
    [cubbyStart + 2 * (bayW + divW), cubbyEnd],
  ];
  const cubbySurround = [
    [[15.01, -0.2, 16.54], [15.01, 0, 16.54], [15.01, 0, 24.54], [15.01, -0.2, 24.54]],
    [[15.01, s, 16.54], [15.01, -1.3, 16.54], [15.01, -1.3, 24.54], [15.01, s, 24.54]],
    [[15.01, -1.3, 16.54], [15.01, -0.2, 16.54], [15.01, -0.2, cubbyBays[0][0]], [15.01, -1.3, cubbyBays[0][0]]],
    [[15.01, -1.3, cubbyBays[0][1]], [15.01, -0.2, cubbyBays[0][1]], [15.01, -0.2, cubbyBays[1][0]], [15.01, -1.3, cubbyBays[1][0]]],
    [[15.01, -1.3, cubbyBays[1][1]], [15.01, -0.2, cubbyBays[1][1]], [15.01, -0.2, cubbyBays[2][0]], [15.01, -1.3, cubbyBays[2][0]]],
    [[15.01, -1.3, cubbyBays[2][1]], [15.01, -0.2, cubbyBays[2][1]], [15.01, -0.2, 24.54], [15.01, -1.3, 24.54]],
  ];
  addQuadTris(staticTris, [16.52, s, 16.54], [16.52, 0, 16.54], [16.52, 0, 24.54], [16.52, s, 24.54]);
  addQuadTris(staticTris, [15.01, 0, 16.54], [15.01, 0, 24.54], [16.52, 0, 24.54], [16.52, 0, 16.54]);
  addQuadTris(staticTris, [15.01, s, 24.54], [15.01, s, 16.54], [16.52, s, 16.54], [16.52, s, 24.54]);
  addQuadTris(staticTris, [15.01, s, 24.54], [16.52, s, 24.54], [16.52, 0, 24.54], [15.01, 0, 24.54]);
  addQuadTris(staticTris, [16.52, s, 16.54], [15.01, s, 16.54], [15.01, 0, 16.54], [16.52, 0, 16.54]);
  for (const strip of cubbySurround) addPolyTris(staticTris, strip);

  addPolySegs(staticLines, [[15.01, 0, 16.54], [15.01, 0, 24.54], [15.01, s, 24.54], [15.01, s, 16.54]], false);
  addPolySegs(staticLines, [[16.52, s, 16.54], [16.52, 0, 16.54], [16.52, 0, 24.54], [16.52, s, 24.54]], true);
  addSeg(staticLines, [15.01, 0, 24.54], [16.52, 0, 24.54]);
  addSeg(staticLines, [15.01, s, 24.54], [16.52, s, 24.54]);
  for (const [z0, z1] of cubbyBays) {
    addBox(null, staticLines, [15.01, 16.15], [-1.3, -0.2], [z0, z1], true);
    addQuadTris(staticTris, [16.15, -1.3, z0], [16.15, -0.2, z0], [16.15, -0.2, z1], [16.15, -1.3, z1]);
    addQuadTris(staticTris, [15.01, -1.3, z0], [16.15, -1.3, z0], [16.15, -1.3, z1], [15.01, -1.3, z1]);
    addQuadTris(staticTris, [15.01, -0.2, z0], [15.01, -0.2, z1], [16.15, -0.2, z1], [16.15, -0.2, z0]);
    addQuadTris(staticTris, [15.01, -1.3, z0], [15.01, -0.2, z0], [16.15, -0.2, z0], [16.15, -1.3, z0]);
    addQuadTris(staticTris, [15.01, -1.3, z1], [16.15, -1.3, z1], [16.15, -0.2, z1], [15.01, -0.2, z1]);
  }

  // TV
  addBox(staticTris, staticLines, [16.4, 16.52], [0.85, 4.05], [17.54, 22.98], true);

  // L-Shaped Sectional Sofa solids (unibody outlines added cleanly below)
  addBox(staticTris, null, [nx0, armN], [s, armY], [wz0, wz0 + 0.45], false);
  addBox(staticTris, null, [nx0, nx0 + 0.45], [s, armY], [wz0 + 0.45, armW], false);
  addBox(staticTris, null, [armN, nx1], [s, armY], [wz0, nz1], false);
  addBox(staticTris, null, [nx0, wx1], [s, armY], [armW, wz1], false);
  addBox(staticTris, null, [nx0 + 0.45, armN], [s, y0], [wz0 + 0.45, nz1], false);
  addBox(staticTris, null, [nx0 + 0.45, wx1], [s, y0], [nz1, armW], false);
  {
    const u = [
      [nx0, wz0], [nx1, wz0], [nx1, nz1], [armN, nz1], [armN, wz0 + 0.45],
      [nx0 + 0.45, wz0 + 0.45], [nx0 + 0.45, armW], [wx1, armW], [wx1, wz1], [nx0, wz1],
    ];
    addPolySegs(staticLines, u.map(([x, z]) => [x, armY, z]), true);
    addPolySegs(staticLines, u.map(([x, z]) => [x, s, z]), true);
    for (const [x, z] of u) {
      addSeg(staticLines, [x, x === nx1 && z === wz0 ? 0 : s, z], [x, armY, z]);
    }
    addPolySegs(staticLines, [[armN, y0, nz1], [wx1, y0, nz1], [wx1, y0, armW]], false);
    addPolySegs(staticLines, [[armN, s, nz1], [wx1, s, nz1], [wx1, s, armW]], false);
  }

  // 5 seat cushions + 6 back pillows
  addBox(staticTris, staticLines, [nx0 + bk + q, wx1 - q], [y0, ys], [wz0 + bk + q, nz1 - q]);
  addBox(staticTris, staticLines, [wx1 + q, nMid - q], [y0, ys], [wz0 + bk + q, nz1 - q]);
  addBox(staticTris, staticLines, [nMid + q, armN - q], [y0, ys], [wz0 + bk + q, nz1 - q]);
  addBox(staticTris, staticLines, [nx0 + bk + q, wx1 - q], [y0, ys], [nz1 + q, wMid - q]);
  addBox(staticTris, staticLines, [nx0 + bk + q, wx1 - q], [y0, ys], [wMid + q, armW - q]);

  addBox(staticTris, staticLines, [nx0 + 0.45 + q, wx1 - q], [ys - 0.05, backY], [wz0 + 0.45 + q, wz0 + bk - q]);
  addBox(staticTris, staticLines, [wx1 + q, nMid - q], [ys - 0.05, backY], [wz0 + 0.45 + q, wz0 + bk - q]);
  addBox(staticTris, staticLines, [nMid + q, armN - q], [ys - 0.05, backY], [wz0 + 0.45 + q, wz0 + bk - q]);
  addBox(staticTris, staticLines, [nx0 + 0.45 + q, nx0 + bk - q], [ys - 0.05, backY], [wz0 + bk + q, nz1 - q]);
  addBox(staticTris, staticLines, [nx0 + 0.45 + q, nx0 + bk - q], [ys - 0.05, backY], [nz1 + q, wMid - q]);
  addBox(staticTris, staticLines, [nx0 + 0.45 + q, nx0 + bk - q], [ys - 0.05, backY], [wMid + q, armW - q]);

  // Rug outline
  addPolySegs(staticLines, [[4.9, s + 0.03, 19.0], [13.8, s + 0.03, 19.0], [13.8, s + 0.03, 23.8], [4.9, s + 0.03, 23.8]], true);

  // Minimal objects in open TV cubbies (bay 0: stacked books; bay 2: upright books + vessel)
  {
    const zA = cubbyBays[0][0] + 0.36;
    addBox(staticTris, staticLines, [15.18, 15.88], [-1.3, -1.16], [zA, zA + 0.80], true);
    addBox(staticTris, staticLines, [15.22, 15.84], [-1.16, -1.04], [zA + 0.04, zA + 0.74], true);
    addBox(staticTris, staticLines, [15.24, 15.80], [-1.04, -0.94], [zA + 0.07, zA + 0.68], true);

    const zC = cubbyBays[2][0] + 0.06;
    addBox(staticTris, staticLines, [15.20, 15.92], [-1.3, -0.52], [zC, zC + 0.11], true);
    addBox(staticTris, staticLines, [15.22, 15.90], [-1.3, -0.58], [zC + 0.12, zC + 0.22], true);
    addBox(staticTris, staticLines, [15.20, 15.92], [-1.3, -0.48], [zC + 0.23, zC + 0.34], true);
    addBox(staticTris, staticLines, [15.24, 15.88], [-1.3, -0.62], [zC + 0.35, zC + 0.45], true);
  }

  // Coffee table, rotated book, coffee mug (+ handle), and cubby vessel
  const staticCyls = [
    makeCylData(staticTris, staticLines, [8.2 + 0.304, 22.0 + 0.304], [s + 0.03, s + 1.09], 0.31, 16),
    makeCylData(staticTris, staticLines, [8.2 - 0.304, 22.0 + 0.304], [s + 0.03, s + 1.09], 0.31, 16),
    makeCylData(staticTris, staticLines, [8.2 - 0.304, 22.0 - 0.304], [s + 0.03, s + 1.09], 0.31, 16),
    makeCylData(staticTris, staticLines, [8.2 + 0.304, 22.0 - 0.304], [s + 0.03, s + 1.09], 0.31, 16),
    makeCylData(staticTris, staticLines, [8.2, 22.0], [s + 1.25 - 0.16, s + 1.25], 1.375, 32),
    makeCylData(staticTris, staticLines, [7.52, 21.52], [s + 1.25, s + 1.25 + 0.36], 0.16, 16),
    makeCylData(staticTris, staticLines, [15.55, cubbyBays[2][1] - 0.48], [-1.3, -0.78], 0.16, 14),
  ];
  addRotBox(staticTris, staticLines, [8.70, 22.36], [0.40, 0.30], [s + 1.25, s + 1.35], 0.36);
  {
    const mx = 7.52, mz = 21.52, my0 = s + 1.25;
    addPolySegs(staticLines, [
      [mx - 0.16, my0 + 0.29, mz],
      [mx - 0.27, my0 + 0.29, mz],
      [mx - 0.30, my0 + 0.23, mz],
      [mx - 0.30, my0 + 0.13, mz],
      [mx - 0.27, my0 + 0.07, mz],
      [mx - 0.16, my0 + 0.07, mz],
    ], false);
  }

  const staticSolidBuf = makeStaticTriBuf(staticTris);
  const staticLineBuf = makeStaticLineBuf(staticLines);
  const tileLineBuf = makeStaticLineBuf(tileLines);

  // Conditional static buffers
  const kitchenFloorPts = [
    [2.51, 0, 14.54],
    [16.52, 0, 14.54],
    [16.52, 0, 16.54],
    [2.51, 0, 16.54],
  ];
  const kitchenFloorSolidBuf = (() => {
    const t = [];
    addPolyTris(t, kitchenFloorPts);
    return makeStaticTriBuf(t);
  })();
  const kitchenFloorLineBuf = (() => {
    const l = [];
    addPolySegs(l, [[15.01, 0, 16.54], [2.51, 0, 16.54], [2.51, 0, 14.54], [16.52, 0, 14.54], [16.52, 0, 16.54]], false);
    return makeStaticLineBuf(l);
  })();

  const pitFrontAboveSolidBuf = (() => {
    const t = [];
    addPolyTris(t, [[2.51, s, 16.54], [16.52, s, 16.54], [16.52, 0, 16.54], [2.51, 0, 16.54]]);
    return makeStaticTriBuf(t);
  })();
  const pitFrontAboveLineBuf = (() => {
    const l = [];
    addPolySegs(l, [[15.01, 0, 16.54], [2.51, 0, 16.54], [2.51, s, 16.54], [16.52, s, 16.54], [16.52, 0, 16.54]], false);
    return makeStaticLineBuf(l);
  })();

  const pitFrontBelowSolidBuf = (() => {
    const t = [];
    addPolyTris(t, [[2.51, s, 16.54], [15.01, s, 16.54], [15.01, 0, 16.54], [2.51, 0, 16.54]]);
    return makeStaticTriBuf(t);
  })();
  const pitFrontBelowLineBuf = (() => {
    const l = [];
    addPolySegs(l, [[2.51, s, 16.54], [15.01, s, 16.54], [15.01, 0, 16.54], [2.51, 0, 16.54]], true);
    return makeStaticLineBuf(l);
  })();

  const westWallSolidBuf = (() => {
    const t = [];
    addPolyTris(t, [[2.49, -1.5, 16.55], [2.49, 8.83, 16.55], [2.49, 8.83, 26.55], [2.49, 0, 26.55]]);
    return makeStaticTriBuf(t);
  })();
  const eastWallSolidBuf = (() => {
    const t = [];
    addPolyTris(t, [[16.54, -1.5, 16.55], [16.54, 8.83, 16.55], [16.54, 8.83, 23.55], [16.54, -1.5, 23.55]]);
    addPolyTris(t, [[16.54, 8.0, 23.55], [16.54, 8.83, 23.55], [16.54, 8.83, 26.55], [16.54, 8.0, 26.55]]);
    addBox(t, null, [16.52, 16.87], [0, 0.16], [23.55, 26.55], false);
    addBox(t, null, [16.52, 16.87], [7.84, 8.0], [23.55, 26.55], false);
    addBox(t, null, [16.52, 16.87], [0.16, 7.84], [23.55, 23.71], false);
    addBox(t, null, [16.52, 16.87], [0.16, 7.84], [26.39, 26.55], false);
    return makeStaticTriBuf(t);
  })();
  const southWallSolidBuf = (() => {
    const t = [];
    addPolyTris(t, [[2.51, 0, 26.57], [3.01, 0, 26.57], [3.01, 8.83, 26.57], [2.51, 8.83, 26.57]]);
    addPolyTris(t, [[3.01, 8.0, 26.57], [8.02, 8.0, 26.57], [8.02, 8.83, 26.57], [3.01, 8.83, 26.57]]);
    addPolyTris(t, [[8.02, 0, 26.57], [16.52, 0, 26.57], [16.52, 8.83, 26.57], [8.02, 8.83, 26.57]]);
    addBox(t, null, [3.01, 8.02], [0, 0.16], [26.55, 26.90], false);
    addBox(t, null, [3.01, 8.02], [7.84, 8.0], [26.55, 26.90], false);
    addBox(t, null, [3.01, 3.17], [0.16, 7.84], [26.55, 26.90], false);
    addBox(t, null, [7.86, 8.02], [0.16, 7.84], [26.55, 26.90], false);
    return makeStaticTriBuf(t);
  })();

  const ceilingLightCyls = [];
  const ceilingBuilt = (() => {
    const t = [], l = [];
    for (let z = 17.6; z < 26.4; z += 1.417) {
      addBox(t, l, [2.51, 16.52], [8.0, 8.83], [z, z + 0.167], true);
    }
    for (const [lx, lz] of [[5.75, 19.81], [13.2, 19.81], [5.75, 24.06], [13.2, 24.06]]) {
      ceilingLightCyls.push(makeCylData(t, l, [lx, lz], [8.83 - 7.13 / 12, 8.83], 5.5 / 24, 16));
    }
    return { solidBuf: makeStaticTriBuf(t), lineBuf: makeStaticLineBuf(l) };
  })();

  // Window stencil glass quads + static exterior trees & ridge
  const w09GlassBuf = (() => {
    const t = [];
    addPolyTris(t, [[16.54, 0.16, 23.71], [16.54, 7.84, 23.71], [16.54, 7.84, 26.39], [16.54, 0.16, 26.39]]);
    return makeStaticTriBuf(t);
  })();
  const w08GlassBuf = (() => {
    const t = [];
    addPolyTris(t, [[7.86, 0.16, 26.57], [3.17, 0.16, 26.57], [3.17, 7.84, 26.57], [7.86, 7.84, 26.57]]);
    return makeStaticTriBuf(t);
  })();

  const exteriorTrees = [
    { x: 1.5, z: 36, h: 16, pine: false },
    { x: 4.4, z: 42, h: 20, pine: true },
    { x: 6.2, z: 34, h: 15, pine: false },
    { x: 8.6, z: 48, h: 22, pine: false },
    { x: 11.0, z: 54, h: 19, pine: true },
    { x: 25, z: 24.5, h: 16, pine: false },
    { x: 31, z: 29.0, h: 20, pine: true },
    { x: 28, z: 34.0, h: 18, pine: false },
  ];
  const ridgePts = [
    [-12, 4.2, 68], [-2, 6.1, 68], [8, 5.2, 68], [20, 7.0, 68],
    [34, 5.4, 68], [48, 6.6, 52], [54, 4.8, 32], [54, 5.8, 16],
  ];

  function buildExteriorStaticLines(which) {
    const l = [];
    addPolySegs(l, ridgePts, false);
    const trees = exteriorTrees.filter(tr => which === 'w08' ? tr.z > 27 : tr.x > 17);
    for (const tr of trees) {
      const yBase = -1.5;
      addSeg(l, [tr.x, yBase, tr.z], [tr.x, yBase + tr.h * 0.45, tr.z]);
      if (tr.pine) {
        for (let tier = 0; tier < 3; tier++) {
          const y0 = yBase + tr.h * (0.28 + tier * 0.22);
          const y1 = yBase + tr.h * (0.62 + tier * 0.20);
          const r = (3 - tier) * 1.1;
          addSeg(l, [tr.x - r, y0, tr.z], [tr.x, y1, tr.z]);
          addSeg(l, [tr.x + r, y0, tr.z], [tr.x, y1, tr.z]);
          addSeg(l, [tr.x - r, y0, tr.z], [tr.x + r, y0, tr.z]);
        }
      } else {
        const ySplit = yBase + tr.h * 0.42;
        const yTop = yBase + tr.h * 0.78;
        addSeg(l, [tr.x, ySplit, tr.z], [tr.x - 1.4, yTop - 1.5, tr.z]);
        addSeg(l, [tr.x, ySplit, tr.z], [tr.x + 1.5, yTop - 1.2, tr.z]);
        const rx = 2.6, ry = 2.4, cy = yTop - 1.0;
        for (let i = 0; i < 10; i++) {
          const a0 = (i / 10) * Math.PI * 2;
          const a1 = ((i + 1) / 10) * Math.PI * 2;
          addSeg(l, [tr.x + Math.cos(a0) * rx, cy + Math.sin(a0) * ry, tr.z], [tr.x + Math.cos(a1) * rx, cy + Math.sin(a1) * ry, tr.z]);
        }
      }
    }
    return makeStaticLineBuf(l);
  }
  const w09ExtStaticLineBuf = buildExteriorStaticLines('w09');
  const w08ExtStaticLineBuf = buildExteriorStaticLines('w08');

  // Dynamic reusable WebGL buffers
  const dynLineBuf = gl.createBuffer();
  const w09SnowBuf = gl.createBuffer();
  const w08SnowBuf = gl.createBuffer();
  const tvQuadBuf = gl.createBuffer();
  allBuffers.push(dynLineBuf, w09SnowBuf, w08SnowBuf, tvQuadBuf);

  const dynLines = [];
  const snowLines = [];

  // Reusable VP matrix
  const vpMat = new Float32Array(16);

  function drawSolidBuf(b) {
    gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.drawArrays(gl.TRIANGLES, 0, b.count);
  }

  function drawLineBuf(buf, count) {
    if (count <= 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  }

  function useSolidAttribs() {
    gl.useProgram(solidProg);
    gl.enableVertexAttribArray(0);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    gl.uniformMatrix4fv(solidLocVP, false, vpMat);
  }

  function useLineAttribs(fbW, fbH) {
    gl.useProgram(lineProg);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    gl.uniformMatrix4fv(lineLocVP, false, vpMat);
    gl.uniform2f(lineLocRes, fbW, fbH);
    gl.uniform1f(lineLocIntro, introProgress);
    gl.uniform3f(lineLocColor, inkRGB01[0], inkRGB01[1], inkRGB01[2]);
  }

  function buildSnow(which) {
    snowLines.length = 0;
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
      const r = 0.14, d = r * 0.866, h = r * 0.5;
      addSeg(snowLines, [sx, sy - r, sz], [sx, sy + r, sz]);
      if (which === 'w08') {
        addSeg(snowLines, [sx - d, sy - h, sz], [sx + d, sy + h, sz]);
        addSeg(snowLines, [sx - d, sy + h, sz], [sx + d, sy - h, sz]);
      } else {
        addSeg(snowLines, [sx, sy - h, sz - d], [sx, sy + h, sz + d]);
        addSeg(snowLines, [sx, sy + h, sz - d], [sx, sy - h, sz + d]);
      }
    }
    return snowLines.length / 8;
  }

  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    const fbW = Math.round(w * dpr);
    const fbH = Math.round(h * dpr);
    if (canvas.width !== fbW || canvas.height !== fbH) {
      canvas.width = fbW;
      canvas.height = fbH;
    }
    gl.viewport(0, 0, fbW, fbH);

    const aspect = w / h;
    const fovDeg = aspect < 1.0 ? 74 : aspect < 1.45 ? 54 : 46;
    const baseF = 1 / Math.tan((fovDeg * Math.PI / 180) / 2);
    const f = aspect < 1.0 ? Math.min(baseF, 2.65 * aspect) : baseF;
    const cyOff = aspect < 1.0 ? 0.445 : 0.5;
    const yShift = 1 - 2 * cyOff;

    const camPos = getCamPos();
    const forward = norm(sub(target, camPos));
    const right = norm(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);

    // Exact column-major view-projection matrix
    const near = 0.5, far = 120.0;
    const A = (far + near) / (far - near);
    const B = (-2 * far * near) / (far - near);
    const sx = f / aspect;
    const rDotC = dot(right, camPos);
    const uDotC = dot(up, camPos);
    const fDotC = dot(forward, camPos);

    vpMat[0] = sx * right[0];
    vpMat[4] = sx * right[1];
    vpMat[8] = sx * right[2];
    vpMat[12] = -sx * rDotC;

    vpMat[1] = f * up[0] + yShift * forward[0];
    vpMat[5] = f * up[1] + yShift * forward[1];
    vpMat[9] = f * up[2] + yShift * forward[2];
    vpMat[13] = -(f * uDotC + yShift * fDotC);

    vpMat[2] = A * forward[0];
    vpMat[6] = A * forward[1];
    vpMat[10] = A * forward[2];
    vpMat[14] = B - A * fDotC;

    vpMat[3] = forward[0];
    vpMat[7] = forward[1];
    vpMat[11] = forward[2];
    vpMat[15] = -fDotC;

    function projScreen(p) {
      const d = sub(p, camPos);
      const cz = dot(d, forward);
      if (cz <= 0.2) return null;
      const ndcX = (dot(d, right) / cz) * (f / aspect);
      const ndcY = (dot(d, up) / cz) * f;
      return [(ndcX * 0.5 + 0.5) * w, (cyOff - ndcY * 0.5) * h];
    }

    const showWestWall = camPos[0] >= 2.51 - 0.35;
    const showEastWall = camPos[0] <= 16.52 + 0.35;
    const showSouthWall = camPos[2] <= 26.55 + 0.35;
    const showCeiling = camPos[1] <= 8.83 + 0.35;
    const showKitchen = camPos[1] >= 0;
    const showPitAbove = camPos[1] >= 0 && camPos[2] <= 16.54;
    const showPitBelow = camPos[2] > 16.54;
    const showW09Ext = camPos[0] < 16.52;
    const showW08Ext = camPos[2] < 26.55;

    // Clear color, depth, stencil
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.stencilMask(0xFF);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1.0);
    gl.clearStencil(0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    // 1. PASS 1 — SOLID DEPTH-ONLY PASS
    useSolidAttribs();
    gl.colorMask(false, false, false, false);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2.0, 4.0);

    drawSolidBuf(staticSolidBuf);
    if (showKitchen) drawSolidBuf(kitchenFloorSolidBuf);
    if (showPitAbove) drawSolidBuf(pitFrontAboveSolidBuf);
    else if (showPitBelow) drawSolidBuf(pitFrontBelowSolidBuf);
    if (showWestWall) drawSolidBuf(westWallSolidBuf);
    if (showEastWall) drawSolidBuf(eastWallSolidBuf);
    if (showSouthWall) drawSolidBuf(southWallSolidBuf);
    if (showCeiling) drawSolidBuf(ceilingBuilt.solidBuf);

    // 2. PASS 2 — WINDOW STENCIL + EXTERIOR WOODS & SNOW
    if (showW09Ext || showW08Ext) {
      gl.enable(gl.STENCIL_TEST);
      gl.depthMask(false);
      gl.stencilFunc(gl.ALWAYS, 1, 0xFF);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      if (showW09Ext) drawSolidBuf(w09GlassBuf);
      if (showW08Ext) {
        gl.stencilFunc(gl.ALWAYS, 2, 0xFF);
        drawSolidBuf(w08GlassBuf);
      }

      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);

      useLineAttribs(fbW, fbH);
      gl.uniform1f(lineLocAlpha, 0.68);
      gl.uniform1f(lineLocHalfW, 0.52 * dpr);

      if (showW09Ext) {
        gl.stencilFunc(gl.EQUAL, 1, 0xFF);
        drawLineBuf(w09ExtStaticLineBuf.buf, w09ExtStaticLineBuf.count);
        const sCount = buildSnow('w09');
        gl.bindBuffer(gl.ARRAY_BUFFER, w09SnowBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(snowLines), gl.DYNAMIC_DRAW);
        drawLineBuf(w09SnowBuf, sCount);
      }
      if (showW08Ext) {
        gl.stencilFunc(gl.EQUAL, 2, 0xFF);
        drawLineBuf(w08ExtStaticLineBuf.buf, w08ExtStaticLineBuf.count);
        const sCount = buildSnow('w08');
        gl.bindBuffer(gl.ARRAY_BUFFER, w08SnowBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(snowLines), gl.DYNAMIC_DRAW);
        drawLineBuf(w08SnowBuf, sCount);
      }
      gl.disable(gl.STENCIL_TEST);
    } else {
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    // 3. PASS 3 — INTERIOR ROOM LINES
    gl.colorMask(true, true, true, true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    useLineAttribs(fbW, fbH);

    // Hearth 4"x4" tile grid (subtle 0.7px at 0.34 alpha)
    gl.uniform1f(lineLocAlpha, 0.34);
    gl.uniform1f(lineLocHalfW, 0.35 * dpr);
    drawLineBuf(tileLineBuf.buf, tileLineBuf.count);

    // Build dynamic lines (walls, window frames, cylinder silhouettes, flames, steam)
    dynLines.length = 0;
    const wallBaseY = camPos[1] >= 0 ? 0 : -1.5;

    if (showWestWall) {
      addPolySegs(dynLines, [[2.51, wallBaseY, 16.55], [2.51, 8.83, 16.55], [2.51, 8.83, 26.55], [2.51, 0, 26.55]], false);
    }
    function addUnibodyWindow(ptsOuter, ptsInner, axis, wDepth, showOuterBack) {
      const outerBack = ptsOuter.map(p => { const o = [...p]; o[axis] += wDepth; return o; });
      const innerBack = ptsInner.map(p => { const o = [...p]; o[axis] += wDepth; return o; });
      addPolySegs(dynLines, ptsOuter, true);
      addPolySegs(dynLines, ptsInner, true);
      if (showOuterBack) addPolySegs(dynLines, outerBack, true);
      addPolySegs(dynLines, innerBack, true);
      for (let i = 0; i < 4; i++) {
        if (showOuterBack) addSeg(dynLines, ptsOuter[i], outerBack[i]);
        addSeg(dynLines, ptsInner[i], innerBack[i]);
      }
    }
    if (showEastWall) {
      addPolySegs(dynLines, [[16.52, wallBaseY, 16.55], [16.52, 8.83, 16.55], [16.52, 8.83, 26.55], [16.52, 0, 26.55]], false);
      addUnibodyWindow(
        [[16.52, 0, 23.55], [16.52, 8.0, 23.55], [16.52, 8.0, 26.55], [16.52, 0, 26.55]],
        [[16.52, 0.16, 23.71], [16.52, 7.84, 23.71], [16.52, 7.84, 26.39], [16.52, 0.16, 26.39]],
        0, 0.35, camPos[0] > 16.52
      );
    }
    if (showSouthWall) {
      addPolySegs(dynLines, [[16.52, 0, 26.55], [16.52, 8.83, 26.55], [2.51, 8.83, 26.55], [2.51, 0, 26.55]], false);
      addUnibodyWindow(
        [[8.02, 0, 26.55], [3.01, 0, 26.55], [3.01, 8.0, 26.55], [8.02, 8.0, 26.55]],
        [[7.86, 0.16, 26.55], [3.17, 0.16, 26.55], [3.17, 7.84, 26.55], [7.86, 7.84, 26.55]],
        2, 0.35, camPos[2] > 26.55
      );
    }

    // TV bench north seam only visible when looking from below main floor
    if (camPos[1] < 0) {
      addPolySegs(dynLines, [[16.52, s, 16.54], [15.01, s, 16.54], [15.01, 0, 16.54], [16.52, 0, 16.54]], true);
    }
    if (camPos[2] > 16.54 || camPos[1] < 0) {
      addSeg(dynLines, [nx1, s, wz0], [nx1, 0, wz0]);
    }

    // Stair-to-couch profile along x = 10.51
    if (camPos[0] > 10.51) {
      addPolySegs(dynLines, [
        [10.51, 0, 16.54],
        [10.51, -0.5, 16.54],
        [10.51, -0.5, 17.46],
        [10.51, -1.0, 17.46],
        [10.51, -1.0, 18.38],
        [10.51, s, 18.38],
      ], false);
    }

    // Cylinder silhouette vertical lines
    const addCylSilhouettes = cyl => {
      const pTop = cyl.top.map(projScreen);
      if (!pTop.every(Boolean)) return;
      let minI = 0, maxI = 0;
      for (let i = 1; i < pTop.length; i++) {
        if (pTop[i][0] < pTop[minI][0]) minI = i;
        if (pTop[i][0] > pTop[maxI][0]) maxI = i;
      }
      addSeg(dynLines, cyl.top[minI], cyl.bot[minI]);
      addSeg(dynLines, cyl.top[maxI], cyl.bot[maxI]);
    };
    for (const cyl of staticCyls) addCylSilhouettes(cyl);
    if (showCeiling) {
      for (const cyl of ceilingLightCyls) addCylSilhouettes(cyl);
    }

    // Flue pipe silhouettes
    {
      const addPipeSil = (ringA, ringB, cA, cB) => {
        const pA = ringA.map(projScreen);
        const pcA = projScreen(cA), pcB = projScreen(cB);
        if (!pcA || !pcB || pA.some(p => !p)) return;
        const dx = pcB[0] - pcA[0], dy = pcB[1] - pcA[1];
        const l = Math.hypot(dx, dy) || 1;
        const nx = -dy / l, ny = dx / l;
        let minI = 0, maxI = 0, minD = Infinity, maxD = -Infinity;
        for (let i = 0; i < pA.length; i++) {
          const d = (pA[i][0] - pcA[0]) * nx + (pA[i][1] - pcA[1]) * ny;
          if (d < minD) { minD = d; minI = i; }
          if (d > maxD) { maxD = d; maxI = i; }
        }
        addSeg(dynLines, ringA[minI], ringB[minI]);
        addSeg(dynLines, ringA[maxI], ringB[maxI]);
      };
      addPipeSil(flueVert.bot, flueVert.top, [12.23, 2.0, 25.7], [12.23, 2.6, 25.7]);
      addPipeSil(flueVert.top, flueThimble, [12.23, 2.6, 25.7], [12.23, 3.45, 26.55]);
      for (const lg of fireLogs) addPipeSil(lg.ringA, lg.ringB, lg.cA, lg.cB);
    }

    // Stove flames
    {
      const fl1 = 0.22 * Math.sin(animTime * 9.5);
      const fl2 = 0.18 * Math.cos(animTime * 7.2);
      addPolySegs(dynLines, [
        [11.82, 0.44, 25.34],
        [11.98, 1.04 + fl1, 25.34],
        [12.16, 0.72, 25.34],
        [12.26, 1.40 - fl2, 25.34],
        [12.42, 0.76, 25.34],
        [12.56, 1.12 + fl2, 25.34],
        [12.68, 0.44, 25.34],
      ], false);
    }

    // Coffee mug steam wisps
    {
      const mx = 7.52, mz = 21.52, myTop = s + 1.25 + 0.36;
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
        addPolySegs(dynLines, pts, false);
      }
    }

    // TV inner bezel
    if (camPos[0] < 16.4) {
      addPolySegs(dynLines, [
        [16.395, 0.93, 17.62],
        [16.395, 3.97, 17.62],
        [16.395, 3.97, 22.90],
        [16.395, 0.93, 22.90],
      ], true);
    }

    gl.uniform1f(lineLocAlpha, 1.0);
    gl.uniform1f(lineLocHalfW, 0.6 * dpr);

    drawLineBuf(staticLineBuf.buf, staticLineBuf.count);
    if (showKitchen) drawLineBuf(kitchenFloorLineBuf.buf, kitchenFloorLineBuf.count);
    if (showPitAbove) drawLineBuf(pitFrontAboveLineBuf.buf, pitFrontAboveLineBuf.count);
    else if (showPitBelow) drawLineBuf(pitFrontBelowLineBuf.buf, pitFrontBelowLineBuf.count);
    if (showCeiling) drawLineBuf(ceilingBuilt.lineBuf.buf, ceilingBuilt.lineBuf.count);

    gl.bindBuffer(gl.ARRAY_BUFFER, dynLineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dynLines), gl.DYNAMIC_DRAW);
    drawLineBuf(dynLineBuf, dynLines.length / 8);

    // 4. PASS 4 — BOUNCING TV BRAND MARK
    if (camPos[0] < 16.4 && markReady) {
      const tri = (t, span) => span - Math.abs(((t % (2 * span)) + 2 * span) % (2 * span) - span);
      const hz = 0.36, hy = 0.32;
      const spanZ = (22.90 - 17.62) - 2 * hz;
      const spanY = (3.97 - 0.93) - 2 * hy;
      const tHit = 14.0;
      const speedZ = 0.85;
      const speedY = (spanY * 7 * speedZ) / (spanZ * 5);
      const cz = 17.62 + hz + tri((animTime - tHit) * speedZ, spanZ);
      const cy = 0.93 + hy + tri((animTime - tHit) * speedY, spanY);
      const x = 16.38;
      const verts = new Float32Array([
        x, cy + hy, cz - hz, 0, 0,
        x, cy + hy, cz + hz, 1, 0,
        x, cy - hy, cz + hz, 1, 1,
        x, cy + hy, cz - hz, 0, 0,
        x, cy - hy, cz + hz, 1, 1,
        x, cy - hy, cz - hz, 0, 1,
      ]);
      gl.useProgram(tvProg);
      gl.enableVertexAttribArray(0);
      gl.enableVertexAttribArray(1);
      gl.disableVertexAttribArray(2);
      gl.uniformMatrix4fv(tvLocVP, false, vpMat);
      gl.uniform3f(tvLocColor, inkRGB01[0], inkRGB01[1], inkRGB01[2]);
      gl.uniform1f(tvLocAlpha, Math.max(0, Math.min(1, (introProgress - 0.65) / 0.35)));
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, markTex);
      gl.uniform1i(tvLocTex, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, tvQuadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  // ---- Input handlers ----
  const activePointers = new Map();
  let lastX = 0, lastY = 0;
  let lastPinchDist = 0;
  let lastInteract = 0;

  const onPointerDown = e => {
    autoOrbit = false;
    lastInteract = performance.now();
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    lastX = e.clientX;
    lastY = e.clientY;
    if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
    canvas.setPointerCapture(e.pointerId);
  };

  const onPointerMove = e => {
    if (!activePointers.has(e.pointerId)) return;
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
      return;
    }
    if (activePointers.size === 1) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      targetTheta -= dx * 0.006;
      targetPhi = Math.max(0.22, Math.min(Math.PI * 0.51, targetPhi - dy * 0.005));
      dirty = true;
    }
  };

  const onPointerEnd = e => {
    lastInteract = performance.now();
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = 0;
    if (activePointers.size === 1) {
      const rem = [...activePointers.values()][0];
      lastX = rem.x;
      lastY = rem.y;
    }
  };

  const onWheel = e => {
    e.preventDefault();
    autoOrbit = false;
    lastInteract = performance.now();
    targetRadius = Math.max(9, Math.min(28, targetRadius + e.deltaY * 0.015));
    dirty = true;
  };

  const onDblClick = () => {
    targetTheta = initTheta;
    targetPhi = initPhi;
    targetRadius = initR;
    autoOrbit = true;
    dirty = true;
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', onDblClick);

  const ro = new ResizeObserver(() => {
    dirty = true;
  });
  ro.observe(container);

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
      if (introElapsed < 1.35) {
        introElapsed = Math.min(1.35, introElapsed + dt);
        const u = introElapsed / 1.35;
        introProgress = 1 - Math.pow(1 - u, 3);
        dirty = true;
      } else {
        introProgress = 1;
      }
      if (!autoOrbit && activePointers.size === 0 && now - lastInteract > 2500) {
        autoOrbit = true;
      }
      if (autoOrbit && introElapsed >= 1.35) {
        targetTheta += dt * 0.025;
        dirty = true;
      }
    }

    const dTheta = targetTheta - theta;
    const dPhi = targetPhi - phi;
    const dRadius = targetRadius - radius;
    const moving = Math.abs(dTheta) > 1e-4 || Math.abs(dPhi) > 1e-4 || Math.abs(dRadius) > 1e-3;
    const camEase = introElapsed < 1.35 ? 0.065 : 0.14;

    if (moving) {
      theta += dTheta * camEase;
      phi += dPhi * camEase;
      radius += dRadius * camEase;
      dirty = true;
    } else if (theta !== targetTheta || phi !== targetPhi || radius !== targetRadius) {
      theta = targetTheta;
      phi = targetPhi;
      radius = targetRadius;
      dirty = true;
    }

    if (now < inkSyncUntil) {
      const liveColor = getComputedStyle(document.body).color;
      if (liveColor && liveColor !== lastInkStr) {
        lastInkStr = liveColor;
        inkRGB01 = parseInkRGB01(liveColor);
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

  render();
  dirty = false;
  rafId = requestAnimationFrame(loop);

  return {
    syncInkFromCSS,
    dispose() {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      moodObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerEnd);
      canvas.removeEventListener('pointercancel', onPointerEnd);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDblClick);
      for (const b of allBuffers) gl.deleteBuffer(b);
      gl.deleteTexture(markTex);
      gl.deleteProgram(solidProg);
      gl.deleteProgram(lineProg);
      gl.deleteProgram(tvProg);
    },
  };
}
