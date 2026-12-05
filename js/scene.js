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
    discStart: 2.9,
    condStart: 3.12,
    garlandStart: 5.8,
    garlandEnd: 7.6,
    starAt: 7.9,
    textStart: 8.6,
    textStep: 0.13,
    fireworkStart: 8.9,
  };
  const COND_DUR = 1.15;
  const TRACE_FADE = 4.9;

  // ── 固定机位：略俯视 + 偏转，让树有立体感 ──
  const VIEW = { yaw: 0.42, pitch: 0.17, focal: 3.2, R: 0.46, centerY: 0.5 };
  const TREE_COLORS = ['#5EEAD4', '#67E8F9', '#A78BFA', '#C4B5FD', '#F0ABFC', '#E0F2FE', '#FFFFFF'];
  const TIERS = 12;

  const state = { time: 0, fireworkIndex: 0 };
  const fireworks = [];
  const quality = { stride: 1, acc: 0, frames: 0 };
  let dpr = 1;
  let m = null;
  let glow = null;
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
      // 沿树高由青绿过渡到冰蓝、紫、粉；白色作为高光点缀
      const cv = rand();
      P.ci[i] = cv > 0.86 ? 6 : clamp(Math.floor(u * 6 + (cv - 0.5) * 1.4), 0, 5);

      // 收拢前仍是同一朝向的锥，只略宽、略矮，避免铺成贴着水面的实心圆盘。
      P.dR[i] = P.tr[i] * (1.14 + rand() * 0.28) + 0.008;
      P.dY[i] = P.u[i] * (0.74 + rand() * 0.12);
      P.dTh[i] = (rand() - 0.5) * 0.22;
      P.delay[i] = P.u[i] * 0.28 + rand() * 0.1;
    }

    const groups = Array.from({ length: TREE_COLORS.length }, () => []);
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
        ci: clamp(Math.floor(st * TREE_COLORS.length), 0, TREE_COLORS.length - 1),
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
          x: ((i + (rand() - 0.5) * 0.7) / count) * m.w,
          h: m.h * (0.09 + rand() * (0.13 - layerIdx * 0.026)),
          w: m.w * (0.016 + rand() * 0.018),
          layer: layerIdx,
          tiers: 4 + Math.floor(rand() * 3),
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

  function pinePath(x, baseY, w, h, tiers) {
    ctx.beginPath();
    ctx.moveTo(x, baseY - h);
    for (let k = 1; k <= tiers; k += 1) {
      const f = k / tiers;
      const half = w * (0.22 + 0.78 * f);
      const y = baseY - h + h * f;
      ctx.lineTo(x - half * 0.62, y - h * 0.045);
      ctx.lineTo(x - half, y);
    }
    ctx.lineTo(x + w, baseY);
    for (let k = tiers; k >= 1; k -= 1) {
      const f = k / tiers;
      const half = w * (0.22 + 0.78 * f);
      const y = baseY - h + h * f;
      ctx.lineTo(x + half, y);
      ctx.lineTo(x + half * 0.62, y - h * 0.045);
    }
    ctx.closePath();
  }

  function drawForest() {
    ctx.save();
    const fills = ['#061523', '#040f1b', '#030a13'];
    for (let layerIdx = 0; layerIdx < 3; layerIdx += 1) {
      const baseY = m.horizon + layerIdx * m.h * 0.014;
      ctx.fillStyle = fills[layerIdx];
      for (const t of forest) {
        if (t.layer !== layerIdx) continue;
        pinePath(t.x, baseY, t.w, t.h, t.tiers);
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
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, `rgba(224, 238, 255, ${0.44 * strength})`);
    g.addColorStop(0.5, `rgba(160, 202, 242, ${0.17 * strength})`);
    g.addColorStop(1, 'rgba(150, 196, 240, 0)');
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
      l.globalAlpha = 0.048 * strength * (0.75 + 0.25 * Math.sin(time * 0.9 + i));
      l.drawImage(glow, p.sx - s / 2, p.sy - s / 2, s, s);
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
    const rot = time * 0.045;
    if (!reduced && time < T.discStart) return;
    const intro = reduced ? 1 : smoothstep(T.discStart, T.discStart + 0.65, time);
    const bright = reduced ? 1 : 0.4 + 0.6 * smoothstep(4.6, 6.8, time);
    const sizeScale = unit / 620;
    const condT = reduced ? 1e9 : time - T.condStart;

    const l = lctx;
    l.globalCompositeOperation = 'lighter';

    function pass(idx, color) {
      l.fillStyle = color;
      for (let k = 0; k < idx.length; k += stride) {
        const i = idx[k];
        let mi = 1;
        if (condT < 1e8) {
          const kk = (condT - P.delay[i]) / COND_DUR;
          mi = kk <= 0 ? 0 : kk >= 1 ? 1 : kk * kk * (3 - 2 * kk);
        }
        if (mi <= 0) continue;
        // 粒子开始移动时才显形，避免在水面堆成一块等待中的亮斑
        const ap = mi >= 1 ? 1 : intro * clamp(mi / 0.16, 0, 1);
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
        const lum = mi >= 1 ? bright : bright * (0.92 + 0.08 * mi) + 0.32 * (1 - mi);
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
          l.globalAlpha = a * 0.7;
          l.drawImage(glow, sx - s / 2, sy - s / 2, s, s);
        }
      }
    }

    for (let c = 0; c < TREE_COLORS.length; c += 1) pass(colorIdx[c], TREE_COLORS[c]);
  }

  // ── 螺旋光带 + 金色小球 ──
  function strandPoint(strand, t, time) {
    const u = 0.02 + t * 0.95;
    const ang = t * TAU * strand.turns + strand.phase + time * 0.045;
    const r = coneR(u) * 1.07 + 0.012;
    return project(Math.cos(ang) * r, u, Math.sin(ang) * r);
  }

  function drawGarland(time) {
    const reveal = reduced ? 1 : clamp((time - T.garlandStart) / (T.garlandEnd - T.garlandStart), 0, 1);
    if (reveal <= 0) return;
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    l.lineCap = 'round';

    for (const strand of strands) {
      let prev = null;
      l.strokeStyle = '#eef6ff';
      l.lineWidth = Math.max(0.7, strand.width * (m.treeUnit / 620));
      for (let i = 0; i <= 420; i += 1) {
        const t = i / 420;
        const p = strandPoint(strand, t, time);
        if (prev) {
          const show = clamp((reveal - t) / 0.06, 0, 1);
          if (show > 0) {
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
      const show = clamp((reveal - b.t) / 0.05, 0, 1);
      if (show <= 0) continue;
      const p = strandPoint(strands[b.strand], b.t, time);
      const r = m.treeUnit * 0.0058 * b.size * p.persp;
      const pulse = 0.86 + 0.14 * Math.sin(time * 2.1 + b.phase);
      if (glow) {
        const s = r * 7;
        l.globalAlpha = 0.5 * show * pulse;
        l.drawImage(glow, p.sx - s / 2, p.sy - s / 2, s, s);
      }
      l.globalAlpha = (0.35 + 0.6 * p.depth) * show;
      l.fillStyle = b.gold ? '#f1d49a' : '#e8f1fb';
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

  // ── 开场：光球沿锥形螺旋画线 ──
  function tracer(t) {
    const u = 0.015 + t * 0.965;
    const ang = 0.8 + t * TAU * 4.6;
    const r = coneR(u) * 1.12 + 0.018;
    return { u, x: Math.cos(ang) * r, z: Math.sin(ang) * r };
  }

  function drawTracer(time) {
    if (reduced) return;
    const fade = 1 - smoothstep(T.traceEnd + 0.5, TRACE_FADE, time);
    if (fade <= 0.01) return;
    const progress = easeOut((time - T.traceStart) / (T.traceEnd - T.traceStart));
    const l = lctx;
    l.save();
    l.globalCompositeOperation = 'lighter';
    l.lineCap = 'round';
    l.lineJoin = 'round';

    if (progress > 0) {
      // 画完后线条自下而上收拢，只留顶部一段
      const tail = smoothstep(T.traceEnd - 0.3, T.traceEnd + 0.5, time) * 0.86;
      if (progress > tail) {
        l.strokeStyle = '#eef6ff';
        l.lineWidth = Math.max(1.1, m.treeUnit * 0.0024);
        l.globalAlpha = 0.7 * fade;
        l.beginPath();
        for (let i = 0; i <= 260; i += 1) {
          const t = tail + (i / 260) * (progress - tail);
          const q = tracer(t);
          const p = project(q.x, q.u, q.z);
          if (i === 0) l.moveTo(p.sx, p.sy);
          else l.lineTo(p.sx, p.sy);
        }
        l.stroke();
      }
    }

    // 火花
    const head = progress;
    for (const s of sparkles) {
      if (s.t > head) continue;
      const age = (head - s.t) * (T.traceEnd - T.traceStart);
      const k = age / s.life;
      if (k >= 1) continue;
      const q = tracer(s.t);
      const p = project(q.x + s.ox + s.vx * age, q.u + s.oy + s.vy * age, q.z + s.oz);
      const tw = 0.6 + 0.4 * Math.sin(time * 9 + s.phase);
      l.globalAlpha = s.alpha * (1 - k) * fade * tw;
      l.fillStyle = TREE_COLORS[s.ci];
      const size = s.size * (m.treeUnit / 620);
      l.fillRect(p.sx, p.sy, size, size);
    }

    // 光球
    const orbIn = smoothstep(T.orbIn, T.orbIn + 0.35, time);
    const center = project(0, 0.5, 0);
    const q = tracer(progress);
    const hp = project(q.x, q.u, q.z);
    const blend = smoothstep(T.traceStart - 0.22, T.traceStart + 0.18, time);
    const ox = center.sx + (hp.sx - center.sx) * blend;
    const oy = center.sy + (hp.sy - center.sy) * blend;
    const orbAlpha = orbIn * (1 - smoothstep(T.traceEnd, T.traceEnd + 0.55, time));
    if (orbAlpha > 0.01 && glow) {
      // 停在地平线上时把光晕收一档，沿螺旋走时恢复，好让树顶星仍是全片最亮的一下
      const rest = 1 - blend;
      const pulse = 0.92 + 0.08 * Math.sin(time * 5);
      const s = m.treeUnit * (0.56 - 0.2 * rest) * pulse;
      l.globalAlpha = orbAlpha * (0.75 - 0.34 * rest);
      l.drawImage(glow, ox - s / 2, oy - s / 2, s, s);
      const core = m.treeUnit * (0.17 - 0.045 * rest);
      l.globalAlpha = orbAlpha * (1 - 0.22 * rest);
      l.drawImage(glow, ox - core / 2, oy - core / 2, core, core);

      // 横向镜头光晕：地平线停留时更短、更淡
      const len = m.treeUnit * (0.78 - 0.48 * rest);
      const streakA = (0.85 - 0.52 * rest).toFixed(3);
      const streak = l.createLinearGradient(ox - len, 0, ox + len, 0);
      streak.addColorStop(0, 'rgba(170, 210, 255, 0)');
      streak.addColorStop(0.5, `rgba(220, 238, 255, ${streakA})`);
      streak.addColorStop(1, 'rgba(170, 210, 255, 0)');
      l.fillStyle = streak;
      l.globalAlpha = orbAlpha * (0.7 - 0.46 * rest);
      const thick = 2.8 - 1.1 * rest;
      l.fillRect(ox - len, oy - thick / 2, len * 2, thick);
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
    const alpha = reduced ? 1 : smoothstep(T.starAt, T.starAt + 0.3, time);
    if (alpha <= 0.01 || !glow) return;
    const p = project(0, 1.03 + (reduced ? 0 : Math.sin(time * 1.1) * 0.004), 0);
    const outer = clamp(m.treeUnit * 0.02, 8, 15);
    const burst = reduced ? 0 : 1 + 2.2 * Math.exp(-(time - T.starAt) * 2.4);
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
      const ray = l.createLinearGradient(0, 0, len, 0);
      ray.addColorStop(0, 'rgba(255,255,255,0.95)');
      ray.addColorStop(0.35, 'rgba(220,236,255,0.42)');
      ray.addColorStop(1, 'rgba(200,225,255,0)');
      l.strokeStyle = ray;
      l.lineWidth = i % 2 === 0 ? 1.35 : 0.8;
      l.globalAlpha = alpha;
      l.beginPath();
      l.moveTo(outer * 0.15, 0);
      l.lineTo(len, 0);
      l.stroke();
    }

    l.globalAlpha = alpha;
    l.fillStyle = '#ffffff';
    starPath(outer * 0.78, outer * 0.32);
    l.fill();
    l.restore();
  }

  // ── 烟花 ──
  const FIREWORK_SPOTS = [
    [0.72, 0.22], [0.88, 0.28], [0.6, 0.14], [0.24, 0.2],
    [0.9, 0.16], [0.17, 0.3], [0.78, 0.34], [0.66, 0.25],
  ];
  const FIREWORK_PALETTES = [
    ['#e8f3ff', '#b4d6ff', '#7fb2ff'],
    ['#ffe9b0', '#ffc866', '#f09a3c'],
    ['#eadfff', '#b994ff', '#8460f0'],
    ['#dffff1', '#86ecc2', '#3fcf9c'],
  ];

  function spawnFirework(spot, index) {
    const rand = mulberry32(9000 + index * 131);
    const palette = FIREWORK_PALETTES[index % FIREWORK_PALETTES.length];
    const x = spot[0] * m.w;
    const y = spot[1] * m.h;
    const count = 260 + Math.floor(rand() * 90);
    const speed = m.unit * (0.36 + rand() * 0.15);
    const particles = [];
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * TAU + (rand() - 0.5) * 0.07;
      const v = speed * (0.4 + rand() * 0.68);
      particles.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 2.0 + rand() * 1.4,
        maxLife: 0,
        color: palette[Math.floor(rand() * palette.length)],
        r: 0.9 + rand() * 1.4,
        spark: rand() > 0.55,
      });
    }
    for (const p of particles) p.maxLife = p.life;
    fireworks.push({ x, y, age: 0, particles, palette });
  }

  function updateFireworks(dt) {
    while (state.time >= T.fireworkStart + state.fireworkIndex * 1.35 && state.fireworkIndex < 400) {
      const i = state.fireworkIndex;
      spawnFirework(FIREWORK_SPOTS[i % FIREWORK_SPOTS.length], i);
      if (i % 2 === 0) {
        spawnFirework(FIREWORK_SPOTS[(i + 3) % FIREWORK_SPOTS.length], i + 500);
      }
      state.fireworkIndex += 1;
    }
    for (let i = fireworks.length - 1; i >= 0; i -= 1) {
      const f = fireworks[i];
      f.age += dt;
      const damp = Math.exp(-1.25 * dt);
      for (const p of f.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= damp;
        p.vy = p.vy * damp + m.unit * 0.05 * dt;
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
    for (const f of fireworks) {
      if (f.age < 0.7) {
        const a = 1 - f.age / 0.7;
        const s = m.unit * (0.26 + f.age * 0.8);
        ctx.globalAlpha = a * 0.85;
        if (glow) ctx.drawImage(glow, f.x - s / 2, f.y - s / 2, s, s);
      }
      for (const p of f.particles) {
        if (p.life <= 0) continue;
        const a = clamp(p.life / p.maxLife, 0, 1);
        const fade = a * (0.3 + 0.7 * a);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(0.8, p.r * 0.7);
        ctx.globalAlpha = fade * 0.9;
        ctx.beginPath();
        ctx.moveTo(p.x - p.vx * 0.2, p.y - p.vy * 0.2);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        ctx.globalAlpha = fade * 0.85;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, TAU);
        ctx.fill();
        if (p.spark && glow) {
          const s = p.r * 7;
          ctx.globalAlpha = fade * 0.55;
          ctx.drawImage(glow, p.x - s / 2, p.y - s / 2, s, s);
        }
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

  function draw(time) {
    if (!m) return;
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
    el.innerHTML = Array.from('Merry Christmas').map((ch) =>
      ch === ' ' ? '<span class="gap"> </span>' : `<span>${ch}</span>`
    ).join('');
    merryLetters = Array.from(el.querySelectorAll('span:not(.gap)'));
  }

  function updateText(time) {
    let ink = 0;
    for (let i = 0; i < merryLetters.length; i += 1) {
      const k = reduced ? 1 : clamp((time - (T.textStart + i * T.textStep)) / 0.5, 0, 1);
      const e = k * k * (3 - 2 * k);
      if (e > ink) ink = e;
      const st = merryLetters[i].style;
      st.opacity = e.toFixed(3);
      st.transform = `translateY(${((1 - e) * 10).toFixed(1)}px) scale(${(0.9 + 0.1 * e).toFixed(3)})`;
    }
    if (merryEl) merryEl.style.setProperty('--ink', ink.toFixed(3));
  }

  // ── 主循环 ──
  function update(dt) {
    if (quality.frozen) return;
    state.time += reduced ? dt * 0.25 : dt;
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
