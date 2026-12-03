// Crisp, high-contrast directional caustic & organic 35mm film grain background.
// Vertical light ripples softened with fine edge turbulence, glowing chartreuse
// highlights over deep saturated shadows, and irregular stationary paper/film grain.

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;

uniform vec2 u_res;
uniform float u_time;
uniform float u_grain;
uniform vec3 u_shadow;
uniform vec3 u_mid;
uniform vec3 u_ridge;
uniform vec3 u_high;
uniform vec3 u_accent;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.82, -0.57, 0.57, 0.82);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 1.95 + vec2(13.7, 29.3);
    a *= 0.5;
  }
  return v;
}

vec3 hueShift(vec3 col, float angle) {
  const vec3 k = vec3(0.57735);
  float c = cos(angle);
  float s = sin(angle);
  return col * c + cross(k, col) * s + k * dot(k, col) * (1.0 - c);
}

void main() {
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 uv = v_uv - 0.5;
  float t = u_time;

  // Broad, painterly FBM wash with subtle diagonal flow (avoids sharp aurora curtains)
  vec2 p = vec2(uv.x * aspect * 1.65, uv.y * 1.15);
  p.x += uv.y * 0.35;

  // Glacial non-looping domain warp
  vec2 warp = vec2(
    fbm(p * 0.85 + vec2(t * 0.030, -t * 0.014)),
    fbm(p * 0.75 + vec2(-t * 0.020, t * 0.018) + vec2(4.7, 1.9))
  );

  // Fine organic edge turbulence so light bleeds softly like frosted glass / watercolor
  float edgeTurb = (fbm(p * 2.3 + vec2(t * 0.026, -t * 0.021)) - 0.5) * 0.18;

  float n1 = fbm(vec2(p.x + warp.x * 1.25 + t * 0.020, p.y + warp.y * 0.95)) + edgeTurb;
  float n2 = fbm(vec2(p.x * 1.15 - warp.y * 0.95 - t * 0.015, p.y * 1.05 + warp.x * 0.80)) - edgeTurb * 0.7;

  float caustic = clamp(mix(n1, n2, 0.45), 0.0, 1.0);
  caustic = smoothstep(0.20, 0.78, caustic);

  // Secondary independent FBM field for contrasting brand-hue accent pockets
  float accentRaw = fbm(p * 1.05 + vec2(-t * 0.017, t * 0.023) + vec2(9.4, 3.7)) + edgeTurb * 0.6;
  float accentMask = smoothstep(0.56, 0.84, clamp(accentRaw, 0.0, 1.0));

  // Stationary, fine irregular 35mm film / cold-press paper grain (crisp, non-uniform)
  vec2 gp = gl_FragCoord.xy;
  float gFine = noise(gp * 0.88) - 0.5;
  float gMicro = noise(gp * 0.44 + vec2(17.3, 9.1)) - 0.5;
  float gTooth = hash(floor(gp)) - 0.5;
  float grain = gFine * 0.54 + gMicro * 0.30 + gTooth * 0.24;

  // Break up wash edges organically with the stationary grain
  float field = clamp(caustic + grain * u_grain * 0.72, 0.0, 1.0);
  float accentField = clamp(accentMask + grain * u_grain * 0.55, 0.0, 1.0);

  // Slow ambient hue drift (~50s cycle) on highlight, ridge, and accent
  vec3 driftedHigh = hueShift(u_high, sin(t * 0.055) * 0.24);
  vec3 driftedRidge = hueShift(u_ridge, sin(t * 0.042 + 1.1) * 0.28);
  vec3 driftedAccent = hueShift(u_accent, sin(t * 0.048 + 2.4) * 0.32);

  // Rich, deep shadows -> saturated midtone -> wider warm sunlit highlight bloom
  vec3 col = mix(u_shadow, u_mid, smoothstep(0.10, 0.46, field));
  col = mix(col, driftedHigh, smoothstep(0.42, 0.80, field));

  // Blend in contrasting brand-hue accent pockets
  col = mix(col, driftedAccent, accentField * 0.58);

  // Warm glowing rim on the brightest sunlit areas
  float crestGlow = smoothstep(0.50, 0.90, caustic);
  col = mix(col, driftedRidge, crestGlow * 0.26);

  // Crisp stationary surface tooth + watercolor drying rim (backrun) + subtle cotton-rag fibers
  col += grain * u_grain * 0.075;
  float fH = noise(vec2(gp.x * 0.09, gp.y * 1.35)) - 0.5;
  float fV = noise(vec2(gp.x * 1.35, gp.y * 0.09) + vec2(31.7, 12.4)) - 0.5;
  col += (fH + fV) * 0.022;
  float ringPos = caustic + grain * 0.08;
  float backrun = exp(-pow((ringPos - 0.56) * 14.0, 2.0));
  col = mix(col, u_shadow * 0.68, backrun * 0.22);

  // Deep organic edge vignette
  float edgeDist = length(uv * vec2(1.02, 1.12));
  float vigNoise = fbm(p * 0.7 + vec2(2.3, 6.1)) * 0.16;
  float vignette = smoothstep(0.36, 0.94, edgeDist + vigNoise);
  col = mix(col, u_shadow * 0.85, vignette * 0.44);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

function parseColor(input, fallback = [0.05, 0.2, 0.08]) {
  if (Array.isArray(input) && input.length === 3) return input;
  if (typeof input !== 'string') return fallback;
  const s = input.trim();
  const hex = s.startsWith('#') ? s.slice(1) : null;
  if (hex && (hex.length === 3 || hex.length === 6)) {
    const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex;
    const n = parseInt(full, 16);
    if (!Number.isNaN(n)) {
      return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    }
  }
  const m = s.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (m) return [+m[1] / 255, +m[2] / 255, +m[3] / 255];
  return fallback;
}

function readCssPalette(el) {
  const cs = getComputedStyle(el);
  return {
    shadow: cs.getPropertyValue('--film-shadow'),
    midtone: cs.getPropertyValue('--film-mid'),
    ridge: cs.getPropertyValue('--film-ridge') || cs.getPropertyValue('--film-halation'),
    highlight: cs.getPropertyValue('--film-highlight'),
    accent: cs.getPropertyValue('--film-accent'),
    driftSpeed: parseFloat(cs.getPropertyValue('--film-drift')) || undefined,
    grainIntensity: parseFloat(cs.getPropertyValue('--film-grain')) || undefined,
    fps: parseFloat(cs.getPropertyValue('--film-fps')) || undefined,
  };
}

export function createFilmWash(container, initialOptions = {}) {
  const canvas = container.querySelector('.film-wash-canvas') || document.createElement('canvas');
  canvas.className = 'film-wash-canvas';
  if (!canvas.parentElement) container.prepend(canvas);

  const opts = {
    shadow: '#072C12',
    midtone: '#175822',
    ridge: '#D8E44E',
    highlight: '#B8CE38',
    accent: '#E2A922',
    driftSpeed: 1.0,
    grainIntensity: 0.36,
    fps: 12,
    ...initialOptions,
  };

  const target = {
    shadow: parseColor(opts.shadow),
    midtone: parseColor(opts.midtone),
    ridge: parseColor(opts.ridge || opts.halation),
    highlight: parseColor(opts.highlight),
    accent: parseColor(opts.accent),
    driftSpeed: opts.driftSpeed,
    grainIntensity: opts.grainIntensity,
    fps: opts.fps,
  };

  const current = {
    shadow: [...target.shadow],
    midtone: [...target.midtone],
    ridge: [...target.ridge],
    highlight: [...target.highlight],
    accent: [...target.accent],
    grainIntensity: target.grainIntensity,
  };

  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) {
    return {
      setPalette() {},
      syncFromCSS() {},
      destroy() {},
    };
  }

  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const loc = {
    res: gl.getUniformLocation(prog, 'u_res'),
    time: gl.getUniformLocation(prog, 'u_time'),
    grain: gl.getUniformLocation(prog, 'u_grain'),
    shadow: gl.getUniformLocation(prog, 'u_shadow'),
    mid: gl.getUniformLocation(prog, 'u_mid'),
    ridge: gl.getUniformLocation(prog, 'u_ridge'),
    high: gl.getUniformLocation(prog, 'u_high'),
    accent: gl.getUniformLocation(prog, 'u_accent'),
  };

  const coarseMQ = matchMedia('(pointer: coarse)');
  function resize() {
    // Crisp 1x on mobile (soft gradient wash), up to 1.5x on desktop
    const scale = Math.min(window.devicePixelRatio || 1, coarseMQ.matches ? 1.0 : 1.5);
    const w = Math.max(240, Math.round((container.clientWidth || window.innerWidth) * scale));
    const h = Math.max(240, Math.round((container.clientHeight || window.innerHeight) * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }
  resize();
  addEventListener('resize', resize, { passive: true });

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0;
  let last = performance.now();
  let lastDriftTick = last;
  let simTime = 14.3;
  let steppedSimTime = simTime;

  function lerpVec(cur, dst, k) {
    cur[0] += (dst[0] - cur[0]) * k;
    cur[1] += (dst[1] - cur[1]) * k;
    cur[2] += (dst[2] - cur[2]) * k;
  }

  function colorDiff(a, b) {
    return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  }

  function isTransitioning() {
    return (
      colorDiff(current.shadow, target.shadow) > 0.002 ||
      colorDiff(current.midtone, target.midtone) > 0.002 ||
      colorDiff(current.ridge, target.ridge) > 0.002 ||
      colorDiff(current.highlight, target.highlight) > 0.002 ||
      colorDiff(current.accent, target.accent) > 0.002 ||
      Math.abs(current.grainIntensity - target.grainIntensity) > 0.002
    );
  }

  function drawFrame(now, advanceDrift = true) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!reducedMotion.matches) {
      simTime += dt * target.driftSpeed;
      if (advanceDrift) steppedSimTime = simTime;
    }

    const k = Math.min(1, dt * 0.55);
    lerpVec(current.shadow, target.shadow, k);
    lerpVec(current.midtone, target.midtone, k);
    lerpVec(current.ridge, target.ridge, k);
    lerpVec(current.highlight, target.highlight, k);
    lerpVec(current.accent, target.accent, k);
    current.grainIntensity += (target.grainIntensity - current.grainIntensity) * k;

    gl.uniform2f(loc.res, canvas.width, canvas.height);
    gl.uniform1f(loc.time, steppedSimTime);
    gl.uniform1f(loc.grain, current.grainIntensity);
    gl.uniform3fv(loc.shadow, current.shadow);
    gl.uniform3fv(loc.mid, current.midtone);
    gl.uniform3fv(loc.ridge, current.ridge);
    gl.uniform3fv(loc.high, current.highlight);
    gl.uniform3fv(loc.accent, current.accent);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function loop(now) {
    if (!document.hidden) {
      const interval = 1000 / Math.max(1, target.fps);
      const driftDue = now - lastDriftTick >= interval;
      if (driftDue) {
        lastDriftTick = now - ((now - lastDriftTick) % interval);
      }
      if (driftDue || isTransitioning()) {
        drawFrame(now, driftDue);
      }
    }
    raf = requestAnimationFrame(loop);
  }

  drawFrame(last, true);
  if (!reducedMotion.matches) {
    raf = requestAnimationFrame(loop);
  }

  function setPalette(next = {}) {
    if (next.shadow) target.shadow = parseColor(next.shadow, target.shadow);
    if (next.midtone) target.midtone = parseColor(next.midtone, target.midtone);
    if (next.ridge || next.halation) target.ridge = parseColor(next.ridge || next.halation, target.ridge);
    if (next.highlight) target.highlight = parseColor(next.highlight, target.highlight);
    if (next.accent) target.accent = parseColor(next.accent, target.accent);
    if (typeof next.driftSpeed === 'number') target.driftSpeed = next.driftSpeed;
    if (typeof next.grainIntensity === 'number') target.grainIntensity = next.grainIntensity;
    if (typeof next.fps === 'number') target.fps = next.fps;
    if (reducedMotion.matches) drawFrame(performance.now(), true);
  }

  function syncFromCSS(el = document.documentElement) {
    setPalette(readCssPalette(el));
  }

  return {
    setPalette,
    syncFromCSS,
    destroy() {
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
    },
  };
}
