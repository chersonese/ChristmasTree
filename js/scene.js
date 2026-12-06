(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d', { alpha: false });
  const layer = document.createElement('canvas');
  const lctx = layer.getContext('2d');
  const bloomA = document.createElement('canvas');
  const bctxA = bloomA.getContext('2d');
  const bloomB = document.createElement('canvas');
  const bctxB = bloomB.getContext('2d');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── 时间线（秒）──
  const T = {
    orbIn: 0.05,
    traceStart: 1.0,
    traceEnd: 3.6,
    // 光点抵达的同时化作树顶星，光尘接着沉成光带，问候是这一句的收束
    starAt: 3.4,
    garlandStart: 3.25,
    garlandEnd: 5.05,
    textStart: 4.85,
    textStep: 0.55,
    // 树还在随光点往上长时就放第一朵，不抢开场，也不等整棵树亮齐
    fireworkStart: 1.75,
  };
  const TRACE_FADE = 5.15;

  // ── 固定机位：略俯视 + 偏转，让树有立体感 ──
  const VIEW = { yaw: 0.42, pitch: 0.17, focal: 3.2, R: 0.46, centerY: 0.5 };
  const TIERS = 12;

  const state = { time: 0, fireworkIndex: 0 };
  const fireworks = [];
  const quality = { stride: 1, acc: 0, frames: 0 };
  let dpr = 1;
  let m = null;
  let glow = null;
  let glowWhite = null;
  let P = null;
  let colorIdx = null;
  let skyStars = [];
  let snow = [];
  let forest = [];
  let sparkles = [];
  let strands = [];
  let balls = [];
  let last = 0;

  // ── 工具 ──
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function rand() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function easeOut(t) {
    const k = 1 - clamp(t, 0, 1);
    return 1 - k * k * k;
  }

  function coneR(u) {
    const h = clamp(u, 0, 1);
    return VIEW.R * Math.pow(1 - h, 0.9) * (1 + 0.035 * Math.sin(h * TAU * TIERS));
  }

  // 树与螺旋光带共用这一角速度。釉色仍只跟转角走；开场相位略提前，好让前十几秒已经是云杉而不是薄荷。
  const SPIN = 0.045;
  const GLAZE_RATE = 1.4;
  const GLAZE_SHIFT = 0.11;
  const SLICES = 12;
  const SLOTS = 7;
  const SHEEN = 0.046;

  function wrap01(v) {
    v %= 1;
    return v < 0 ? v + 1 : v;
  }

  function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }

  function linearToSrgb(c) {
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  }

  function rgbToOklab(r, g, b) {
    const R = srgbToLinear(r / 255);
    const G = srgbToLinear(g / 255);
    const B = srgbToLinear(b / 255);
    const l = 0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B;
    const m = 0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B;
    const s = 0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B;
    const l_ = Math.cbrt(l);
    const m_ = Math.cbrt(m);
    const s_ = Math.cbrt(s);
    return [
      0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
      1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
      0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
    ];
  }

  function oklabToRgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    const R = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const G = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const B = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    const ch = (c) => {
      const v = linearToSrgb(c < 0 ? 0 : c > 1 ? 1 : c);
      return (v * 255 + 0.5) | 0;
    };
    return [ch(R), ch(G), ch(B)];
  }

  function mixLab(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  }

  function labCss(lab) {
    const rgb = oklabToRgb(lab[0], lab[1], lab[2]);
    return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
  }

  // OKLab 里走一条能一眼分辨的节庆釉色：常绿 → 香槟金 → 琥珀 → 石榴红 → 暮玫瑰 → 珠光 → 冰鼠尾草。
  // 色相仍然相邻、平滑，但饱和度高到穿过辉光和雪之后仍能读出来。
  const GLAZE_STOPS = [
    { t: 0.00, lab: [0.560, -0.088, 0.078] },
    { t: 0.14, lab: [0.600, -0.082, 0.074] },
    { t: 0.24, lab: [0.740, -0.010, 0.108] },
    { t: 0.34, lab: [0.820, 0.016, 0.128] },
    { t: 0.46, lab: [0.740, 0.082, 0.110] },
    { t: 0.56, lab: [0.640, 0.150, 0.040] },
    { t: 0.68, lab: [0.700, 0.112, 0.008] },
    { t: 0.80, lab: [0.820, 0.030, -0.028] },
    { t: 0.92, lab: [0.660, -0.070, 0.028] },
    { t: 1.00, lab: [0.560, -0.088, 0.078] },
  ];

  const RIBBON_LAB = rgbToOklab(238, 244, 252);
  const METAL_LAB = rgbToOklab(241, 212, 154);
  const PEARL_LAB = rgbToOklab(236, 242, 248);

  function jewelLab(phase) {
    const p = wrap01(phase);
    let i = 0;
    while (i < GLAZE_STOPS.length - 2 && GLAZE_STOPS[i + 1].t <= p) i += 1;
    const a = GLAZE_STOPS[i];
    const b = GLAZE_STOPS[i + 1];
    const span = b.t - a.t;
    const t = span <= 1e-6 ? 0 : smoothstep(0, 1, (p - a.t) / span);
    return mixLab(a.lab, b.lab, t);
  }

  function slotLab(phase, slot) {
    const jewel = jewelLab(phase);
    if (slot >= 6) return [0.94, jewel[1] * 0.72, jewel[2] * 0.72];
    const lift = slot / 5;
    const climb = mixLab(jewel, jewelLab(phase + 0.05), lift * 0.35);
    const pale = [
      Math.min(0.9, climb[0] * 0.42 + 0.52),
      climb[1] * 0.8,
      climb[2] * 0.8,
    ];
    const eased = lift * lift * (3 - 2 * lift);
    return mixLab(climb, pale, eased * 0.36);
  }

  function glazeTurn(rot) {
    return (rot / TAU) * GLAZE_RATE + GLAZE_SHIFT;
  }

  function glazePhase(worldAngle, rot) {
    let d = worldAngle - (VIEW.yaw + Math.PI / 2);
    d -= Math.round(d / TAU) * TAU;
    return glazeTurn(rot) + Math.sin(d) * SHEEN;
  }

  function worldSlice(angle) {
    let s = Math.floor(wrap01(angle / TAU) * SLICES);
    if (s < 0 || s >= SLICES) s = 0;
    return s;
  }

  let glazeFrame = null;

  function updateGlaze(time) {
    const rot = time * SPIN;
    if (!glazeFrame) {
      glazeFrame = {
        rot: 0,
        body: new Array(SLICES * SLOTS),
        ribbon: new Array(SLICES),
        gold: new Array(SLICES),
        pearl: new Array(SLICES),
        front: [255, 248, 240],
      };
    }
    for (let s = 0; s < SLICES; s += 1) {
      const world = ((s + 0.5) / SLICES) * TAU;
      const phase = glazePhase(world, rot);
      const jewel = jewelLab(phase);
      for (let slot = 0; slot < SLOTS; slot += 1) {
        glazeFrame.body[s * SLOTS + slot] = labCss(slotLab(phase, slot));
      }
      glazeFrame.ribbon[s] = labCss(mixLab(RIBBON_LAB, jewel, 0.72));
      glazeFrame.gold[s] = labCss(mixLab(METAL_LAB, jewel, 0.62));
      glazeFrame.pearl[s] = labCss(mixLab(PEARL_LAB, jewel, 0.5));
    }
    const frontLab = jewelLab(glazeTurn(rot));
    const front = oklabToRgb(frontLab[0], frontLab[1], frontLab[2]);
    glazeFrame.front[0] = front[0];
    glazeFrame.front[1] = front[1];
    glazeFrame.front[2] = front[2];
    glazeFrame.rot = rot;
    paintTreeGlow(front);
  }

  function paintTreeGlow(tint) {
    if (!glowWhite) return;
    if (!glazeFrame.tint) {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      glazeFrame.tint = c;
      glazeFrame.tctx = c.getContext('2d');
    }
    const g = glazeFrame.tctx;
    g.clearRect(0, 0, 128, 128);
    g.globalCompositeOperation = 'source-over';
    g.drawImage(glowWhite, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    const mix = (k) => {
      const r = (tint[0] * k + 255 * (1 - k)) | 0;
      const gc = (tint[1] * k + 255 * (1 - k)) | 0;
      const b = (tint[2] * k + 255 * (1 - k)) | 0;
      return `rgb(${r},${gc},${b})`;
    };
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, mix(0.5));
    grd.addColorStop(0.18, mix(0.88));
    grd.addColorStop(0.5, mix(1));
    grd.addColorStop(1, mix(1));
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    g.globalCompositeOperation = 'source-over';
  }

  // 树的视觉距离：缩小投影尺度并抬高落点，让树显得更远；烟花仍用原始 unit
  const TREE_DISTANCE = 0.82;

  function computeMetrics(w, h) {
    const wide = w > 900;
    const unit = Math.min(h * 0.8, w * 0.92);
    return {
      w,
      h,
      cx: w * (wide ? 0.5 : 0.54),
      baseY: h * 0.865,
      treeBaseY: h * 0.8,
      unit,
      treeUnit: unit * TREE_DISTANCE,
      horizon: h * 0.56,
    };
  }

  function project(x, y, z) {
    const cy = y - VIEW.centerY;
    const syaw = Math.sin(VIEW.yaw);
    const cyaw = Math.cos(VIEW.yaw);
    const x1 = x * cyaw + z * syaw;
    const z1 = z * cyaw - x * syaw;
    const sp = Math.sin(VIEW.pitch);
    const cp = Math.cos(VIEW.pitch);
    const y1 = cy * cp - z1 * sp;
    const z2 = cy * sp + z1 * cp;
    const persp = VIEW.focal / (VIEW.focal - z2);
    return {
      sx: m.cx + x1 * m.treeUnit * persp,
      sy: m.treeBaseY - (y1 + VIEW.centerY) * m.treeUnit * persp,
      persp,
      depth: clamp((z2 + 0.6) / 1.2, 0, 1),
    };
  }

  function makeGlow() {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.1, 'rgba(240,248,255,0.9)');
    grd.addColorStop(0.3, 'rgba(170,210,255,0.3)');
    grd.addColorStop(0.62, 'rgba(140,190,255,0.08)');
    grd.addColorStop(1, 'rgba(140,190,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function makeWhiteGlow() {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.14, 'rgba(255,255,255,0.82)');
    grd.addColorStop(0.36, 'rgba(255,255,255,0.24)');
    grd.addColorStop(0.66, 'rgba(255,255,255,0.05)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  // ── 世界构建 ──
  function buildWorld() {
    const rand = mulberry32(20261225);
    const n = clamp(Math.round((m.w * m.h) / 44), 18000, 40000);
    P = {
      n,
      u: new Float32Array(n),
      th: new Float32Array(n),
      tr: new Float32Array(n),
      sz: new Float32Array(n),
      al: new Float32Array(n),
      ph: new Float32Array(n),
      sp: new Float32Array(n),
      dR: new Float32Array(n),
      dTh: new Float32Array(n),
      dY: new Float32Array(n),
      delay: new Float32Array(n),
      flare: new Uint8Array(n),
      ci: new Uint8Array(n),
    };

    for (let i = 0; i < n; i += 1) {
      let u;
      let rad;
      const r = rand();
      if (r < 0.42) {
        // 分层：粒子向每层下缘聚集，形成明亮的层环
        const k = Math.floor(rand() * TIERS);
        u = clamp((k + (rand() - 0.5) * 0.2) / TIERS, 0.012, 0.985);
        rad = 0.95 + rand() * 0.07;
      } else {
        u = clamp(Math.pow(rand(), 0.86) * 0.97 + 0.012, 0.012, 0.985);
        rad = rand() < 0.88 ? 0.88 + rand() * 0.12 : 0.58 + rand() * 0.3;
      }
      P.u[i] = u;
      P.th[i] = rand() * TAU;
      P.tr[i] = coneR(u) * rad;
      P.sz[i] = 1.05 + rand() * 1.9;
      P.al[i] = 0.13 + rand() * 0.27;
      P.ph[i] = rand() * TAU;
      P.sp[i] = 0.5 + rand() * 1.5;
      P.flare[i] = rand() < 0.03 ? 1 : 0;
      // 高度决定明度层次，方位决定釉色切面；高光仍是带一点当前色相的雪白色
      const cv = rand();
      const slot = cv > 0.86 ? 6 : clamp(Math.floor(u * 6 + (cv - 0.5) * 1.4), 0, 5);
      let slice = Math.floor((P.th[i] / TAU) * SLICES);
      if (slice < 0) slice = 0;
      if (slice >= SLICES) slice = SLICES - 1;
      P.ci[i] = slice * SLOTS + slot;

      // 收拢前仍是同一朝向的锥，只略宽、略矮，避免铺成贴着水面的实心圆盘。
      P.dR[i] = P.tr[i] * (1.14 + rand() * 0.28) + 0.008;
      P.dY[i] = P.u[i] * (0.74 + rand() * 0.12);
      P.dTh[i] = (rand() - 0.5) * 0.22;
      P.delay[i] = P.u[i] * 0.28 + rand() * 0.1;
    }

    const groups = Array.from({ length: SLICES * SLOTS }, () => []);
    for (let i = 0; i < n; i += 1) groups[P.ci[i]].push(i);
    colorIdx = groups.map((g) => Int32Array.from(g));

    // 螺旋光带：两条细白线
    strands = [
      { turns: 6.0, phase: 0.4, alpha: 0.8, width: 1.0 },
      { turns: 6.0, phase: 0.4 + Math.PI, alpha: 0.46, width: 0.8 },
    ];

    // 光带上的金色小球
    balls = [];
    for (let s = 0; s < strands.length; s += 1) {
      const count = s === 0 ? 14 : 9;
      for (let k = 0; k < count; k += 1) {
        balls.push({
          strand: s,
          t: (k + 0.5 + (rand() - 0.5) * 0.35) / count,
          size: 0.75 + rand() * 0.65,
          phase: rand() * TAU,
          gold: rand() > 0.14,
        });
      }
    }

    // 沿螺旋轨迹洒出的火花
    sparkles = [];
    for (let i = 0; i < 900; i += 1) {
      const st = Math.pow(rand(), 0.9);
      sparkles.push({
        t: st,
        ci: clamp(Math.floor(st * 6), 0, 5),
        ox: (rand() - 0.5) * 0.11,
        oy: (rand() - 0.5) * 0.09,
        oz: (rand() - 0.5) * 0.11,
        vx: (rand() - 0.5) * 0.06,
        vy: -0.01 - rand() * 0.05,
        life: 0.9 + rand() * 1.3,
        size: 0.8 + rand() * 1.7,
        alpha: 0.4 + rand() * 0.55,
        phase: rand() * TAU,
      });
    }

    skyStars = Array.from({ length: 210 }, () => ({
      x: rand(),
      y: rand() * 0.58,
      r: 0.3 + rand() * 1.05,
      alpha: 0.16 + rand() * 0.6,
      phase: rand() * TAU,
      speed: 0.3 + rand() * 1.3,
      flare: rand() > 0.93,
    }));

    forest = [];
    for (let layerIdx = 0; layerIdx < 3; layerIdx += 1) {
      const count = 22 + layerIdx * 9;
      for (let i = 0; i < count; i += 1) {
        forest.push({
          x: ((i + (rand() - 0.5) * 0.85) / count) * m.w,
          h: m.h * (0.07 + rand() * (0.16 - layerIdx * 0.03)),
          w: m.w * (0.012 + rand() * 0.026),
          layer: layerIdx,
          tiers: 3 + Math.floor(rand() * 4),
          lean: (rand() - 0.5) * 0.55,
          shade: 0.55 + rand() * 0.7,
        });
      }
    }

    snow = Array.from({ length: 190 }, () => ({
      x: rand(),
      y: rand(),
      r: 0.7 + rand() * 2.4,
      speed: 0.014 + rand() * 0.04,
      drift: rand() * TAU,
      sway: 0.004 + rand() * 0.012,
      windFactor: 0.5 + rand() * 1.0,
      alpha: 0.16 + rand() * 0.6,
      soft: rand() > 0.6,
    }));
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = layer.width = Math.floor(w * dpr);
    canvas.height = layer.height = Math.floor(h * dpr);
    bloomA.width = Math.max(2, Math.floor(w / 3));
    bloomA.height = Math.max(2, Math.floor(h / 3));
    bloomB.width = Math.max(2, Math.floor(w / 8));
    bloomB.height = Math.max(2, Math.floor(h / 8));
    m = computeMetrics(w, h);
    buildWorld();
    const merry = document.getElementById('merry');
    if (merry) merry.style.left = `${m.cx}px`;
  }

  // ── 背景：夜空 / 星 / 极光 / 森林 / 湖面 ──
  function drawSky(time) {
    const sky = ctx.createLinearGradient(0, 0, 0, m.h);
    sky.addColorStop(0, '#02060f');
    sky.addColorStop(0.34, '#051122');
    sky.addColorStop(0.58, '#071b30');
    sky.addColorStop(1, '#040d18');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, m.w, m.h);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of skyStars) {
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * s.speed + s.phase));
      const x = s.x * m.w;
      const y = s.y * m.h;
      ctx.globalAlpha = s.alpha * tw;
      ctx.fillStyle = '#dcebff';
      ctx.beginPath();
      ctx.arc(x, y, s.r, 0, TAU);
      ctx.fill();
      if (s.flare) {
        ctx.globalAlpha = s.alpha * tw * 0.45;
        ctx.strokeStyle = '#eef5ff';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(x - 4.5, y);
        ctx.lineTo(x + 4.5, y);
        ctx.moveTo(x, y - 4.5);
        ctx.lineTo(x, y + 4.5);
        ctx.stroke();
      }
    }

    const auroras = [
      { x: 0.78, y: 0.09, rx: 0.36, ry: 0.15, c: 'rgba(34, 206, 148, 0.82)' },
      { x: 0.92, y: 0.2, rx: 0.28, ry: 0.12, c: 'rgba(52, 190, 186, 0.6)' },
      { x: 0.18, y: 0.06, rx: 0.32, ry: 0.11, c: 'rgba(28, 176, 138, 0.55)' },
      { x: 0.55, y: 0.04, rx: 0.36, ry: 0.09, c: 'rgba(38, 162, 180, 0.44)' },
      { x: 0.98, y: 0.04, rx: 0.22, ry: 0.11, c: 'rgba(60, 216, 148, 0.5)' },
    ];
    const auroraGain = reduced ? 1 : 0.22 + 0.78 * smoothstep(0.8, 6.5, time);
    for (let i = 0; i < auroras.length; i += 1) {
      const a = auroras[i];
      const x = a.x * m.w + Math.sin(time * 0.1 + i * 1.7) * 46;
      const y = a.y * m.h + Math.cos(time * 0.08 + i) * 12;
      const rx = a.rx * m.w;
      const ry = a.ry * m.h;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-0.14 + Math.sin(time * 0.06 + i) * 0.05);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, rx * 0.04, 0, 0, rx);
      g.addColorStop(0, a.c);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.globalAlpha = auroraGain;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  function pinePath(x, baseY, w, h, tiers, lean) {
    const tip = x + w * lean;
    ctx.beginPath();
    ctx.moveTo(tip, baseY - h);
    for (let k = 1; k <= tiers; k += 1) {
      const f = k / tiers;
      const half = w * (0.18 + 0.82 * f);
      const y = baseY - h + h * f;
      const cx = x + (tip - x) * (1 - f);
      ctx.lineTo(cx - half * 0.55, y - h * 0.04);
      ctx.lineTo(cx - half, y);
    }
    ctx.lineTo(x + w * 0.35, baseY);
    for (let k = tiers; k >= 1; k -= 1) {
      const f = k / tiers;
      const half = w * (0.18 + 0.82 * f);
      const y = baseY - h + h * f;
      const cx = x + (tip - x) * (1 - f);
      ctx.lineTo(cx + half, y);
      ctx.lineTo(cx + half * 0.55, y - h * 0.04);
    }
    ctx.closePath();
  }

  function drawForest() {
    ctx.save();
    for (let layerIdx = 0; layerIdx < 3; layerIdx += 1) {
      const baseY = m.horizon + layerIdx * m.h * 0.014;
      for (const t of forest) {
        if (t.layer !== layerIdx) continue;
        const s = Math.round(4 + t.shade * (7 - layerIdx));
        ctx.fillStyle = `rgb(${s},${s + 6 + layerIdx},${s + 12})`;
        pinePath(t.x, baseY, t.w, t.h, t.tiers, t.lean);
        ctx.fill();
      }
    }
    const mist = ctx.createLinearGradient(0, m.horizon - m.h * 0.05, 0, m.horizon + m.h * 0.04);
    mist.addColorStop(0, 'rgba(70, 150, 180, 0)');
    mist.addColorStop(1, 'rgba(70, 150, 180, 0.17)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, m.horizon - m.h * 0.05, m.w, m.h * 0.09);
    ctx.restore();
  }

  function drawWater(time) {
    const g = ctx.createLinearGradient(0, m.horizon, 0, m.h);
    g.addColorStop(0, '#061826');
    g.addColorStop(0.45, '#072030');
    g.addColorStop(1, '#030c16');
    ctx.fillStyle = g;
    ctx.fillRect(0, m.horizon, m.w, m.h - m.horizon);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 30; i += 1) {
      const f = i / 30;
      const y = m.horizon + Math.pow(f, 1.35) * (m.h - m.horizon);
      const x = m.w * (0.5 + 0.2 * Math.sin(i * 2.3 + time * 0.22));
      const rx = m.w * (0.13 + 0.06 * Math.sin(i * 1.7));
      ctx.globalAlpha = 0.05 + 0.03 * Math.sin(time * 0.5 + i);
      const rg = ctx.createRadialGradient(x, y, 0, x, y, rx);
      rg.addColorStop(0, 'rgba(70, 206, 170, 0.75)');
      rg.addColorStop(1, 'rgba(70, 206, 170, 0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, 6 + i * 0.7, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawBaseGlow(time, strength) {
    if (strength <= 0.01) return;
    const p = project(0, 0.02, 0);
    const rx = m.treeUnit * 0.52;
    const ry = m.treeUnit * 0.11;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(p.sx, p.sy);
    ctx.scale(1, ry / rx);
    const c = glazeFrame.front;
    const tone = (k, a) => {
      const r = (c[0] * k + 255 * (1 - k)) | 0;
      const gch = (c[1] * k + 248 * (1 - k)) | 0;
      const b = (c[2] * k + 240 * (1 - k)) | 0;
      return `rgba(${r},${gch},${b},${a})`;
    };
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, tone(0.82, 0.5 * strength));
    g.addColorStop(0.5, tone(0.7, 0.2 * strength));
    g.addColorStop(1, tone(0.7, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawSnow(time) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // 缓慢变化的阵风：整体横向推移 + 每片雪花的摆动差异，营造微风感
    const gust = Math.sin(time * 0.23 + 0.6) * 0.6 + Math.sin(time * 0.07 + 1.8) * 0.4;
    for (const f of snow) {
      const y = (f.y + time * f.speed) % 1;
      const push = time * 0.004 + gust * 0.02 * f.windFactor;
      const sway = Math.sin(time * (0.28 + f.windFactor * 0.12) + f.drift) * f.sway;
      const x = (f.x + push + sway + 10) % 1;
      const px = x * m.w;
      const py = y * m.h;
      if (f.soft && glow) {
        const s = f.r * 6;
        ctx.globalAlpha = f.alpha * 0.5;
        ctx.drawImage(glow, px - s / 2, py - s / 2, s, s);
      }
      ctx.globalAlpha = f.alpha;
      ctx.fillStyle = '#eef6ff';
      ctx.beginPath();
      ctx.arc(px, py, f.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ── 粒子树 ──
  function drawTreeHaze(time) {
    const strength = reduced ? 1 : smoothstep(4.8, 7.2, time);
    if (strength <= 0.01 || !glow) return;
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 40; i += 1) {
      const u = 0.03 + (i / 39) * 0.92;
      const ang = i * 2.4;
      const rr = coneR(u) * 0.5;
      const p = project(Math.cos(ang) * rr, u, Math.sin(ang) * rr);
      const s = m.treeUnit * coneR(u) * 3.4 * p.persp;
      l.globalAlpha = 0.078 * strength * (0.75 + 0.25 * Math.sin(time * 0.9 + i));
      l.drawImage(glazeFrame.tint || glow, p.sx - s / 2, p.sy - s / 2, s, s);
    }
    l.restore();
  }

  function drawTree(time) {
    const n = P.n;
    const stride = quality.stride;
    const cyaw = Math.cos(VIEW.yaw);
    const syaw = Math.sin(VIEW.yaw);
    const cp = Math.cos(VIEW.pitch);
    const sp = Math.sin(VIEW.pitch);
    const focal = VIEW.focal;
    const unit = m.treeUnit;
    const cx = m.cx;
    const baseY = m.treeBaseY;
    const cY = VIEW.centerY;
    const rot = glazeFrame.rot;
    if (!reduced && time < T.traceStart) return;
    const front = leadHeight(time);
    const bright = reduced ? 1 : 0.72 + 0.28 * smoothstep(4.6, 6.8, time);
    const sizeScale = unit / 620;

    const l = lctx;
    l.globalCompositeOperation = 'lighter';

    function pass(idx, color) {
      l.fillStyle = color;
      for (let k = 0; k < idx.length; k += stride) {
        const i = idx[k];
        // 光点升过这层之后，粒子才从略宽的锥收成树冠；光点上方不画
        const ahead = front - P.u[i] - (P.delay[i] - 0.14) * 0.22;
        const reveal = ahead <= -0.03 ? 0 : ahead >= 0.12 ? 1 : smoothstep(-0.03, 0.12, ahead);
        if (reveal <= 0.012) continue;
        const mi = reduced ? 1 : (ahead <= 0 ? 0 : ahead >= 0.36 ? 1 : smoothstep(0, 0.36, ahead));
        const ap = reveal * (0.64 + 0.36 * mi);
        if (ap <= 0) continue;

        const thTree = P.th[i] + rot;
        let ang;
        let rad;
        let y;
        if (mi >= 1) {
          ang = thTree;
          rad = P.tr[i];
          y = P.u[i];
        } else {
          // 先向上升，再向锥面收紧；只带一点点共同扭转，中途仍是锥而不是散沙
          const mH = 1 - Math.pow(1 - mi, 1.5);
          const mR = mi * mi * (3 - 2 * mi);
          ang = thTree + P.dTh[i] * (1 - mR);
          rad = P.dR[i] + (P.tr[i] - P.dR[i]) * mR;
          y = P.dY[i] + (P.u[i] - P.dY[i]) * mH;
        }

        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        const cy = y - cY;
        const x1 = x * cyaw + z * syaw;
        const z1 = z * cyaw - x * syaw;
        const y1 = cy * cp - z1 * sp;
        const z2 = cy * sp + z1 * cp;
        const persp = focal / (focal - z2);
        const sx = cx + x1 * unit * persp;
        const sy = baseY - (y1 + cY) * unit * persp;
        const depth = clamp((z2 + 0.6) / 1.2, 0, 1);

        const tw = 0.56 + 0.44 * Math.sin(time * P.sp[i] + P.ph[i]);
        const lum = bright * (0.76 + 0.24 * mi);
        const a = P.al[i] * tw * lum * (0.48 + 0.52 * depth) * ap;
        if (a < 0.02) continue;
        const size = P.sz[i] * sizeScale * (0.82 + 0.4 * depth) * (mi < 1 ? 1.04 : 1);
        l.globalAlpha = a;
        if (size < 1.25) {
          l.fillRect(sx, sy, size, size);
        } else {
          l.beginPath();
          l.arc(sx, sy, size * 0.6, 0, TAU);
          l.fill();
        }
        if (P.flare[i] && mi >= 1) {
          const s = size * 8;
          l.globalAlpha = a * 0.72;
          l.drawImage(glazeFrame.tint || glow, sx - s / 2, sy - s / 2, s, s);
        }
      }
    }

    for (let os = 0; os < SLICES; os += 1) {
      const ws = worldSlice(((os + 0.5) / SLICES) * TAU + rot);
      const base = ws * SLOTS;
      for (let slot = 0; slot < SLOTS; slot += 1) {
        const idx = colorIdx[os * SLOTS + slot];
        if (idx.length === 0) continue;
        pass(idx, glazeFrame.body[base + slot]);
      }
    }
  }

  // ── 螺旋光带 + 金色小球 ──
  function strandPoint(strand, t, time) {
    const u = 0.02 + t * 0.95;
    const ang = t * TAU * strand.turns + strand.phase + time * SPIN;
    const r = coneR(u) * 1.07 + 0.012;
    const p = project(Math.cos(ang) * r, u, Math.sin(ang) * r);
    p.ang = ang;
    return p;
  }

  function garlandShow(time, t) {
    if (reduced) return 1;
    const reveal = smoothstep(T.garlandStart, T.garlandEnd, time);
    if (reveal <= 0) return 0;
    // 下段先沉下来，上段跟着收，整段是缓入缓出，不是匀速爬升
    return smoothstep(t * 0.2, 0.58 + t * 0.42, reveal);
  }

  function drawGarland(time) {
    const reveal = reduced ? 1 : smoothstep(T.garlandStart, T.garlandEnd, time);
    if (reveal <= 0) return;
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    l.lineCap = 'round';

    for (const strand of strands) {
      let prev = null;
      l.lineWidth = Math.max(0.7, strand.width * (m.treeUnit / 620));
      for (let i = 0; i <= 420; i += 1) {
        const t = i / 420;
        const p = strandPoint(strand, t, time);
        if (prev) {
          const show = garlandShow(time, t);
          if (show > 0) {
            l.strokeStyle = glazeFrame.ribbon[worldSlice(p.ang)];
            l.globalAlpha = strand.alpha * (0.1 + 0.72 * p.depth) * show;
            l.beginPath();
            l.moveTo(prev.sx, prev.sy);
            l.lineTo(p.sx, p.sy);
            l.stroke();
          }
        }
        prev = p;
      }
    }

    for (const b of balls) {
      const show = garlandShow(time, b.t);
      if (show <= 0) continue;
      const p = strandPoint(strands[b.strand], b.t, time);
      const r = m.treeUnit * 0.0058 * b.size * p.persp;
      const pulse = 0.86 + 0.14 * Math.sin(time * 2.1 + b.phase);
      if (glow) {
        const s = r * 7;
        l.globalAlpha = 0.55 * show * pulse;
        l.drawImage(glazeFrame.tint || glow, p.sx - s / 2, p.sy - s / 2, s, s);
      }
      l.globalAlpha = (0.35 + 0.6 * p.depth) * show;
      const ws = worldSlice(p.ang);
      l.fillStyle = b.gold ? glazeFrame.gold[ws] : glazeFrame.pearl[ws];
      l.beginPath();
      l.arc(p.sx, p.sy, r, 0, TAU);
      l.fill();
      l.globalAlpha = 0.75 * show;
      l.fillStyle = '#ffffff';
      l.beginPath();
      l.arc(p.sx - r * 0.3, p.sy - r * 0.32, r * 0.34, 0, TAU);
      l.fill();
    }
    l.restore();
  }

  // 光点沿螺旋上升时的高度。树的显现跟这个高度走，到顶后再留一点收尾。
  function leadHeight(time) {
    if (reduced) return 1.2;
    if (time <= T.traceStart) return -0.05;
    const p = easeOut((time - T.traceStart) / (T.traceEnd - T.traceStart));
    const climb = 0.015 + clamp(p, 0, 1) * 0.965;
    const settle = smoothstep(T.traceEnd - 0.15, T.traceEnd + 0.45, time);
    return climb + settle * 0.16;
  }

  // ── 开场：光球沿锥形螺旋画线 ──
  function tracer(t) {
    const u = 0.015 + t * 0.965;
    const ang = 0.8 + t * TAU * 4.6;
    const r = coneR(u) * 1.12 + 0.018;
    return { u, x: Math.cos(ang) * r, z: Math.sin(ang) * r };
  }

  function drawTracer(time) {
    if (reduced) return;
    const fade = 1 - smoothstep(T.traceEnd + 0.25, TRACE_FADE, time);
    const progress = easeOut((time - T.traceStart) / (T.traceEnd - T.traceStart));
    if (progress <= 0 && fade <= 0.01) return;
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    l.lineCap = 'round';
    l.lineJoin = 'round';

    if (progress > 0 && fade > 0.01) {
      // 光尘留在原处慢慢淡去，让位给正在沉下来的光带
      const c = glazeFrame.front;
      const dust = `rgb(${(c[0] * 0.45 + 255 * 0.55) | 0},${(c[1] * 0.4 + 244 * 0.6) | 0},${(c[2] * 0.28 + 220 * 0.72) | 0})`;
      const stamp = glazeFrame.tint || glow;
      for (let i = 0; i <= 150; i += 1) {
        const t = (i / 150) * progress;
        const along = i / 150;
        const q = tracer(t);
        const p = project(q.x, q.u, q.z);
        const s = m.treeUnit * (0.012 + along * 0.02) * p.persp;
        l.globalAlpha = fade * (0.04 + 0.22 * along * along) * (0.4 + 0.6 * p.depth);
        if (stamp) l.drawImage(stamp, p.sx - s / 2, p.sy - s / 2, s, s);
        l.globalAlpha = fade * 0.16 * along;
        l.fillStyle = dust;
        l.beginPath();
        l.arc(p.sx, p.sy, Math.max(0.6, s * 0.18), 0, TAU);
        l.fill();
      }
    }

    // 火花
    const head = progress;
    if (fade > 0.01) for (const s of sparkles) {
      if (s.t > head) continue;
      const age = (head - s.t) * (T.traceEnd - T.traceStart);
      const k = age / s.life;
      if (k >= 1) continue;
      const q = tracer(s.t);
      const p = project(q.x + s.ox + s.vx * age, q.u + s.oy + s.vy * age, q.z + s.oz);
      const tw = 0.6 + 0.4 * Math.sin(time * 9 + s.phase);
      l.globalAlpha = s.alpha * 0.45 * (1 - k) * fade * tw;
      const ang = 0.8 + s.t * TAU * 4.6;
      l.fillStyle = glazeFrame.body[worldSlice(ang) * SLOTS + s.ci];
      const size = s.size * (m.treeUnit / 620);
      l.fillRect(p.sx, p.sy, size, size);
    }

    // 光球
    const orbIn = smoothstep(T.orbIn, T.orbIn + 0.35, time);
    const center = project(0, 0.5, 0);
    const q = tracer(Math.min(progress, 1));
    const hp = project(q.x, q.u, q.z);
    const tip = project(0, 1.03, 0);
    const blend = smoothstep(T.traceStart - 0.22, T.traceStart + 0.18, time);
    const toStar = smoothstep(T.traceEnd - 0.4, T.traceEnd + 0.55, time);
    const hx = center.sx + (hp.sx - center.sx) * blend;
    const hy = center.sy + (hp.sy - center.sy) * blend;
    const ox = hx + (tip.sx - hx) * toStar;
    const oy = hy + (tip.sy - hy) * toStar;
    const orbAlpha = orbIn * (1 - smoothstep(T.traceEnd - 0.05, T.traceEnd + 0.62, time));
    if (orbAlpha > 0.01 && glow) {
      const rest = 1 - blend;
      const pulse = 0.94 + 0.06 * Math.sin(time * 3.2);
      const stamp = glazeFrame.tint || glow;
      const shrink = 1 - toStar * 0.55;
      const s = m.treeUnit * (0.22 - 0.06 * rest) * pulse * shrink;
      l.globalAlpha = orbAlpha * (0.55 - 0.18 * rest);
      l.drawImage(stamp, ox - s / 2, oy - s / 2, s, s);
      const core = m.treeUnit * (0.07 - 0.015 * rest) * shrink;
      l.globalAlpha = orbAlpha * 0.9;
      l.drawImage(glowWhite || glow, ox - core / 2, oy - core / 2, core, core);
    }
    l.restore();
  }

  // ── 树顶星星 ──
  function starPath(outer, inner) {
    lctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 === 0 ? outer : inner;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) lctx.moveTo(x, y);
      else lctx.lineTo(x, y);
    }
    lctx.closePath();
  }

  function drawStar(time) {
    const alpha = reduced ? 1 : smoothstep(T.starAt, T.starAt + 0.8, time);
    if (alpha <= 0.01 || !glow) return;
    const p = project(0, 1.03 + (reduced ? 0 : Math.sin(time * 1.1) * 0.004), 0);
    const outer = clamp(m.treeUnit * 0.02, 8, 15);
    const born = Math.max(0, time - (T.traceEnd - 0.1));
    const burst = reduced ? 0 : 1 + 0.5 * Math.exp(-born * 1.5);
    const pulse = 0.92 + 0.08 * Math.sin(time * 2.2);
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    l.translate(p.sx, p.sy);

    const halo = outer * 7.5 * burst;
    l.globalAlpha = alpha * 0.75;
    l.drawImage(glow, -halo / 2, -halo / 2, halo, halo);

    l.rotate(-0.22);
    for (let i = 0; i < 8; i += 1) {
      l.rotate(Math.PI / 4);
      const len = (i % 2 === 0 ? outer * 11 : outer * 5) * burst * pulse;
      const c = glazeFrame.front;
      const rr = (230 * 0.5 + c[0] * 0.5) | 0;
      const gg = (236 * 0.5 + c[1] * 0.5) | 0;
      const bb = (244 * 0.5 + c[2] * 0.5) | 0;
      const ray = l.createLinearGradient(0, 0, len, 0);
      ray.addColorStop(0, 'rgba(255,252,246,0.95)');
      ray.addColorStop(0.35, `rgba(${rr},${gg},${bb},0.4)`);
      ray.addColorStop(1, `rgba(${rr},${gg},${bb},0)`);
      l.strokeStyle = ray;
      l.lineWidth = i % 2 === 0 ? 1.35 : 0.8;
      l.globalAlpha = alpha;
      l.beginPath();
      l.moveTo(outer * 0.15, 0);
      l.lineTo(len, 0);
      l.stroke();
    }

    const c = glazeFrame.front;
    l.globalAlpha = alpha;
    l.fillStyle = `rgb(${(255 * 0.9 + c[0] * 0.1) | 0},${(250 * 0.9 + c[1] * 0.1) | 0},${(244 * 0.9 + c[2] * 0.1) | 0})`;
    starPath(outer * 0.78, outer * 0.32);
    l.fill();
    l.restore();
  }

  // ── 烟花：更少、更远，落在画面右侧，颜色跟着当前釉色 ──
  const FIREWORK_SPOTS = [
    [0.74, 0.14], [0.86, 0.2], [0.64, 0.11], [0.8, 0.26], [0.7, 0.18], [0.9, 0.15],
  ];

  function fireworkPalette() {
    const c = glazeFrame ? glazeFrame.front : [232, 206, 150];
    const lift = (k, bias) => [
      Math.min(255, (c[0] * k + bias) | 0),
      Math.min(255, (c[1] * k + bias * 0.85) | 0),
      Math.min(255, (c[2] * k + bias * 0.55) | 0),
    ];
    return [c, lift(0.55, 120), lift(0.7, 40), lift(0.35, 188)];
  }

  function spawnFirework(spot, index) {
    const rand = mulberry32(9000 + index * 131);
    const palette = fireworkPalette();
    const rising = state.time < T.traceEnd + 0.35;
    // 偶数是牡丹：花心填满、外缘参差。奇数是菊花：更长的丝，随后被重力拉下去。
    const chrys = index % 2 === 1;
    const rays = rising ? 22 : (chrys ? 36 : 46);
    const speed = m.unit * (rising ? 0.15 : chrys ? 0.27 : 0.21) * (0.88 + rand() * 0.16);
    const x = spot[0] * m.w;
    const y = spot[1] * m.h;
    const particles = [];
    const spin = rand() * TAU;
    for (let ray = 0; ray < rays; ray += 1) {
      const a = spin + (ray / rays) * TAU + (rand() - 0.5) * (chrys ? 0.11 : 0.2);
      const sparks = chrys ? 2 + (rand() > 0.45 ? 1 : 0) : 4;
      for (let k = 0; k < sparks; k += 1) {
        const shell = chrys
          ? 0.62 + rand() * 0.38
          : 0.18 + Math.pow(rand(), 0.62) * 0.82;
        const v = speed * shell * (rand() > 0.86 ? 1.16 : 1);
        const life = (rising ? 1.5 : 2.15) + rand() * 0.4;
        particles.push({
          x, y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          life,
          maxLife: life,
          rgb: palette[Math.floor(rand() * palette.length)],
          cover: chrys ? 0.58 + rand() * 0.22 : 0.42 + rand() * 0.22,
          glitter: shell > 0.78,
        });
      }
    }
    fireworks.push({ x, y, age: 0, particles, distant: rising });
  }

  function fireworkAt(index) {
    const pattern = [3.9, 2.15, 4.6, 1.55, 3.35, 5.2, 2.05, 3.7, 1.8, 4.4];
    let t = T.fireworkStart;
    for (let i = 0; i < index; i += 1) {
      const gap = pattern[i % pattern.length];
      t += i < 2 ? gap : gap * 0.76;
    }
    return t;
  }

  function updateFireworks(dt) {
    while (state.time >= fireworkAt(state.fireworkIndex) && state.fireworkIndex < 80) {
      const i = state.fireworkIndex;
      spawnFirework(FIREWORK_SPOTS[i % FIREWORK_SPOTS.length], i);
      state.fireworkIndex += 1;
    }
    for (let i = fireworks.length - 1; i >= 0; i -= 1) {
      const f = fireworks[i];
      f.age += dt;
      const damp = Math.exp(-0.5 * dt);
      const grav = m.unit * 0.085 * dt;
      for (const p of f.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= damp;
        p.vy = p.vy * damp + grav;
        p.life -= dt;
      }
      if (f.particles.every((p) => p.life <= 0)) fireworks.splice(i, 1);
    }
  }

  function drawFireworks() {
    if (!fireworks.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const stamp = glazeFrame && glazeFrame.tint ? glazeFrame.tint : glow;
    for (const f of fireworks) {
      if (f.age < 1.05) {
        const a = 1 - f.age / 1.05;
        const s = m.unit * (f.distant ? 0.1 : 0.16) * (0.7 + f.age * 1.1);
        ctx.globalAlpha = a * 0.8;
        if (stamp) ctx.drawImage(stamp, f.x - s / 2, f.y - s / 2, s, s);
        ctx.globalAlpha = a * 0.9;
        ctx.fillStyle = '#fff8ee';
        ctx.beginPath();
        ctx.arc(f.x, f.y, (f.distant ? 1.3 : 2.1) * (0.45 + a), 0, TAU);
        ctx.fill();
      }
      for (const p of f.particles) {
        if (p.life <= 0) continue;
        const lifeK = clamp(p.life / p.maxLife, 0, 1);
        const speed = Math.hypot(p.vx, p.vy) || 1;
        const dx = p.x - f.x;
        const dy = p.y - f.y;
        const dist = Math.hypot(dx, dy);
        const len = Math.min(dist * p.cover, speed * 0.42);
        const x0 = p.x - (p.vx / speed) * len;
        const y0 = p.y - (p.vy / speed) * len;
        const tw = p.glitter && f.age > 1.05 ? 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(f.age * 14 + p.x * 0.7)) : 1;
        const alpha = lifeK * tw * (f.distant ? 0.7 : 0.92);
        const [r, g, b] = p.rgb;
        const grad = ctx.createLinearGradient(x0, y0, p.x, p.y);
        grad.addColorStop(0, `rgba(${r},${g},${b},0)`);
        grad.addColorStop(0.5, `rgba(${r},${g},${b},${(alpha * 0.75).toFixed(3)})`);
        grad.addColorStop(1, lifeK > 0.62
          ? `rgba(255,248,236,${alpha.toFixed(3)})`
          : `rgba(${r},${g},${b},${alpha.toFixed(3)})`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = f.distant ? 1.05 : 1.45;
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ── 合成：粒子层 + 两级降采样辉光 ──
  function composite() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(layer, 0, 0, m.w, m.h);

    bctxA.clearRect(0, 0, bloomA.width, bloomA.height);
    bctxA.drawImage(layer, 0, 0, bloomA.width, bloomA.height);
    bctxB.clearRect(0, 0, bloomB.width, bloomB.height);
    bctxB.drawImage(bloomA, 0, 0, bloomB.width, bloomB.height);

    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.5;
    ctx.drawImage(bloomA, 0, 0, m.w, m.h);
    ctx.globalAlpha = 0.42;
    ctx.drawImage(bloomB, 0, 0, m.w, m.h);
    ctx.restore();
  }

  // 树在水面上的一层短倒影，按条带错开，像轻轻的涟漪
  function drawTreeReflection(time) {
    const reveal = reduced ? 1 : smoothstep(1.6, 4.4, time);
    if (reveal <= 0.02) return;
    const top = project(0, 1.02, 0);
    const base = project(0, 0.0, 0);
    const span = base.sy - top.sy;
    if (span < 20) return;
    const half = m.treeUnit * 0.7;
    const x = m.cx - half;
    const srcX = x * dpr;
    const srcW = half * 2 * dpr;
    const srcY = top.sy * dpr;
    const srcH = span * dpr;
    const refH = Math.min(span * 0.32, m.h * 0.14);
    const refTop = base.sy + m.h * 0.012;
    const strips = 16;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, m.horizon, m.w, m.h - m.horizon);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < strips; i += 1) {
      const t0 = i / strips;
      const t1 = (i + 1) / strips;
      const sy = srcY + srcH * t0;
      const sh = srcH * (t1 - t0) + 1;
      const dy = refTop + refH * (1 - t1);
      const dh = refH / strips + 0.6;
      const ripple = Math.sin(time * 0.85 + i * 0.72) * (1.2 + (1 - t0) * 3.5);
      const fade = (1 - t0) * (1 - t0);
      ctx.globalAlpha = reveal * 0.22 * fade;
      ctx.drawImage(layer, srcX, sy, srcW, sh, x + ripple, dy, half * 2, dh);
    }
    ctx.restore();
  }

  function draw(time) {
    if (!m) return;
    updateGlaze(time);
    updateCodeScroll(time);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx.clearRect(0, 0, m.w, m.h);

    drawSky(time);
    drawForest();
    drawWater(time);
    drawFireworks();
    drawBaseGlow(time, reduced ? 1 : smoothstep(4.4, 7.0, time));

    drawTreeHaze(time);
    drawTree(time);
    drawGarland(time);
    drawTracer(time);
    drawStar(time);
    composite();
    drawTreeReflection(time);
    updateText(time);
    drawSnow(time);
  }

  // ── 左侧代码层 ──
  const CODE_LINES = [
    "import * as THREE from 'three';",
    '',
    'const TAU = Math.PI * 2;',
    'const HEIGHT = 15.0;',
    'const LAYERS = 12;',
    'const POINTS = 32000;',
    '',
    '// scene setup',
    'function createScene() {',
    '  const scene = new THREE.Scene();',
    '  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 1000);',
    '  camera.position.set(0, 6.4, 23.5);',
    '  camera.lookAt(0, 7.2, 0);',
    '  return { scene, camera };',
    '}',
    '',
    '// tree body: layered cone, hollow inside',
    'function createTree(count = POINTS) {',
    '  const points = [];',
    '  for (let i = 0; i < count; i++) {',
    '    const tier = Math.floor(Math.random() * LAYERS);',
    '    const h = (tier + Math.random()) / LAYERS;',
    '    const a = Math.random() * TAU;',
    '    const r = 6.2 * Math.pow(1 - h, 0.9);',
    '    points.push(',
    '      Math.cos(a) * r,',
    '      h * HEIGHT,',
    '      Math.sin(a) * r',
    '    );',
    '  }',
    '  return points;',
    '}',
    '',
    '// thin spiral light bands',
    'function garland(t, turns = 6.4) {',
    '  const h = 0.02 + t * 0.95;',
    '  const a = t * TAU * turns;',
    '  const r = 6.2 * Math.pow(1 - h, 0.9) * 1.07;',
    '  return [Math.cos(a) * r, h * HEIGHT, Math.sin(a) * r];',
    '}',
    '',
    'function glow(p, time) {',
    '  const pulse = 0.84 + 0.16 * Math.sin(time * 1.7 + p.phase);',
    '  return p.color * pulse;',
    '}',
    '',
    'function firework(x, y, seed) {',
    '  for (let i = 0; i < 200; i++) {',
    '    const a = (i / 200) * TAU;',
    '    const v = 0.4 + Math.random() * 0.7;',
    '    addSpark(x, y, Math.cos(a) * v, Math.sin(a) * v);',
    '  }',
    '}',
    '',
    'function render(scene, time) {',
    '  scene.add(createTree(), createStars(210));',
    '  scene.garlands = [garland(0), garland(Math.PI)];',
    '  scene.bloom = glow(scene, time);',
    '  return scene;',
    '}',
    '',
    'loop(render); // Merry Christmas',
  ];

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function highlight(line) {
    const idx = line.indexOf('//');
    const code = idx >= 0 ? line.slice(0, idx) : line;
    const comment = idx >= 0 ? line.slice(idx) : '';
    const strings = [];
    let out = escapeHtml(code).replace(/(['"`])(?:\\.|(?!\1).)*\1/g, (s) => {
      strings.push(s);
      return `\u0000${strings.length - 1}\u0000`;
    });
    out = out.replace(/\b(const|let|function|return|for|if|new|import|from|class)\b/g, '<span class="kw">$1</span>');
    out = out.replace(/\b([A-Za-z_]\w*)(?=\()/g, '<span class="fn">$1</span>');
    out = out.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="num">$1</span>');
    out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<span class="str">${strings[Number(i)]}</span>`);
    if (comment) out += `<span class="cm">${escapeHtml(comment)}</span>`;
    return out || '&nbsp;';
  }

  let codeReel = null;

  function initCodePanel() {
    const pre = document.getElementById('codeLines');
    if (!pre) return;
    // 渲染两份相同内容，滚动一份高度后归零即可无缝循环
    const copy = CODE_LINES.map((line, i) =>
      `<span class="ln">${String(i + 1).padStart(2, '0')}</span>  ${highlight(line)}`
    ).join('\n') + '\n';
    pre.innerHTML = copy + copy;
    codeReel = { el: pre, span: 0 };
    requestAnimationFrame(() => { codeReel.span = pre.scrollHeight / 2; });
  }

  function updateCodeScroll(time) {
    if (!codeReel || !codeReel.span) return;
    const y = reduced ? 0 : (time * 18) % codeReel.span;
    codeReel.el.style.transform = `translate3d(0, ${(-y).toFixed(2)}px, 0)`;
  }

  let merryLetters = [];
  let merryEl = null;

  function initText() {
    const el = document.getElementById('merry');
    if (!el) return;
    merryEl = el;
    let letter = 0;
    el.innerHTML = Array.from('Merry Christmas').map((ch) => {
      if (ch === ' ') return '<span class="gap"> </span>';
      letter += 1;
      return `<span style="--i:${letter}">${ch}</span>`;
    }).join('');
    merryLetters = Array.from(el.querySelectorAll('span:not(.gap)'));
  }

  function updateText(time) {
    let ink = 0;
    const n = merryLetters.length;
    const mid = (n - 1) / 2;
    for (let i = 0; i < n; i += 1) {
      const dist = mid <= 0 ? 0 : Math.abs(i - mid) / mid;
      const start = T.textStart + dist * T.textStep;
      const k = reduced ? 1 : clamp((time - start) / 1.05, 0, 1);
      const e = k * k * (3 - 2 * k);
      if (e > ink) ink = e;
      const st = merryLetters[i].style;
      st.opacity = e.toFixed(3);
      st.transform = `translateY(${((1 - e) * 16).toFixed(1)}px) scale(${(0.94 + 0.06 * e).toFixed(3)})`;
    }
    if (merryEl && glazeFrame) {
      const c = glazeFrame.front;
      const sheen = [
        Math.min(255, (c[0] * 0.62 + 248 * 0.38) | 0),
        Math.min(255, (c[1] * 0.48 + 236 * 0.52) | 0),
        Math.min(255, (c[2] * 0.32 + 214 * 0.68) | 0),
      ];
      merryEl.style.setProperty('--ink', ink.toFixed(3));
      merryEl.style.setProperty('--sheen', `rgb(${sheen[0]},${sheen[1]},${sheen[2]})`);
    }
  }

  // ── 主循环 ──
  function update(dt) {
    if (quality.frozen) return;
    state.time += reduced ? dt * 0.25 : dt;
    if (m) updateGlaze(state.time);
    updateFireworks(dt);

    // 自适应：帧时间过长时降低绘制密度
    quality.acc += dt;
    quality.frames += 1;
    if (quality.locked) return;
    if (quality.frames >= 45) {
      const avg = quality.acc / quality.frames;
      if (avg > 0.024 && quality.stride < 3) quality.stride += 1;
      else if (avg < 0.0135 && quality.stride > 1) quality.stride -= 1;
      quality.acc = 0;
      quality.frames = 0;
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!last) last = now;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (document.hidden) return;
    update(dt);
    draw(state.time);
  }

  const SEEK = parseFloat(new URLSearchParams(location.search).get('t') || '0') || 0;

  function init() {
    glow = makeGlow();
    glowWhite = makeWhiteGlow();
    initCodePanel();
    initText();
    resize();
    if (SEEK > 0) {
      // 调试用：直接跳到指定时间点（按 1/30 秒步进预演，保证烟花等状态一致）
      quality.locked = true;
      for (let s = 0; s < SEEK; s += 1 / 30) update(1 / 30);
      quality.frozen = true;
    }
    window.addEventListener('resize', resize);
    requestAnimationFrame(frame);
  }

  init();
})();
