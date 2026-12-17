(function christmasScene(canvas, snapshot) {
  'use strict';

  const TAU = Math.PI * 2;
  canvas ??= document.getElementById('scene');
  const ctx = canvas.getContext('2d', { alpha: false });
  const layer = document.createElement('canvas');
  const lctx = layer.getContext('2d');
  const bloomA = document.createElement('canvas');
  const bctxA = bloomA.getContext('2d');
  const bloomB = document.createElement('canvas');
  const bctxB = bloomB.getContext('2d');
  const haze = document.createElement('canvas');
  const hazeCtx = haze.getContext('2d');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── 时间线（秒）──
  const T = {
    orbIn: 0.05,
    traceStart: 1.5,
    traceEnd: 4.5,
    starAt: 4.68,
    garlandStart: 5.45,
    garlandEnd: 7.0,
    textStart: 7.0,
    textEnd: 8.9,
    fireworkStart: 9.0,
  };
  const TRACE_FADE = 5.6;
  const ROCKET_TIME = 1.12;
  const MANUAL_FUSE = 0.16;
  // 成树后自下而上的周期性亮度波。
  const LIFT_PERIOD = 7.4;
  const LIFT_DURATION = 2.0;

  // ── 透视机位 ──
  const VIEW = { yaw: 0.42, pitch: 0.17, focal: 3.2, R: 0.435, centerY: 0.5 };
  const STAR_HEIGHT = 1.012;
  const TIERS = 12;

  const state = { time: 0, fireworkIndex: 0 };
  const fireworks = [];
  const input = { x: 0, y: 0, near: false, strength: 0, drag: null, spin: 0, velocity: 0 };
  let paused = false;
  let replaying = false;
  let wishAt = -Infinity;
  let launchAt = -Infinity;
  let launches = 0;
  const quality = { stride: 1, acc: 0, frames: 0, stable: 0, interval: 1 / 60 };
  let dpr = 1;
  let m = null;
  let glow = null;
  let glowWhite = null;
  let glowGold = null;
  let P = null;
  let colorIdx = null;
  let skyStars = [];
  let snow = [];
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

  function coneR(u) {
    const h = clamp(u, 0, 1);
    return VIEW.R * Math.pow(1 - h, 0.96) * (1 + 0.045 * Math.cos(h * TAU * TIERS));
  }

  const SPIN = 0.055;
  const SLICES = 12;
  const SLOTS = 7;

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

  // 一轮 21 秒，最后一段由金色平滑回到下一轮的云杉绿。
  // 一串翡翠、香槟金、蜜桃、玫粉、紫罗兰与冰蓝，最后回到薄荷色接上下一轮。
  const PALETTE = [
    [36, 196, 160], [255, 208, 120], [255, 150, 122], [252, 104, 186],
    [160, 136, 255], [96, 198, 255], [92, 232, 212],
  ].map(rgb => rgbToOklab(...rgb));

  const RIBBON_LAB = rgbToOklab(255, 228, 204);
  const METAL_LAB = rgbToOklab(255, 204, 122);
  const PEARL_LAB = rgbToOklab(255, 240, 252);

  // 每段最后两秒多留给自下而上的换色，段首保留纯色。
  const COLOR_BEATS = [4, 4, 2.5, 3, 4, 3, 5];
  const COLOR_PERIOD = COLOR_BEATS.reduce((sum, seconds) => sum + seconds, 0);

  function waveColor(time, height, angle) {
    let clock = Math.max(0, time - T.fireworkStart) % COLOR_PERIOD;
    let step = 0;
    while (step < COLOR_BEATS.length - 1 && clock >= COLOR_BEATS[step]) {
      clock -= COLOR_BEATS[step++];
    }
    const phase = clock - COLOR_BEATS[step] + 2.5;
    const delay = 0.2 + height + 0.18 * Math.sin(angle + height * TAU);
    const amount = smoothstep(delay, delay + 1.1, phase);
    const color = mixLab(PALETTE[step], PALETTE[(step + 1) % PALETTE.length], amount);
    const age = time - wishAt;
    return age < 5 ? mixLab(color, PALETTE[1], smoothstep(0.65, 1.8, age) * (1 - smoothstep(3, 5, age))) : color;
  }

  function worldSlice(angle) {
    let s = Math.floor(wrap01(angle / TAU) * SLICES);
    if (s < 0 || s >= SLICES) s = 0;
    return s;
  }

  let glazeFrame = null;

  function updateGlaze(time) {
    const rot = time * SPIN + input.spin;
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
      // 色相随每个扇区的实际朝向连续变化，避免跨过分界时整片跳色。
      const world = ((s + 0.5) / SLICES) * TAU + rot;
      const jewel = waveColor(time, 0.5, world);
      for (let slot = 0; slot < SLOTS; slot += 1) {
        const height = slot === 6 ? 0.5 : slot / 5;
        const tint = waveColor(time, height, world);
        const color = slot === 6 ? mixLab(RIBBON_LAB, tint, 0.12)
          : mixLab(tint, PEARL_LAB, height * 0.14);
        glazeFrame.body[s * SLOTS + slot] = labCss(color);
      }
      glazeFrame.ribbon[s] = labCss(mixLab(RIBBON_LAB, jewel, 0.14));
      glazeFrame.gold[s] = labCss(mixLab(METAL_LAB, jewel, 0.12));
      glazeFrame.pearl[s] = labCss(mixLab(PEARL_LAB, jewel, 0.08));
    }
    const frontLab = waveColor(time, 0.28, VIEW.yaw);
    const front = oklabToRgb(frontLab[0], frontLab[1], frontLab[2]);
    glazeFrame.front[0] = front[0];
    glazeFrame.front[1] = front[1];
    glazeFrame.front[2] = front[2];
    glazeFrame.rot = rot;
    const ambient = waveColor(time - 0.38, 0.4, VIEW.yaw);
    glazeFrame.air = labCss(mixLab(rgbToOklab(172, 146, 255), ambient, 0.52));
    glazeFrame.snow = labCss(mixLab(PEARL_LAB, ambient, 0.3));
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

  function computeMetrics(w, h) {
    // 竖屏保留完整树裙，单独增加纵向高度，避免上方留出大块空天。
    const portrait = 1 - smoothstep(0.5, 0.9, w / h);
    const treeUnit = Math.min(h * 0.605, w * 0.88);
    const shortLandscape = h <= 520 && w > h * 1.55;
    const treeHeight = Math.min(h * (shortLandscape ? 0.588 : 0.615), w * 1.075);
    // 主树、光带和星芒都在这个区间内，避免每帧合成两侧的透明区域。
    const inset = Math.max(0, Math.floor(w * 0.5 - treeUnit * 0.72));
    return {
      w,
      h,
      portrait,
      inset,
      strip: w - inset * 2,
      cx: w * 0.5,
      baseY: h * (0.766 - 0.024 * portrait),
      treeBaseY: h * (0.766 - 0.024 * portrait),
      pan: 0,
      treeUnit,
      treeHeight,
      baseUnit: treeUnit,
      baseHeight: treeHeight,
      horizon: h * 0.56,
    };
  }

  // 以水面接触点为支点推进，星亮后拉回。湖雾和近雪的位移随景深变化。
  function moveCamera(time) {
    if (reduced) return;
    // 竖屏先抬起水线，再随光球起飞平滑回到全景。
    const lift = m.h * m.portrait * 0.085 * (1 - smoothstep(0.8, 3.8, time));
    m.treeBaseY = m.baseY - lift;

    const push = smoothstep(0, T.traceEnd, time) - smoothstep(T.starAt, T.textEnd, time);
    const drift = smoothstep(T.textStart, 12, time) * Math.sin((time - T.fireworkStart) * 0.28);
    const scale = 1 + 0.04 * push;
    m.treeUnit = m.baseUnit * scale;
    m.treeHeight = m.baseHeight * scale;
    m.pan = m.treeUnit * 0.012 * drift;
    m.cx = m.w / 2 + m.pan;
    VIEW.pitch = 0.17 - 0.035 * push;
  }

  // 成树后的轻摆：底部锚定水面，幅度随高度增加；与雪场共用同一阵风相位。
  function windGust(t) {
    return Math.sin(t * 0.23 + 0.6) * 0.6 + Math.sin(t * 0.07 + 1.8) * 0.4;
  }

  function treeSway(time) {
    if (reduced) return 0;
    const on = smoothstep(T.garlandStart, T.garlandEnd + 1.2, time);
    return on * m.treeUnit * 0.0065 * (Math.sin(time * 0.31 + 0.5) * 0.55 + windGust(time) * 0.55);
  }

  function liftWave(time) {
    const age = time - T.garlandEnd - 2.4;
    if (age < 0) return null;
    const a = age % LIFT_PERIOD;
    if (a >= LIFT_DURATION) return null;
    return {
      y: -0.08 + 1.18 * (a / LIFT_DURATION),
      amp: Math.sin(Math.PI * a / LIFT_DURATION),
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
    const y1 = (cy * cp + VIEW.centerY) * m.treeHeight - z1 * sp * m.treeUnit;
    const z2 = cy * sp + z1 * cp;
    const persp = VIEW.focal / (VIEW.focal - z2);
    return {
      sx: m.cx + x1 * m.treeUnit * persp,
      sy: m.treeBaseY - y1 * persp,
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
    grd.addColorStop(0.1, 'rgba(244,238,255,0.9)');
    grd.addColorStop(0.3, 'rgba(198,172,255,0.32)');
    grd.addColorStop(0.62, 'rgba(168,148,255,0.08)');
    grd.addColorStop(1, 'rgba(168,148,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function makeLightGlow(warm = false) {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const r = size / 2;
    const grd = g.createRadialGradient(r, r, 0, r, r, r);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.14, warm ? 'rgba(255,224,164,0.84)' : 'rgba(255,255,255,0.84)');
    grd.addColorStop(0.36, warm ? 'rgba(255,180,150,0.26)' : 'rgba(238,228,255,0.24)');
    grd.addColorStop(0.66, warm ? 'rgba(250,150,205,0.06)' : 'rgba(238,228,255,0.05)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
    return c;
  }

  // ── 世界构建 ──
  function buildWorld() {
    const rand = mulberry32(20261225);
    const n = clamp(Math.round(m.treeHeight * 40), 14500, 30000);
    P = {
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
      const angle = rand() * TAU;
      if (r < 0.34) {
        // 层边略微起伏，打破同心圆，让轮廓在自转时也有变化。
        const k = Math.floor(rand() * TIERS);
        const wave = 0.09 * Math.sin(angle * 4 + k) + 0.04 * Math.cos(angle * 7 - k);
        u = (k + 0.15 + wave + (rand() - 0.5) * 0.34) / TIERS;
        rad = 0.91 + rand() * 0.12;
      } else {
        // 越靠近尖端，单位高度内的表面积越小，避免顶部堆成亮块。
        u = 1 - Math.pow(rand(), 0.69);
        rad = rand() < 0.82 ? 0.82 + rand() * 0.19 : 0.48 + rand() * 0.34;
      }
      u = clamp(u, 0.004, 0.998);
      // 同一枝梢上的点共享起伏与垂坠方向，转动时轮廓随树一起走。
      const tier = Math.floor(u * TIERS);
      const tip = Math.pow(0.5 + 0.5 * Math.cos(angle * (13 - Math.floor(tier / 2)) + tier * 2.4), 3);
      const edge = smoothstep(0.84, 1, rad) * (1 - u);
      const lip = edge * (0.5 + 0.5 * Math.cos((u * TIERS - 0.13) * TAU));
      rad += lip * (0.1 * tip - 0.025);
      u = Math.max(0.002, u - 0.021 * lip * tip);
      P.u[i] = u;
      P.th[i] = angle;
      P.tr[i] = coneR(u) * rad;
      P.sz[i] = (0.85 + rand() * 1.85) * (1 - 0.22 * u);
      P.al[i] = (0.18 + rand() * 0.38) * (0.65 + 0.31 * smoothstep(0.55, 0.95, rad) + 0.29 * lip);
      P.ph[i] = rand() * TAU;
      P.sp[i] = 0.5 + rand() * 1.5;
      P.flare[i] = rand() < 0.034 ? 1 : 0;
      // 高度决定明度层次，方位决定釉色切面；高光仍是带一点当前色相的雪白色
      const cv = rand();
      const slot = cv > 0.87 || P.flare[i] ? 6 : clamp(Math.floor(u * 6 + (cv - 0.5) * 1.4), 0, 5);
      let slice = Math.floor((P.th[i] / TAU) * SLICES);
      if (slice < 0) slice = 0;
      if (slice >= SLICES) slice = SLICES - 1;
      P.ci[i] = slice * SLOTS + slot;

      // 以目标高度反求光球经过的时刻。水面半径与旋转角度各有散布。
      P.dR[i] = 0.12 + rand() * 0.42;
      P.dTh[i] = 1.6 + rand() * 2.4;
      P.dY[i] = 0.004 + rand() * 0.018;
      const arrival = 0.5 - Math.sin(Math.asin(1 - 2 * u) / 3);
      P.delay[i] = T.traceStart + arrival * (T.traceEnd - T.traceStart) - 0.48 + 0.35 * rand();
    }

    const groups = Array.from({ length: SLICES * SLOTS }, () => []);
    for (let i = 0; i < n; i += 1) groups[P.ci[i]].push(i);
    colorIdx = groups.map((g) => Int32Array.from(g));

    // 主灯带与一条较淡的伴线
    strands = [
      { turns: 5.1, phase: 0.4, alpha: 0.82, width: 1.12 },
      { turns: 5.1, phase: 0.4 + Math.PI, alpha: 0.36, width: 0.8 },
    ];

    // 光带上的金色小球
    balls = [];
    for (let s = 0; s < strands.length; s += 1) {
      const count = s === 0 ? 19 : 12;
      for (let k = 0; k < count; k += 1) {
        balls.push({
          strand: s,
          t: (k + 0.5 + (rand() - 0.5) * 0.35) / count,
          size: 0.62 + rand() * 0.68,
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

    const area = m.w * m.h;
    skyStars = Array.from({ length: clamp(Math.round(area / 6900), 58, 310) }, () => ({
      x: rand(),
      y: rand() * 0.52,
      r: 0.35 + rand() ** 2 * 0.82,
      alpha: 0.2 + rand() * 0.52,
      phase: rand() * TAU,
      speed: 0.25 + rand() * 0.95,
      flare: rand() > 0.955,
    }));

    curtains = [makeCurtain(false), makeCurtain(true)];

    const density = clamp(Math.round(area / 5300), 98, 340);
    const scale = clamp(Math.min(m.h, m.w) / 840, 0.86, 1.15);
    snow = Array.from({ length: density }, (_, i) => {
      const depth = i / density < 0.56 ? 0 : i / density < 0.91 ? 1 : 2;
      return {
        x: rand(), y: rand(), depth,
        r: (0.55 + 0.72 * rand()) * [1, 1.9, 3.6][depth] * scale,
        speed: (0.012 + 0.009 * rand()) * [1, 1.85, 3][depth],
        drift: rand() * TAU,
        sway: (0.004 + rand() * 0.008) * (1 + depth * 0.5),
        windFactor: 0.5 + rand() * 0.5 + depth * 0.4,
        alpha: (0.52 + rand() * 0.48) * [0.44, 0.68, 0.49][depth],
      };
    });
  }

  function resize(w = window.innerWidth, h = window.innerHeight, scale = window.devicePixelRatio || 1) {
    dpr = Math.min(scale, 2);
    m = computeMetrics(w, h);
    canvas.width = Math.floor(w * dpr);
    layer.width = Math.floor(m.strip * dpr);
    canvas.height = layer.height = Math.floor(h * dpr);
    bloomA.width = Math.max(2, Math.floor(m.strip / 3));
    bloomA.height = Math.max(2, Math.floor(h / 3));
    haze.width = bloomB.width = Math.max(2, Math.floor(m.strip / 8));
    haze.height = bloomB.height = Math.max(2, Math.floor(h / 8));
    buildWorld();
    if (codeReel) codeReel.current = null;
  }

  // ── 背景：夜空 / 星 / 极光 / 薄雾 / 湖面 ──
  let curtains;

  // 只在画面尺寸变化时绘制光幕。每缕光在下缘收紧，往上渐渐散开。
  function makeCurtain(far) {
    const c = document.createElement('canvas');
    c.width = clamp(Math.round(m.w * 0.75), 480, 1280);
    c.height = 240;
    const g = c.getContext('2d');
    const rand = mulberry32(far ? 845 : 492);
    const beam = g.createLinearGradient(0, 0, 0, 1);
    // 远层偏粉紫、近层偏青绿，叠出一多层次的梦幻极光。
    beam.addColorStop(0, 'rgba(74,48,204,0)');
    beam.addColorStop(0.34, 'rgba(96,72,232,0.25)');
    beam.addColorStop(0.6, far ? 'rgba(160,104,255,0.5)' : 'rgba(90,122,252,0.47)');
    beam.addColorStop(0.76, far ? 'rgba(255,126,228,0.84)' : 'rgba(64,228,208,0.86)');
    beam.addColorStop(0.86, far ? 'rgba(255,150,236,0.5)' : 'rgba(114,226,255,0.42)');
    beam.addColorStop(1, far ? 'rgba(122,82,224,0)' : 'rgba(60,142,224,0)');
    g.fillStyle = beam;
    const fold = (x) => Math.exp(-x * x);
    let grain = 0;
    for (let i = 0; i < c.width; i += 1) {
      const x = 1.1 * i / c.width - 0.05;
      const d = Math.abs(x - 0.5) * 2;
      const edge = x < 0.5
        ? 0.16 * d + 0.038 * fold((d - 0.49) / 0.21) - 0.025 * fold((d - 0.83) / 0.12)
        : 0.22 * d + 0.052 * fold((d - 0.37) / 0.19) - 0.04 * fold((d - 0.74) / 0.12);
      const ridge = far ? 0.14 * d + 0.068 * fold((x - 0.83) / 0.14) : edge - 0.025;
      const length = (far ? 0.24 : 0.18) + 0.045 * Math.sin(x * 24 + 1.2);
      grain = 0.78 * grain + 0.22 * (rand() - 0.5);
      const folds = 0.81 + 0.1 * Math.sin(x * 49) + 0.06 * Math.sin(x * 117) + grain;
      const light = smoothstep(0.12, 0.56, d) * (x < 0.5 ? 0.68 : 1);
      g.globalAlpha = clamp(light * folds * (far ? 0.35 : 0.64), 0, 1);
      const span = length * c.height / 0.36;
      const y = (ridge + 0.03) * c.height / 0.36;
      g.setTransform(1, 0, 0, span, i, y - span * 0.78);
      g.fillRect(0, 0, 1, 1);
    }
    return c;
  }

  function drawSky(time) {
    const sky = ctx.createLinearGradient(0, 0, 0, m.horizon);
    sky.addColorStop(0, '#070422');
    sky.addColorStop(0.46, '#150b40');
    sky.addColorStop(0.8, '#2b1262');
    sky.addColorStop(1, '#4c2088');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, m.w, m.horizon + 1);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of skyStars) {
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(time * s.speed + s.phase));
      const x = s.x * m.w;
      const y = s.y * m.h;
      ctx.globalAlpha = s.alpha * tw;
      ctx.fillStyle = '#ece6ff';
      ctx.beginPath();
      ctx.arc(x, y, s.r, 0, TAU);
      ctx.fill();
      if (s.flare) {
        ctx.globalAlpha = s.alpha * tw * 0.45;
        ctx.strokeStyle = '#f6efff';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(x - 4.5, y);
        ctx.lineTo(x + 4.5, y);
        ctx.moveTo(x, y - 4.5);
        ctx.lineTo(x, y + 4.5);
        ctx.stroke();
      }
    }

    const gain = reduced ? 1 : 0.52 + 0.48 * smoothstep(0.8, 6.5, time);
    for (let i = 0; i < curtains.length; i += 1) {
      const phase = reduced ? i : time * (i ? 0.06 : 0.09) + i * 2.3;
      const drift = 0.019 * Math.sin(phase);
      const height = 0.36 + 0.028 * Math.cos(phase + 1.7);
      ctx.save();
      ctx.globalAlpha = gain * (0.95 + 0.05 * Math.sin(phase * 1.7));
      ctx.transform(1, 0, -0.1 * m.w / m.h, 1, m.w * (0.012 + drift), 0);
      ctx.drawImage(curtains[i], -0.05 * m.w, -0.03 * m.h, 1.1 * m.w, height * m.h);
      ctx.restore();
    }
    ctx.globalAlpha = 0.1 * gain;
    ctx.drawImage(glazeFrame.tint, -0.25 * m.w, -0.18 * m.h, 1.5 * m.w, 0.44 * m.h);
    ctx.restore();
  }

  // 雾带跨过水天交界，远水和天空之间不留生硬的亮线。
  function drawLakeMist(time) {
    const { w, h, horizon } = m;
    const t = reduced ? 0 : time;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const flash = starLight(t - 0.32);
    for (let i = 0; i < 3; i++) {
      const x = w * (0.14 + i * 0.36 + 0.045 * Math.sin(t * 0.071 + i * 3)) + m.pan * 0.35;
      const y = horizon - h * (0.012 + 0.016 * Math.cos(t * 0.094 + i * 2.6));
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(w * 0.52, h * (i === 1 ? 0.16 : 0.087));
      const mist = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      mist.addColorStop(0, glazeFrame.air);
      mist.addColorStop(0.46, 'rgba(152,128,255,0.46)');
      mist.addColorStop(1, 'rgba(96,72,200,0)');
      ctx.globalAlpha = (i === 1 ? 0.095 : 0.07) + flash * 0.06;
      ctx.fillStyle = mist;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    ctx.restore();
  }

  let lake = null;

  function makeLake() {
    const depth = m.h - m.horizon;
    const blue = ctx.createLinearGradient(0, m.horizon, 0, m.h);
    blue.addColorStop(0, '#2a1560');
    blue.addColorStop(0.14, '#1f1150');
    blue.addColorStop(0.38, '#120b38');
    blue.addColorStop(1, '#060320');

    // 缩小后只采样一次远景。水纹从这张小图取色，不会重复读取已画过的倒影。
    const sky = document.createElement('canvas');
    sky.width = clamp(Math.round(m.w * 0.6), 1, 900);
    sky.height = clamp(Math.round(depth * 0.4), 2, 180);
    const skyCtx = sky.getContext('2d', { alpha: false });

    const gold = document.createElement('canvas');
    gold.width = gold.height = 64;
    const g = gold.getContext('2d');
    const light = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, '#fff2d4');
    light.addColorStop(0.38, 'rgba(255,206,158,0.52)');
    light.addColorStop(1, 'rgba(255,170,206,0)');
    g.fillStyle = light;
    g.fillRect(0, 0, 64, 64);

    // 远岸波纹细密，近处渐宽。暖光只落在树下，越靠近观众越零碎。
    const rand = mulberry32(121224);
    const contactY = m.baseY + m.baseUnit * 0.045;
    const reflectionH = m.h * 0.99 - contactY;
    function ripples(count, warm) {
      return Array.from({ length: Math.round(count) }, () => {
        const t = Math.pow(rand(), 1.45);
        const width = warm ? m.treeUnit * (1.06 - 0.8 * t) : m.w;
        return {
          x: (warm ? m.cx : m.w / 2) + width * (rand() - 0.5),
          y: warm ? contactY + reflectionH * t : m.horizon + depth * t,
          w: (6 + rand() * 42) * (0.55 + t),
          h: 1 + rand() * (1.8 + t * 2),
          a: (warm ? 0.38 * (1 - t) ** 2 : 0.12) * (0.2 + rand() * 0.8),
          phase: rand() * TAU,
        };
      });
    }
    const cool = ripples(clamp(m.w * depth / 660, 170, 1250), false);
    const warm = ripples(clamp(m.treeUnit * 0.45, 72, 330), true);
    return { metrics: m, sky, skyCtx, blue, depth, gold, contactY, reflectionH, cool, warm };
  }

  function drawRipples(streaks, stamp, time, strength) {
    for (const s of streaks) {
      const wave = time * 1.12 + s.phase + s.y * 0.14;
      const x = s.x + Math.sin(wave) * s.w * 0.16;
      const y = s.y + Math.sin(wave * 0.65) * 0.65;
      ctx.globalAlpha = s.a * strength * (0.62 + 0.38 * Math.cos(wave));
      ctx.drawImage(stamp, x - s.w / 2, y - s.h / 2, s.w, s.h);
    }
  }

  function drawWater(time) {
    if (!lake || lake.metrics !== m) lake = makeLake();
    lake.contactY = m.treeBaseY + m.baseUnit * 0.045;
    if (reduced) time = 0;
    const { sky, skyCtx, blue, depth } = lake;
    skyCtx.drawImage(canvas, 0, 0, canvas.width, m.horizon * dpr, 0, 0, sky.width, sky.height);
    ctx.save();
    ctx.fillStyle = blue;
    ctx.fillRect(0, m.horizon, m.w, depth);
    const pad = Math.min(m.w * 0.03, 27);
    for (let i = 0; i < sky.height; i += 1) {
      const t = i / sky.height;
      const wave = Math.sin(1.1 * time + i * 0.52) * 0.5 + Math.sin(i * 4.15 - time) * 0.5;
      const margin = pad * t;
      const sy = clamp(sky.height - 1 - i + wave * (1 + 8 * t), 0, sky.height - 1);
      ctx.globalAlpha = (0.45 - 0.24 * t) * (0.8 + 0.2 * Math.sin(i * 2.4 + time));
      ctx.drawImage(sky, 0, sy, sky.width, 1, (wave - 1) * margin, m.horizon + t * depth,
        m.w + margin * 2, depth / sky.height + 0.4);
    }
    ctx.globalCompositeOperation = 'lighter';
    drawRipples(lake.cool, glow, time, 1);
    // 取极光下缘的细条投在远水，近水仍保留完整天空的镜像。
    for (let i = 0; i < 36; i++) {
      const t = i / 36;
      const drift = Math.sin(i * 3.73 + time * 0.77);
      ctx.globalAlpha = 0.14 * (1 - t) * (0.72 + 0.28 * drift);
      ctx.drawImage(sky, 0, sky.height * (0.29 - 0.24 * t), sky.width, 1,
        (drift - 1) * pad, m.horizon + depth * (0.05 + t * 0.25), m.w + pad * 2, depth / 144);
    }
    for (const f of fireworks) {
      if (f.age < 0 || f.age >= 2.3) continue;
      const light = smoothstep(0, 0.12, f.age) * (1 - smoothstep(0.18, 2.3, f.age));
      ctx.fillStyle = f.reflection;
      for (let i = 0; i < 42; i++) {
        const t = i / 42;
        const wave = Math.sin(i * 4.7 + time * 2);
        const width = f.radius * (0.06 + 0.32 * t) * (1 + 0.65 * wave);
        const x = f.x + f.radius * (0.16 + t) * Math.cos(i * 7.9 + wave * 0.25) * 0.45;
        ctx.globalAlpha = light * (0.06 + 0.19 * (1 - t)) * (0.65 + 0.35 * wave);
        ctx.fillRect(x - width / 2, m.horizon + depth * (0.09 + t * 0.59), width, 0.7 + t);
      }
    }
    ctx.restore();
  }

  function drawBaseGlow(time, strength) {
    if (strength <= 0.01) return;
    if (reduced) time = 0;
    const u = m.treeUnit;
    const y = lake.contactY;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = strength * 0.15;
    ctx.drawImage(glazeFrame.tint || glow, m.cx - u, y - u * 0.19, 2 * u, u * 0.36);
    ctx.globalAlpha = strength * (0.14 + 0.015 * Math.sin(time * 1.2));
    ctx.drawImage(lake.gold, m.cx - u * 0.64, y - u * 0.044, u * 1.28, u * 0.11);
    ctx.restore();
  }

  function drawSnow(time) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const t = reduced ? 0 : time;
    // 缓慢变化的阵风：整体横向推移 + 每片雪花的摆动差异，营造微风感
    const gust = windGust(t);
    for (const f of snow) {
      const y = (f.y + t * f.speed) % 1;
      const push = (t * 0.003 + gust * 0.022) * f.windFactor;
      const sway = Math.sin(t * (0.28 + f.windFactor * 0.12) + f.drift) * f.sway;
      const px = wrap01(f.x + push + sway) * (m.w + 48) - 24 + m.pan * (0.6 + f.depth);
      const py = y * (m.h + 24) - 12;
      const alpha = f.alpha * (1 - 0.5 * smoothstep(0.75, 0.92, y));
      ctx.fillStyle = Math.abs(px - m.cx) < m.treeUnit * 0.62 && y > 0.23
        ? glazeFrame.snow : '#f2e9ff';
      if (f.depth === 2) {
        const s = f.r * 5.4;
        ctx.globalAlpha = alpha;
        ctx.drawImage(glow, px - s / 2, py - s / 2, s, s);
        continue;
      }
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(px, py, f.r, 0, TAU);
      ctx.fill();
    }
    // 镜头前偶尔飘过的虚焦雪片，错开时间并避开正中。
    if (!reduced) {
      for (let i = 0; i < 3; i++) {
        const y = wrap01(t / 16 + i / 3);
        const x = m.w * (0.5 + 0.33 * Math.sin(t * 0.19 + i * 2.1));
        const size = clamp(m.treeUnit * 0.13, 38, 96);
        ctx.globalAlpha = 0.24 * smoothstep(0.06, 0.15, y) * (1 - smoothstep(0.75, 0.94, y))
          * smoothstep(0.08, 0.24, Math.abs(x / m.w - 0.5));
        ctx.drawImage(glow, x - size / 2, y * m.h - size / 2, size, size);
      }
    }
    ctx.restore();
  }

  // ── 粒子树 ──
  function drawTreeHaze(time) {
    // 压暗树冠背后的水天交界，让粒子轮廓更清晰。
    const body = reduced ? 1 : smoothstep(2.2, 3.85, time);
    if (body > 0) {
      ctx.save();
      ctx.translate(m.cx, m.treeBaseY - m.treeHeight * 0.36);
      ctx.scale(m.treeUnit * 0.45, m.treeHeight * 0.47);
      const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      shade.addColorStop(0, 'rgba(11,4,36,0.96)');
      shade.addColorStop(0.48, 'rgba(11,4,36,0.9)');
      shade.addColorStop(1, 'rgba(11,4,36,0)');
      ctx.globalAlpha = body;
      ctx.fillStyle = shade;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    const strength = reduced ? 1 : smoothstep(T.starAt, T.garlandEnd, time);
    if (strength <= 0.01) return;
    // 只有低频的光雾，先在 1/8 尺寸叠加，再一次铺到粒子层。
    const l = hazeCtx;
    l.setTransform(1, 0, 0, 1, 0, 0);
    l.clearRect(0, 0, haze.width, haze.height);
    const scale = haze.width / m.strip;
    l.setTransform(scale, 0, 0, haze.height / m.h, -m.inset * scale, 0);
    l.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 40; i += 1) {
      const u = 0.03 + (i / 39) * 0.92;
      const ang = i * 2.4;
      const rr = coneR(u) * 0.5;
      const p = project(Math.cos(ang) * rr, u, Math.sin(ang) * rr);
      const s = m.treeUnit * coneR(u) * 3.4 * p.persp;
      l.globalAlpha = 0.038 * strength * (0.75 + 0.25 * Math.sin(time * 0.9 + i));
      l.drawImage(glazeFrame.tint || glow, p.sx - s / 2, p.sy - s / 2, s, s);
    }
    lctx.globalAlpha = 1;
    lctx.drawImage(haze, m.inset, 0, m.strip, m.h);
  }

  function drawTree(time) {
    const stride = quality.stride;
    const radius2 = clamp(m.treeUnit * 0.14, 40, 88) ** 2;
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
    if (!reduced && time < 0.32) return;
    const seedLight = reduced ? 0 : smoothstep(0.32, 1.32, time);
    const hold = reduced ? 0 : smoothstep(T.starAt - 0.4, T.starAt, time)
      * (1 - smoothstep(T.starAt, T.starAt + 0.5, time));
    const wishing = time - wishAt;
    const wishFlash = reduced ? 0 : Math.exp(-Math.pow((wishing - 0.62) / 0.12, 2));
    const bright = (reduced ? 1 : 0.68 + 0.32 * smoothstep(4.65, 6.65, time))
      * (1 - 0.35 * smoothstep(0, 0.54, wishing) * (1 - smoothstep(0.54, 1, wishing)))
      * (1 + 0.16 * wishFlash);
    const waveAge = time - T.starAt;
    const sweep = !reduced && waveAge >= 0 && waveAge < 0.94;
    const waveHeight = 1.14 - 1.32 * waveAge / 0.94;
    const lift = reduced ? null : liftWave(time);
    const sway = treeSway(time);
    const sizeScale = Math.sqrt(unit * m.treeHeight) / 550 * Math.sqrt(22000 / P.u.length) * Math.pow(stride, 0.34);

    const l = lctx;
    l.globalCompositeOperation = 'lighter';

    function pass(idx, color) {
      l.fillStyle = color;
      for (let k = 0; k < idx.length; k += stride) {
        const i = idx[k];
        const age = time - P.delay[i];
        const mi = reduced ? 1 : smoothstep(0, 0.88, age);
        const seed = P.flare[i] ? seedLight : 0;
        let ap = reduced ? 1 : Math.max(seed, smoothstep(0.04, 0.74, age));
        if (ap < 0.01) continue;
        let ang = P.th[i] + rot;
        let rad = P.tr[i] * (1 - hold * 0.043);
        let y = P.u[i];
        if (mi < 1) {
          // 水面光尘旋入各自的枝层，越过目标少许再落定。
          const travel = mi + 0.06 * Math.sin(Math.PI * mi);
          const bounce = 0.026 * Math.sin(Math.PI * smoothstep(0.65, 0.88, age));
          ang -= P.dTh[i] * (1 - mi);
          rad += (P.dR[i] - rad) * (1 - mi) - bounce * 0.45;
          y = P.dY[i] + (y - P.dY[i]) * travel + bounce;
        } else if (!reduced && P.flare[i]) {
          const drift = wrap01(time * 0.094 + P.ph[i] / TAU);
          const free = smoothstep(0.68, 1, drift) * smoothstep(6, 8, time);
          rad += free * 0.085;
          y += free * 0.065;
          ap *= smoothstep(0, 0.09, drift) * (1 - smoothstep(0.82, 1, drift));
        }
        if (!reduced) {
          // 缓慢漂浮：极低频的切向、径向与竖直位移，幅度约 1–3px。
          const t1 = time * 0.42 + P.ph[i];
          const wob = Math.sin(t1 * 0.9 + P.sp[i] * 2.1);
          ang += Math.sin(t1 + y * 3.1) * 0.011 * (0.35 + 0.65 * P.u[i]);
          rad += wob * 0.0042;
          y += wob * 0.0020;
          if (lift) ap *= 1 + 0.16 * lift.amp * (1 - smoothstep(0, 0.12, Math.abs(y - lift.y)));
        }

        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        const cy = y - cY;
        const x1 = x * cyaw + z * syaw;
        const z1 = z * cyaw - x * syaw;
        const y1 = (cy * cp + cY) * m.treeHeight - z1 * sp * unit;
        const z2 = cy * sp + z1 * cp;
        const persp = focal / (focal - z2);
        let sx = cx + x1 * unit * persp;
        let sy = baseY - y1 * persp;
        if (sway !== 0) sx += sway * y * y;
        if (input.strength > 0.01) {
          const dx = sx - input.x;
          const dy = sy - input.y;
          const distance2 = dx * dx + dy * dy;
          if (distance2 < radius2) {
            const influence = input.strength * (1 - distance2 / radius2) ** 2;
            sx += dx * influence * 0.42;
            sy += dy * influence * 0.42;
            ap *= 1 + influence * 1.7;
          }
        }
        const depth = clamp((z2 + 0.6) / 1.2, 0, 1);

        const tw = 0.56 + 0.44 * Math.sin(time * P.sp[i] + P.ph[i]);
        if (sweep) ap *= 1 + 0.85 * (1 - smoothstep(0, 0.14, Math.abs(y - waveHeight)));
        const lum = bright * (0.76 + 0.24 * mi) * (1 + 0.18 * (stride - 1));
        const a = Math.min(0.66, P.al[i] * tw * lum * (0.13 + depth * 1.04) * ap);
        if (a < 0.02) continue;
        const size = P.sz[i] * sizeScale * (0.72 + 0.58 * depth) * (mi < 1 ? 1.04 : 1);
        l.globalAlpha = a;
        if (size < 1.25) {
          l.fillRect(sx - size / 2, sy - size / 2, size, size);
        } else {
          l.beginPath();
          l.arc(sx, sy, size * 0.6, 0, TAU);
          l.fill();
        }
        if (P.flare[i]) {
          const s = size * 6.8;
          l.globalAlpha = a * 0.9;
          l.drawImage(glowGold, sx - s / 2, sy - s / 2, s, s);
          if (tw > 0.91 && size > 1.5 && depth > 0.52) {
            const glint = s * (tw - 0.91) * 4;
            l.globalAlpha = a * (tw - 0.91) * 7;
            l.fillRect(sx - glint, sy - 0.4, 2 * glint, 0.8);
            l.fillRect(sx - 0.4, sy - glint, 0.8, 2 * glint);
          }
        }
      }
    }

    for (let i = 0; i < colorIdx.length; i += 1) {
      pass(colorIdx[i], glazeFrame.body[i]);
    }
  }

  // ── 螺旋光带 + 金色小球 ──
  function strandPoint(strand, t, time, swayPx = treeSway(time)) {
    const phase = t * TAU * strand.turns + strand.phase;
    const ang = phase + glazeFrame.rot;
    const u = 0.027 + t * 0.94 + 0.009 * Math.sin(phase * 2) * (1 - t);
    const r = VIEW.R * Math.pow(1 - u, 0.96) * 1.075 + 0.004;
    const p = project(Math.cos(ang) * r, u, Math.sin(ang) * r);
    p.slice = worldSlice(phase);
    p.sx += swayPx * u * u;
    return p;
  }

  function garlandShow(reveal, t) {
    // 从顶星沿着灯带逐圈向下点亮。
    const start = (1 - t) * 0.76;
    return smoothstep(start, start + 0.24, reveal);
  }

  // 两条灯带依次接力，光头离开后留一段逐渐熄灭的余辉。
  function runner(strand, t, time) {
    if (reduced || time < T.garlandEnd) return 0;
    const age = (time - T.garlandEnd) / 6 + t - 1 - (strand === strands[0] ? 0 : 0.67);
    if (age < -0.016) return 0;
    const d = 1.34 * (wrap01((age + 0.016) / 1.34)) - 0.016;
    return smoothstep(-0.016, 0, d) * (1 - smoothstep(0, 0.095, d));
  }

  function drawGarland(time) {
    const reveal = reduced ? 1 : smoothstep(T.garlandStart, T.garlandEnd, time);
    if (reveal <= 0) return;
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    l.lineCap = 'round';
    const sway = treeSway(time);

    for (const strand of strands) {
      let prev = null;
      l.lineWidth = Math.max(0.68, strand.width * (m.treeUnit / 520));
      for (let i = 0; i <= 420; i += 1) {
        const t = i / 420;
        const p = strandPoint(strand, t, time, sway);
        if (prev) {
          const show = garlandShow(reveal, t);
          if (show > 0) {
            l.strokeStyle = glazeFrame.ribbon[p.slice];
            const light = (0.055 + 0.9 * smoothstep(0.31, 0.71, p.depth)) * show;
            const flow = runner(strand, t, time);
            l.globalAlpha = Math.min(1, (strand.alpha * 0.74 + flow) * light);
            l.beginPath();
            l.moveTo(prev.sx, prev.sy);
            l.lineTo(p.sx, p.sy);
            l.stroke();
            // 柔光向树心偏移，照亮灯串下方的枝叶。
            if (i % 4 === 0 && light > 0.12) {
              const spill = m.treeUnit * (0.115 - t * 0.064);
              l.globalAlpha = light * strand.alpha * (0.16 + flow * 0.13) * (1 - t * 0.72);
              l.drawImage(glowGold, p.sx + (m.cx - p.sx) * 0.044 - spill / 2,
                p.sy - spill * 0.42, spill, spill);
            }
            if (flow > 0) {
              const halo = m.treeUnit * (0.018 + flow ** 8 * 0.033);
              l.globalAlpha = flow * light * (0.39 - t * 0.28);
              l.drawImage(glowGold, p.sx - halo / 2, p.sy - halo / 2, halo, halo);
            }
            if (i % 3 === 0) {
              const s = m.treeUnit * (0.011 + 0.006 * Math.sin(i * 8.1 + time * 1.2));
              l.globalAlpha = light * strand.alpha;
              l.drawImage(glowGold, p.sx - s / 2, p.sy - s / 2, s, s);
            }
          }
        }
        prev = p;
      }
    }

    for (const b of balls) {
      const show = garlandShow(reveal, b.t);
      if (show <= 0) continue;
      const p = strandPoint(strands[b.strand], b.t, time, sway);
      const flow = runner(strands[b.strand], b.t, time);
      const r = m.treeUnit * 0.0054 * b.size * p.persp * (1 + 0.38 * flow);
      const pulse = 0.86 + 0.14 * Math.sin(time * 2.1 + b.phase);
      const s = r * (10 + flow * 5);
      l.globalAlpha = (0.09 + p.depth * 0.68) * show * pulse;
      l.drawImage(b.gold ? glowGold : glowWhite, p.sx - s / 2, p.sy - s / 2, s, s);
      l.globalAlpha = (0.11 + 0.85 * p.depth) * show;
      l.fillStyle = b.gold ? glazeFrame.gold[p.slice] : glazeFrame.pearl[p.slice];
      l.beginPath();
      l.arc(p.sx, p.sy, r, 0, TAU);
      l.fill();
      l.globalAlpha = 0.78 * show * smoothstep(0.28, 0.66, p.depth);
      l.fillStyle = '#ffffff';
      l.beginPath();
      l.arc(p.sx - r * 0.3, p.sy - r * 0.32, r * 0.34, 0, TAU);
      l.fill();
    }
    l.restore();
  }

  function climbProgress(time) {
    return smoothstep(T.traceStart, T.traceEnd, time);
  }

  // ── 开场：光球沿锥形螺旋画线 ──
  function tracer(t) {
    const u = 0.085 + t * 0.915;
    const ang = VIEW.yaw + Math.PI / 2 + t * TAU * 4.25;
    const r = VIEW.R * Math.pow(1 - u, 0.96) * 1.1;
    return { u, x: Math.cos(ang) * r, z: Math.sin(ang) * r };
  }

  function drawTracer(time) {
    if (reduced) return;
    const fade = 1 - smoothstep(T.traceEnd + 0.25, TRACE_FADE, time);
    if (fade <= 0.01) return;
    const progress = climbProgress(time);
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';

    const steps = Math.ceil(progress * 480);
    for (let i = 0; i < steps; i += 1) {
      const t = i / 480;
      const along = Math.max(0, 1 - (progress - t) * 5);
      const q = tracer(t);
      const p = project(q.x, q.u, q.z);
      const s = m.treeUnit * (0.016 + along * 0.032) * p.persp;
      l.globalAlpha = fade * (0.06 + 0.39 * along * along) * (0.4 + 0.6 * p.depth) * (1 - t * 0.75);
      l.drawImage(glowGold, p.sx - s / 2, p.sy - s / 2, s, s);
    }

    l.fillStyle = '#ffe0fa';
    for (const s of sparkles) {
      if (s.t > progress) continue;
      const age = (progress - s.t) * (T.traceEnd - T.traceStart) + Math.max(0, time - T.traceEnd);
      const k = age / s.life;
      if (k >= 1) continue;
      const q = tracer(s.t);
      const p = project(q.x + s.ox + s.vx * age, q.u + s.oy + s.vy * age - 0.07 * age * age, q.z + s.oz);
      const tw = 0.6 + 0.4 * Math.sin(time * 9 + s.phase);
      l.globalAlpha = s.alpha * 0.88 * (1 - k) * fade * tw;
      const size = s.size * (m.treeUnit / 510);
      l.fillRect(p.sx, p.sy, size, size);
    }

    // 光球
    const orbIn = smoothstep(T.orbIn, T.orbIn + 0.46, time);
    if (time < 1.45) {
      for (let i = 0; i < 26; i++) {
        const progress = smoothstep(0, 0.64 + (i % 6) * 0.16, time);
        const phase = i * 2.4 + progress * 1.6;
        const radius = m.treeUnit * (0.18 + (i % 7) * 0.045) * (1 - progress);
        const x = m.cx + radius * Math.cos(phase);
        const y = lake.contactY + radius * (0.23 * Math.sin(phase) - 0.3);
        const size = m.treeUnit * 0.025;
        l.globalAlpha = 0.68 * (1 - progress ** 3);
        l.drawImage(glowGold, x - size / 2, y - size / 2, size, size);
      }
    }
    const center = { sx: m.cx, sy: lake.contactY };
    const q = tracer(progress);
    const hp = project(q.x, q.u, q.z);
    const tip = project(0, STAR_HEIGHT, 0);
    const blend = smoothstep(0.16, 1.12, time);
    const toStar = smoothstep(T.traceEnd - 0.22, T.traceEnd, time);
    const hx = center.sx + (hp.sx - center.sx) * blend;
    const hy = center.sy + (hp.sy - center.sy) * blend;
    const ox = hx + (tip.sx - hx) * toStar;
    const oy = hy + (tip.sy - hy) * toStar;
    const orbAlpha = orbIn * (1 - smoothstep(T.starAt, T.starAt + 0.22, time));
    if (orbAlpha > 0.01) {
      const rest = 1 - blend;
      const pulse = 0.94 + 0.06 * Math.sin(time * 3.2);
      const shrink = 1 - toStar * 0.22 - 0.48 * smoothstep(T.traceEnd, T.starAt, time);
      const s = m.treeUnit * (0.24 - 0.04 * rest) * pulse * shrink;
      l.globalAlpha = orbAlpha * (0.55 - 0.18 * rest);
      l.drawImage(glowGold, ox - s / 2, oy - s / 2, s, s);
      const core = m.treeUnit * (0.07 - 0.015 * rest) * shrink;
      l.globalAlpha = orbAlpha * 0.9;
      l.drawImage(glowWhite, ox - core / 2, oy - core / 2, core, core);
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

  function drawRipple(time) {
    if (reduced || time > 3.5) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const u = m.treeUnit;
    const y = lake.contactY;
    ctx.globalAlpha = smoothstep(0, 0.35, time) * (1 - smoothstep(1.2, 2.2, time)) * 0.6;
    ctx.drawImage(lake.gold, m.cx - u * 0.18, y - u * 0.022, u * 0.36, u * 0.05);
    for (let j = 0; j < 4; j++) {
      const age = (time + 0.13 - j * 0.29) / 2.5;
      if (age <= 0 || age >= 1) continue;
      const radius = u * 0.5 * (1 - (1 - age) ** 2);
      ctx.strokeStyle = '#ffd0ee';
      ctx.globalAlpha = 0.57 * (1 - age) ** 2;
      ctx.beginPath();
      ctx.ellipse(m.cx, y + age * 4, radius, radius * 0.112, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  function starLight(time) {
    if (reduced) return 0;
    const age = time - T.starAt;
    return smoothstep(0, 0.15, age) * (1 - smoothstep(0.15, 0.99, age));
  }

  function drawStarWave(time) {
    const age = time - T.starAt;
    if (reduced || age < 0 || age > 2) return;
    const p = project(0, STAR_HEIGHT, 0);
    p.sx += treeSway(time);
    const u = m.treeUnit;
    const f = clamp(age / 0.92, 0, 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (f < 1) {
      const r = u * 0.49 * (1 - (1 - f) ** 2);
      const wave = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, Math.max(1,r));
      wave.addColorStop(0, 'rgba(255,196,236,.12)');
      wave.addColorStop(0.55, 'rgba(255,196,236,0)');
      wave.addColorStop(0.84, 'rgba(255,216,178,.26)');
      wave.addColorStop(1, 'rgba(255,214,236,0)');
      ctx.globalAlpha = (1 - f) ** 2 * 0.64;
      ctx.fillStyle = wave;
      ctx.fillRect(p.sx-r,p.sy-r,2*r,2*r);
    }
    // 从星心向四周迸射，受阻力减速后坠落。
    for (let i = 0; i < 104; i++) {
      const s = sparkles[i];
      const travel = (1 - Math.exp(-age * 2.4)) * u * (0.045 + 0.19 * s.t);
      const x = p.sx + Math.cos(s.phase) * travel;
      const y = p.sy + Math.sin(s.phase) * travel + u * 0.18 * age * age;
      const size = s.size * u * 0.009;
      ctx.globalAlpha = s.alpha * (1 - smoothstep(0.24, s.life, age)) * 0.92;
      ctx.drawImage(glowGold, x - size / 2, y - size / 2, size, size);
    }
    ctx.restore();
  }

  function drawStar(time) {
    const alpha = reduced ? 1 : smoothstep(T.starAt, T.starAt + 0.16, time);
    if (alpha <= 0.01) return;
    const p = project(0, STAR_HEIGHT, 0);
    const outer = clamp(m.treeUnit * 0.03, 8, 22);
    const born = Math.max(0, time - T.starAt);
    const burst = reduced ? 1 : 1 + 0.64 * Math.exp(-Math.pow((born - 0.17) / 0.24, 2));
    const pulse = 0.92 + 0.08 * Math.sin(time * 2.2);
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    l.translate(p.sx + treeSway(time), p.sy);

    const halo = outer * 8.5 * burst;
    l.globalAlpha = alpha * 0.46;
    l.drawImage(glowGold, -halo / 2, -halo / 2, halo, halo);

    l.save();
    // 星体极慢自转并轻微摇晃；各道星芒错相呼吸。
    l.rotate(-0.05 + (reduced ? 0 : born * 0.06 + 0.05 * Math.sin(time * 0.61)));
    for (let i = 0; i < 8; i += 1) {
      l.rotate(Math.PI / 4);
      const breathe = reduced ? 1 : 0.84 + 0.16 * Math.sin(time * (1.25 + (i % 4) * 0.22) + i * 1.9);
      const len = (i % 2 === 0 ? outer * 2.9 : outer * 6.3) * burst * pulse * breathe;
      const ray = l.createLinearGradient(0, 0, len, 0);
      ray.addColorStop(0, 'rgba(255,251,244,0.95)');
      ray.addColorStop(0.35, 'rgba(255,214,164,0.42)');
      ray.addColorStop(1, 'rgba(255,168,224,0)');
      l.strokeStyle = ray;
      l.lineWidth = i % 2 === 0 ? 0.75 : 1;
      l.globalAlpha = alpha * 0.85;
      l.beginPath();
      l.moveTo(outer * 0.74, 0);
      l.lineTo(len, 0);
      l.stroke();
    }

    l.restore();
    l.globalAlpha = alpha;
    l.fillStyle = '#ffe7a6';
    starPath(outer, outer * 0.43);
    l.fill();
    l.restore();
  }

  // ── 远处的烟花：牡丹的碎金、菊花的垂丝 ──
  const FIREWORK_SPOTS = [
    [0.76, 0.2, 1], [0.82, 0.24, 1.1], [0.71, 0.15, 0.74],
    [0.78, 0.18, 0.94], [0.86, 0.22, 0.82], [0.69, 0.25, 0.88],
  ];
  const FIREWORK_GAPS = [3.9, 2.35, 4.6, 2.05, 3.35, 5.2, 2.5, 3.7, 2.1, 4.4];
  let nextFirework = T.fireworkStart;

  function placeFirework(f) {
    // 竖屏把花心放在顶星的右上方，按剩余天际线限制外缘。
    const [u, v, size] = f.spot;
    if (f.manual) {
      f.x = u * m.w;
      f.y = v * m.h;
      f.radius = Math.min(m.w, m.h) * 0.135 * size;
      f.metrics = m;
      return;
    }
    const narrow = clamp(1 - m.w / m.h, 0, 0.6);
    f.x = m.w * Math.max(u, 0.71 + narrow * 0.1);
    if (m.portrait > 0.4 && f.left) f.x = m.w - f.x;
    f.y = m.h * (v - 0.08 * narrow);
    f.radius = Math.min(
      Math.min(m.h, m.w) * 0.142 * size,
      (Math.min(f.x, m.w - f.x) - m.w * 0.03) * 0.92, Math.abs(f.x - m.cx) * 0.66, f.y * 0.92
    );
    f.metrics = m;
  }

  function spawnFirework(spot, index, start, manual = false) {
    const rand = mulberry32(9000 + index * 131);
    const chrys = index % 2 === 1;
    const tint = oklabToRgb(...waveColor(start, 0.5, 0));
    // 更多取用当前树色，再与珠白、香槟、粉金混合，让烟花跟着整棵树换色。
    const palette = [[255, 247, 236], [255, 206, 150], [255, 142, 214]].map((rgb) => {
      const color = rgb.map((c, i) => Math.round(c * 0.74 + tint[i] * 0.26));
      return `rgb(${color.join(',')})`;
    });
    const glow = tint.map((c) => Math.round(c + (255 - c) * 0.52));
    const particles = [];
    function spark(angle, reach, trail) {
      const life = (chrys ? 2.15 : 1.85) + rand() * 0.85 - (trail ? 0 : rand() * 0.5);
      particles.push({
        x: 0, y: 0, life, maxLife: life, trail,
        dx: Math.cos(angle) * reach, dy: Math.sin(angle) * reach,
        drag: 1.55 + rand() * 0.72, fall: 0.18 + rand() * 0.18,
        color: palette[Math.floor(rand() * palette.length)],
        phase: rand() * TAU, width: (trail ? 1.1 : 0.6) + rand() * 0.65,
      });
    }

    // 主花瓣的亮点后面散落几粒速度略慢的火星，内层用短程散点填满。
    const rays = chrys ? 29 : 42;
    for (let i = 0; i < rays; i += 1) {
      const angle = (i + rand() * 0.95) * TAU / rays;
      const reach = 0.61 + rand() * 0.43;
      spark(angle, reach, (chrys ? 0.74 : 0.27) + rand() * 0.28);
      for (let k = 0; k < 2; k += 1) {
        spark(angle + (rand() - 0.5) * 0.13, reach * (0.65 + 0.37 * rand()), 0);
      }
    }
    for (let i = 0; i < (chrys ? 32 : 58); i += 1) {
      spark(rand() * TAU, 0.66 * Math.sqrt(rand()), 0);
    }
    const flower = {
      spot, index, start, manual, age: state.time - start, particles, glow,
      left: index % 2 === 1, reflection: palette[1],
    };
    placeFirework(flower);
    fireworks.push(flower);
  }

  // 带空气阻力的抛物运动。直接按经过的秒数取样，拖尾不会随帧率变长或变短。
  function sparkPosition(f, p, t, out) {
    const progress = 1 - Math.exp(-p.drag * t);
    out.x = f.x + f.radius * p.dx * progress;
    out.y = f.y + f.radius * (p.dy * progress + p.fall * (t - progress / p.drag));
  }

  function updateFireworks() {
    while (!reduced && state.time + ROCKET_TIME >= nextFirework) {
      const i = state.fireworkIndex++;
      spawnFirework(FIREWORK_SPOTS[i % FIREWORK_SPOTS.length], i, nextFirework);
      nextFirework += FIREWORK_GAPS[i % FIREWORK_GAPS.length];
    }
    for (let i = fireworks.length - 1; i >= 0; i -= 1) {
      const f = fireworks[i];
      const age = state.time - f.start;
      if (f.age < 0 && age >= 0) distantBoom();
      f.age = age;
      for (const p of f.particles) p.life = p.maxLife - f.age;
      if (f.particles.every((p) => p.life <= 0)) fireworks.splice(i, 1);
    }
  }

  function drawRocket(f, scale) {
    const elapsed = ROCKET_TIME + f.age;
    // 发射点藏在远岸后，越接近顶点越慢，最后停留约 0.1 秒。
    for (let i = 34; i >= 0; i--) {
      const t = elapsed - i * 0.012;
      if (t < 0) continue;
      const k = Math.max(0, 1 - t / (ROCKET_TIME - 0.1));
      const x = f.x - k * f.radius * 0.27 + Math.sin(i * 4.17) * i * scale * 0.15;
      const y = f.y + (m.horizon - f.y) * k * k + i * scale * 0.42;
      const size = (i === 0 ? 19 : 5.5) * scale;
      ctx.globalAlpha = (1 - i / 34) ** 2 * (i === 0 ? 1 : 0.59);
      ctx.drawImage(glowGold, x - size / 2, y - size / 2, size, size);
    }
  }

  // 手动烟花：点击处先收束成一点亮核与光环，随后原地绽放。
  function drawFuse(f, scale) {
    const p = clamp(1 + f.age / MANUAL_FUSE, 0, 1);
    const e = p * p;
    const r = f.radius;
    const halo = r * (0.14 + 0.24 * e) * scale;
    ctx.globalAlpha = 0.38 + 0.52 * e;
    ctx.drawImage(glowGold, f.x - halo / 2, f.y - halo / 2, halo, halo);
    const core = Math.max(5, (4 + 9 * e) * scale);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(glowWhite, f.x - core / 2, f.y - core / 2, core, core);
    if (p < 0.98) {
      ctx.globalAlpha = 0.42 * (1 - e);
      ctx.strokeStyle = '#ffdff7';
      ctx.lineWidth = 1.15 * scale;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r * (0.04 + 0.34 * e), 0, TAU);
      ctx.stroke();
    }
  }

  function drawFireworks() {
    if (!fireworks.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const tail = {}, mid = {};
    for (const f of fireworks) {
      if (f.metrics !== m) placeFirework(f);
      const scale = clamp(f.radius / 90, 0.86, 1.35);
      if (f.age < 0) {
        if (f.manual) drawFuse(f, scale);
        else drawRocket(f, scale);
        continue;
      }
      const light = 1 - smoothstep(0, 1.25, f.age);
      if (light > 0) {
        const size = f.radius * (0.24 + f.age * 0.48);
        const haze = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, size);
        haze.addColorStop(0, `rgba(${f.glow[0]},${f.glow[1]},${f.glow[2]},0.56)`);
        haze.addColorStop(0.35, `rgba(${f.glow[0]},${f.glow[1]},${f.glow[2]},0.2)`);
        haze.addColorStop(1, `rgba(${f.glow[0]},${f.glow[1]},${f.glow[2]},0)`);
        ctx.globalAlpha = light;
        ctx.fillStyle = haze;
        ctx.fillRect(f.x - size, f.y - size, size * 2, size * 2);
      }
      for (const p of f.particles) {
        if (p.life <= 0) continue;
        sparkPosition(f, p, f.age, p);
        const fade = smoothstep(0, 0.71, p.life / p.maxLife);
        const twinkle = 0.72 + 0.28 * Math.sin(f.age * 13 + p.phase);
        if (p.trail && f.age > 0.85) {
          const glint = Math.max(0, Math.cos(f.age * 18 + p.phase)) ** 8;
          ctx.globalAlpha = glint * fade * 0.8;
          const w = 12 * scale;
          ctx.drawImage(glowGold, p.x - w / 2, p.y - w / 2, w, w);
        }
        const size = p.width * scale;
        if (p.trail) {
          const length = Math.min(f.age * 0.9, p.trail);
          sparkPosition(f, p, f.age - length, tail);
          sparkPosition(f, p, f.age - length * 0.5, mid);
          // 让二次曲线经过真实轨迹的中点，尤其保留火星到达最高点时的转折。
          const grad = ctx.createLinearGradient(tail.x, tail.y, p.x, p.y);
          grad.addColorStop(0, 'rgba(255,168,222,0)');
          grad.addColorStop(1, p.color);
          ctx.strokeStyle = grad;
          ctx.globalAlpha = 0.86 * fade;
          ctx.lineWidth = size * 0.68;
          ctx.beginPath();
          ctx.moveTo(tail.x, tail.y);
          ctx.quadraticCurveTo(
            2 * mid.x - (tail.x + p.x) * 0.5, 2 * mid.y - (tail.y + p.y) * 0.5,
            p.x, p.y
          );
          ctx.stroke();
          ctx.globalAlpha = 0.45 * fade * twinkle;
          ctx.drawImage(glowGold, p.x - size * 3, p.y - size * 3, size * 6, size * 6);
        }
        ctx.fillStyle = p.color;
        ctx.globalAlpha = fade * twinkle;
        ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
      }
    }
    ctx.restore();
  }

  // ── 合成：粒子层 + 两级降采样辉光 ──
  function composite() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(layer, m.inset, 0, m.strip, m.h);

    bctxA.clearRect(0, 0, bloomA.width, bloomA.height);
    bctxA.drawImage(layer, 0, 0, bloomA.width, bloomA.height);
    bctxB.clearRect(0, 0, bloomB.width, bloomB.height);
    bctxB.drawImage(bloomA, 0, 0, bloomB.width, bloomB.height);

    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.42;
    ctx.drawImage(bloomA, m.inset, 0, m.strip, m.h);
    ctx.globalAlpha = 0.36;
    ctx.drawImage(bloomB, m.inset, 0, m.strip, m.h);
    ctx.restore();
  }

  // 从前缘往下倒序采样树冠。波峰反光，波谷留暗，让远离树根的倒影逐渐碎开。
  function drawTreeReflection(time) {
    const reveal = reduced ? 1 : smoothstep(1.6, 4.4, time);
    if (reveal <= 0.02) return;
    if (reduced) time = 0;
    const { contactY, reflectionH } = lake;
    const span = contactY - project(0, STAR_HEIGHT, 0).sy;
    const strips = clamp(Math.round(reflectionH * 0.67), 32, 156);
    const ratio = bloomA.height / m.h;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < strips; i += 1) {
      const t = i / strips;
      const swell = Math.sin(i * 0.44 - time * 1.35);
      const wave = Math.sin(i * 2.18 + swell * 2 + time * 0.7);
      const dx = (swell + wave) * (2 + t * 19);
      const sy = contactY - span * t + wave * (2 + t * 16);
      const dy = contactY + reflectionH * t;
      const dh = reflectionH / strips;
      ctx.globalAlpha = reveal * (1 - t) ** 2 * (0.59 + 0.37 * wave);
      ctx.drawImage(bloomA, 0, sy * ratio, bloomA.width, 1,
        m.inset + dx, dy, m.strip, dh * (1 - t * 0.6));
    }
    ctx.translate(m.pan, m.treeBaseY - m.baseY);
    drawRipples(lake.warm, lake.gold, time, reveal);
    drawRipples(lake.warm, glazeFrame.tint, time, reveal * 0.54);
    const star = reduced ? 1 : smoothstep(T.starAt + 0.35, T.starAt + 0.95, time);
    if (star > 0) {
      for (let i = 0; i < 21; i++) {
        const t = i / 21;
        const wave = Math.sin(time * 1.55 + i * 5.4);
        const width = m.treeUnit * (0.026 + 0.067 * t) * (1 + wave * 0.62);
        const x = m.w / 2 + Math.sin(i * 4.8 + wave) * width * 0.44;
        ctx.globalAlpha = star * (0.24 + wave * 0.16) * (1 - t) ** 2;
        ctx.drawImage(lake.gold, x - width / 2, contactY + reflectionH * t, width, 2 + t);
      }
    }
    ctx.restore();
  }

  function draw(time) {
    if (!m) return;
    moveCamera(time);
    updateCodeScroll(time);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx.setTransform(dpr, 0, 0, dpr, -m.inset * dpr, 0);
    lctx.clearRect(m.inset, 0, m.strip, m.h);

    drawSky(time);
    drawFireworks();
    const flash = starLight(time - 0.16);
    if (flash) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = flash * 0.31;
      ctx.drawImage(glowGold, m.cx - m.treeUnit, m.horizon - 0.79 * m.treeHeight,
        2 * m.treeUnit, 1.25 * m.treeHeight);
      ctx.restore();
    }
    drawWater(time);
    drawLakeMist(time);
    drawRipple(time);
    drawBaseGlow(time, reduced ? 1 : smoothstep(3.5, 7.0, time) + starLight(time - 0.48) * 1.15);

    drawTreeHaze(time);
    drawTree(time);
    drawGarland(time);
    drawTracer(time);
    if (!reduced && time > T.starAt - 0.36 && time < T.starAt + 0.23) {
      const dim = smoothstep(T.starAt - 0.36, T.starAt, time) * (1 - smoothstep(T.starAt, T.starAt + 0.23, time));
      ctx.fillStyle = `rgba(10,4,34,${dim * 0.32})`;
      ctx.fillRect(0, 0, m.w, m.h);
    }
    drawStarWave(time);
    drawStar(time);
    drawWish(time - wishAt);
    composite();
    drawTreeReflection(time);
    if (!snapshot) updateText(time);
    drawSnow(time);
    // 开场由夜色淡入；重播时的切断由幕布遮住。
    if (!reduced && !snapshot && time < 0.45) {
      ctx.save();
      ctx.fillStyle = `rgba(8,3,26,${(1 - smoothstep(0, 0.45, time)).toFixed(3)})`;
      ctx.fillRect(0, 0, m.w, m.h);
      ctx.restore();
    }
  }

  // ── 左侧代码层 ──
  // 从实际绘制函数取片段，让左栏跟着场景代码一起更新。
  const CODE_LINES = [
    tracer, climbProgress, starPath, strandPoint, garlandShow, updateText,
    sparkPosition, waveColor, drawWish, draw, drawSnow, drawSky,
  ].map((fn) => fn.toString().replace(/\n  /g, '\n')).join('\n\n').split('\n');

  function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function highlight(line) {
    const idx = line.indexOf('//');
    const code = idx >= 0 ? line.slice(0, idx) : line;
    const comment = idx >= 0 ? line.slice(idx) : '';
    // 单次扫描，避免再给字符串内容里的数字和关键词着色。
    const tokens = /('[^']*')|\b(const|let|function|return|for|if|new|else|of)\b|\b([A-Za-z_]\w*)(?=\()|\b(\d+(?:\.\d+)?)\b/g;
    let out = escapeHtml(code).replace(tokens, (word, str, kw, fn) => {
      const cls = str ? 'str' : kw ? 'kw' : fn ? 'fn' : 'num';
      return `<span class="${cls}">${word}</span>`;
    });
    if (comment) out += `<span class="cm">${escapeHtml(comment)}</span>`;
    return out || '&nbsp;';
  }

  let codeReel = null;

  function initCodePanel() {
    const pre = document.getElementById('codeLines');
    if (!pre) return;
    pre.innerHTML = CODE_LINES.map((line, i) =>
      `<span><span class="ln">${String(i + 1).padStart(2, '0')}</span>  ${highlight(line)}</span>`
    ).join('\n');
    codeReel = { el: pre, current: null };
  }

  function updateCodeScroll(time) {
    if (!codeReel || reduced) return;
    const name = time - wishAt < 3 ? 'drawWish'
      : fireworks.some(f => f.age >= -0.55 && f.age < 0.9) ? 'sparkPosition'
      : time < T.traceStart ? 'tracer' : time < T.starAt - 0.32 ? 'climbProgress'
      : time < T.garlandStart ? 'starPath' : time < T.textStart ? 'strandPoint'
      : time < T.textEnd ? 'updateText' : 'waveColor';
    if (codeReel.current === name) return;
    const { el } = codeReel;
    codeReel.current = name;
    el.querySelector('.active')?.classList.remove('active');
    const index = CODE_LINES.findIndex(line => line.startsWith(`function ${name}(`));
    el.children[index].classList.add('active');
    const height = parseFloat(getComputedStyle(el).lineHeight);
    el.style.transform = `translateY(-${Math.max(0, index - 6) * height}px)`;
  }

  const pen = document.getElementById('pen');
  const greeting = document.getElementById('greeting');

  function updateText(time) {
    document.body.classList.toggle('signed', reduced || time >= T.textEnd);
    if (!reduced && time < T.textStart) return;
    if (reduced || time >= T.textEnd) {
      if (greeting.hasAttribute('mask')) greeting.removeAttribute('mask');
      return;
    }
    const progress = (time - T.textStart) / (T.textEnd - T.textStart);
    const ink = 0.6 * progress + 0.4 * smoothstep(0, 1, progress);
    pen.setAttribute('stroke-dashoffset', 1 - ink);
  }

  function drawWish(age) {
    if (age < 0 || age > 3.2) return;
    const star = project(0, STAR_HEIGHT, 0);
    star.sx += treeSway(state.time);
    const u = m.treeUnit;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const pulse = smoothstep(0, 0.62, age) * (1 - smoothstep(0.62, 1.7, age));
    const halo = u * (0.18 + 0.53 * pulse);
    ctx.globalAlpha = pulse * 0.68;
    ctx.drawImage(glowGold, star.sx - halo / 2, star.sy - halo / 2, halo, halo);
    if (!reduced) {
      if (age > 0.62) drawStarWave(T.starAt + age - 0.62);
      for (let i = 0; i < 115; i++) {
        const s = sparkles[i];
        const gather = 1 - smoothstep(0, 0.48 + s.t * 0.23, age);
        const drift = Math.max(0, age - 0.62);
        const x = star.sx + u * Math.cos(s.phase + gather) * (gather * s.t * 0.45 + drift * 0.19);
        const y = star.sy + m.treeHeight * (s.t * gather - drift * (0.03 + s.t * 0.17));
        const size = u * 0.014 * s.size;
        ctx.globalAlpha = smoothstep(0, 0.25, age) * (1 - smoothstep(0.72, 2.6, age)) * s.alpha;
        ctx.drawImage(glowGold, x - size / 2, y - size / 2, size, size);
      }
      const t = clamp((age - 1.08) / 1.65, 0, 1);
      const x = m.w * (0.19 + t * 0.67);
      const y = m.h * (0.015 + t * t * 0.21);
      const trail = ctx.createLinearGradient(x - u * 0.32, y - u * 0.1, x, y);
      trail.addColorStop(0, 'transparent');
      trail.addColorStop(1, '#ffe6fa');
      ctx.globalAlpha = Math.sin(t * Math.PI);
      ctx.strokeStyle = trail;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x - u * 0.32, y - u * 0.1);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.drawImage(glowGold, x - 16, y - 16, 32, 32);
    }
    ctx.restore();
  }

  const player = document.getElementById('player');
  const score = document.getElementById('score');
  const sound = document.getElementById('sound');
  const play = document.getElementById('play');
  let audioContext, hideTimer, hintTimer;
  let audible = false;

  const voices = new Set();
  let noise;

  function createSoundscape() {
    audioContext = new AudioContext();
    const rate = audioContext.sampleRate;
    noise = audioContext.createBuffer(1, rate * 5, rate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    // 滤过的风声保持在配乐下方，缓慢改变明暗。
    const wind = audioContext.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    const filter = audioContext.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 490;
    const breeze = audioContext.createOscillator();
    const range = audioContext.createGain();
    breeze.frequency.value = 0.085;
    range.gain.value = 175;
    breeze.connect(range).connect(filter.frequency);
    const volume = audioContext.createGain();
    volume.gain.value = 0.036;
    wind.connect(filter).connect(volume).connect(audioContext.destination);
    breeze.start();
    wind.start();
  }

  function playVoice(source, start, duration) {
    voices.add(source);
    source.onended = () => voices.delete(source);
    source.start(start);
    source.stop(start + duration);
  }

  function distantBoom() {
    if (!audible || !audioContext || paused || document.hidden) return;
    const start = audioContext.currentTime + 0.12;
    const burst = audioContext.createBufferSource();
    burst.buffer = noise;
    const filter = audioContext.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(700, start);
    filter.frequency.exponentialRampToValueAtTime(95, start + 0.55);
    const gain = audioContext.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.42, start + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 1.1);
    burst.connect(filter).connect(gain).connect(audioContext.destination);
    playVoice(burst, start, 1.12);
  }

  function chime(notes, level = 0.048) {
    if (!audible || !audioContext || paused || document.hidden) return;
    notes.forEach((hz, i) => {
      const start = audioContext.currentTime + i * 0.12;
      const tone = audioContext.createOscillator();
      const gain = audioContext.createGain();
      tone.frequency.value = hz;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.2);
      tone.connect(gain).connect(audioContext.destination);
      playVoice(tone, start, 1.21);
    });
  }

  function hint(text) {
    const el = document.getElementById('hint');
    clearTimeout(hintTimer);
    el.textContent = text;
    hintTimer = setTimeout(() => { el.textContent = ''; }, 3000);
  }

  function showPlayer() {
    clearTimeout(hideTimer);
    player.classList.remove('idle');
    if (!paused) hideTimer = setTimeout(() => player.classList.add('idle'), 2600);
  }

  function toggleButton(button, on) {
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', String(on));
  }

  function syncSound() {
    if (!audible || paused || document.hidden) {
      score.pause();
      audioContext?.suspend();
      return;
    }
    audioContext?.resume();
    score.play().catch(error => {
      if (error.name === 'AbortError') return;
      audible = false;
      toggleButton(sound, false);
      audioContext?.suspend();
      hint('音乐未能播放，请再次点击声音按钮');
    });
  }

  function setPaused(value) {
    paused = value;
    last = 0;
    play.classList.toggle('on', paused);
    play.setAttribute('aria-label', paused ? '继续' : '暂停');
    document.body.classList.toggle('paused', paused);
    showPlayer();
    syncSound();
  }

  function resetScene() {
    state.time = state.fireworkIndex = launches = 0;
    wishAt = launchAt = -Infinity;
    input.spin = input.velocity = input.strength = 0;
    input.drag = null;
    input.near = false;
    fireworks.length = 0;
    nextFirework = T.fireworkStart;
    pen.setAttribute('stroke-dashoffset', '1');
    greeting.setAttribute('mask', 'url(#scriptMask)');
    for (const voice of voices) voice.stop();
    score.currentTime = 0;
    hint('');
    setPaused(false);
  }

  function replay() {
    if (replaying) return;
    const curtain = document.getElementById('curtain');
    if (reduced || !curtain) {
      resetScene();
      return;
    }
    replaying = true;
    curtain.classList.add('on');
    setTimeout(() => {
      resetScene();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        curtain.classList.remove('on');
        replaying = false;
      }));
    }, 280);
  }

  function activateScene(x, y) {
    if (paused || replaying) return;
    const star = project(0, STAR_HEIGHT, 0);
    star.sx += treeSway(state.time);
    if ((reduced || state.time >= T.starAt) && Math.hypot(star.sx - x, star.sy - y) < Math.max(32, m.treeUnit * 0.08)) {
      if (state.time - wishAt < 5) return;
      wishAt = state.time;
      chime([784, 988, 1175, 1568, 1976]);
    } else if (y < m.horizon && state.time - launchAt > 0.48) {
      launchAt = state.time;
      spawnFirework([x / m.w, y / m.h, 0.76 + (launches % 3) * 0.12],
        5000 + launches++, state.time + MANUAL_FUSE, true);
    }
  }

  function initGestures() {
    canvas.addEventListener('pointerdown', e => {
      hint('');
      if (!e.isPrimary || e.button !== 0 || paused) return;
      canvas.setPointerCapture(e.pointerId);
      input.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, time: e.timeStamp, moved: false };
      input.velocity = 0;
    });
    canvas.addEventListener('pointermove', e => {
      if (!e.isPrimary || paused) return;
      input.x = e.clientX;
      input.y = e.clientY;
      input.near = true;
      const d = input.drag;
      if (!d || d.id !== e.pointerId) return;
      if (!d.moved && Math.hypot(input.x - d.x, input.y - d.y) < 7) return;
      d.moved = true;
      const delta = (d.lastX - input.x) * 3.6 / m.treeUnit;
      input.spin += delta;
      input.velocity = reduced ? 0 : clamp(delta * 1000 / Math.max(8, e.timeStamp - d.time), -3, 3);
      d.lastX = input.x;
      d.time = e.timeStamp;
    });
    canvas.addEventListener('pointerup', e => {
      const d = input.drag;
      if (!d || d.id !== e.pointerId) return;
      input.drag = null;
      if (e.timeStamp - d.time > 100) input.velocity = 0;
      if (e.pointerType !== 'mouse') input.near = false;
      if (!d.moved) activateScene(e.clientX, e.clientY);
    });
    canvas.addEventListener('lostpointercapture', e => {
      if (input.drag?.id === e.pointerId) {
        input.drag = null;
        input.near = false;
      }
    });
    canvas.addEventListener('pointerleave', () => { input.near = false; });
  }

  function initPlayer() {
    const clean = document.getElementById('clean');
    const full = document.getElementById('full');
    play.onclick = () => setPaused(!paused);
    document.getElementById('replay').onclick = replay;
    sound.onclick = () => {
      audible = !audible;
      if (audible && window.AudioContext && !audioContext) createSoundscape();
      if (!audible) for (const voice of voices) voice.stop();
      toggleButton(sound, audible);
      syncSound();
    };
    clean.onclick = () => {
      hint('');
      toggleButton(clean, document.body.classList.toggle('clean'));
    };
    full.hidden = !document.fullscreenEnabled;
    full.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch { hint('当前浏览器不支持全屏'); }
    };
    document.addEventListener('fullscreenchange', () => toggleButton(full, !!document.fullscreenElement));
    document.addEventListener('visibilitychange', syncSound);
    document.addEventListener('pointermove', e => {
      if (!player.contains(e.target)) showPlayer();
    });
    document.addEventListener('pointerdown', showPlayer);
    player.addEventListener('pointerenter', () => clearTimeout(hideTimer));
    player.addEventListener('pointerleave', showPlayer);
    player.addEventListener('click', e => {
      if (e.detail) e.target.closest('button')?.blur();
    });
    document.addEventListener('keydown', e => {
      if (document.querySelector('dialog[open]') || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === ' ' && e.target.closest('button')) return;
      const key = e.key.toLowerCase();
      const id = { ' ': 'play', r: 'replay', g: 'compose', m: 'sound', c: 'clean', f: 'full' }[key];
      if (!id) return;
      e.preventDefault();
      showPlayer();
      document.getElementById(id).click();
    });
    initGestures();
    showPlayer();
  }

  // ── 主循环 ──
  function update(dt) {
    const previous = state.time;
    state.time += reduced ? dt * 0.25 : dt;
    if (previous < T.traceStart && state.time >= T.traceStart && !reduced) chime([392, 587, 784], 0.022);
    if (previous < T.garlandStart && state.time >= T.garlandStart && !reduced) chime([1568, 1976, 2349], 0.015);
    if (previous < T.starAt && state.time >= T.starAt && !reduced) chime([1046, 1568, 2093]);
    if (previous < T.textEnd && state.time >= T.textEnd && !reduced && !document.body.classList.contains('clean')) hint('轻点天空放烟花 · 拖动圣诞树 · 点星许愿');
    if (!input.drag) {
      input.spin += input.velocity * dt;
      input.velocity *= Math.exp(-3.4 * dt);
    }
    input.strength += (Number(input.near && !reduced) - input.strength) * (1 - Math.exp(-10 * dt));
    updateGlaze(state.time);
    updateFireworks();

    adjustQuality(dt);
  }

  function adjustQuality(dt) {
    if (dt <= 0) return;
    quality.acc += dt;
    quality.frames += 1;
    if (quality.acc < 1) return;
    // 按秒采样，快速降档、连续三秒流畅才恢复。高刷设备目标上限为 60fps。
    const avg = quality.acc / quality.frames;
    quality.interval = Math.min(quality.interval, Math.max(1 / 144, avg));
    const budget = Math.max(1 / 60, 1.08 * quality.interval);
    if (avg > budget * 1.38) {
      quality.stride = Math.min(3, quality.stride + 1);
      quality.stable = 0;
    } else if (avg < budget * 1.12 && quality.stride > 1) {
      quality.stable += 1;
      if (quality.stable >= 3) {
        quality.stride -= 1;
        quality.stable = 0;
      }
    } else {
      quality.stable = 0;
    }
    quality.acc = 0;
    quality.frames = 0;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!last) last = now;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (document.hidden || paused) return;
    update(dt);
    draw(state.time);
  }

  const SEEK = Number(new URLSearchParams(location.search).get('t'));

  function init() {
    glow = makeGlow();
    glowWhite = makeLightGlow();
    glowGold = makeLightGlow(true);
    // 导出用独立画布重建场景，不改变播放中的尺寸、画质和交互状态。
    if (snapshot) {
      resize(snapshot.width / 2, snapshot.height / 2, 2);
      state.time = snapshot.time;
      input.spin = snapshot.spin;
      wishAt = snapshot.wish;
      updateGlaze(state.time);
      for (const f of snapshot.flowers) spawnFirework(f.spot, f.index, f.start, f.manual);
      nextFirework = Infinity;
      updateFireworks();
      draw(state.time);
      return;
    }
    initCodePanel();
    resize();
    // 烟花按绝对时间采样。定格预览时仅计算可能还亮着的几朵。
    if (Number.isFinite(SEEK) && SEEK > 0 && SEEK < Number.MAX_SAFE_INTEGER) {
      player.hidden = true;
      const period = FIREWORK_GAPS.reduce((sum, gap) => sum + gap, 0);
      const cycles = Math.max(0, Math.floor((SEEK - T.fireworkStart - 3) / period));
      nextFirework += cycles * period;
      state.fireworkIndex = cycles * FIREWORK_GAPS.length;
      state.time = SEEK;
      updateGlaze(SEEK);
      updateFireworks();
      draw(SEEK);
      window.addEventListener('resize', () => { resize(); draw(SEEK); });
      return;
    }
    initPlayer();
    initCards(() => {
      const resume = !paused;
      setPaused(true);
      const early = !reduced && state.time < T.textEnd;
      const frame = {
        time: early ? 14 : state.time,
        wish: wishAt, spin: input.spin,
        flowers: early ? [{ spot: FIREWORK_SPOTS[1], index: 1, start: 12.9 }] : fireworks.slice(),
      };
      return {
        render: (target, width, height) => christmasScene(target, { ...frame, width, height }),
        finish: () => { if (resume) setPaused(false); },
      };
    });
    window.addEventListener('resize', () => {
      resize();
      if (paused) draw(state.time);
    });
    requestAnimationFrame(frame);
  }

  init();
})();
