// Cyber War World: the globe view (MAP_GROWTH stages 4-5). A small dependency-free WebGL renderer: the icosahedral hex
// grid from topo.js drawn as lit cell polygons (region colours tinted by owner, glowing front lines), a starfield and
// atmosphere, units and datacenters as sprites on the surface, and strikes / hacks as great-circle comets with impact
// flashes. Drag to rotate (with momentum), pinch or wheel to zoom, tap a cell for its tooltip; while a replay plays the
// camera eases toward the action until you take over. It only redraws when something changed, so an iPhone stays cool
// (no shadowBlur, no per-frame allocations beyond small sprite lists). Plain script: window.CWGlobe.
(function (G) {
  'use strict';
  const RED = [255, 107, 74], BLUE = [61, 220, 255], GOLD = [226, 177, 90], SHOT = [255, 200, 87], DANGER = [255, 93, 74], WHITE = [255, 255, 255];
  const REGION_HUES = [48, 88, 132, 162, 226, 256, 288, 210], REGION_SAT = [34, 32, 30, 28, 34, 30, 26, 16]; // ochre, olive, green, jade, indigo, violet, purple, slate (as the flat maps)
  const TERRAIN = { p: [0, 0], f: [-6, 4], m: [9, -16], d: [9, 4], u: [-14, -12], '.': [-20, -20] }; // [lightness, saturation] offsets per terrain
  const TEAMC = { 1: RED, 2: BLUE };
  const FOV = 0.75, TANH = Math.tan(FOV / 2);
  const HP = '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n';
  const BGVS = 'attribute vec2 q;varying vec2 uv;void main(){uv=q;gl_Position=vec4(q,0.9999,1.0);}';
  const BGFS = HP + 'varying vec2 uv;uniform vec3 k;void main(){vec2 p=vec2(uv.x*k.x,uv.y);float r=length(p);float R=k.y;vec3 col=mix(vec3(0.045,0.085,0.135),vec3(0.012,0.028,0.05),clamp(length(uv)*0.75,0.0,1.0));' +
    'vec2 g=(uv*0.5+0.5)*vec2(k.x,1.0)*k.z;vec2 id=floor(g);float h=fract(sin(dot(id,vec2(12.9898,78.233)))*43758.5453);vec2 fp=fract(g)-0.5;float st=step(0.985,h)*smoothstep(0.38,0.1,length(fp))*(0.3+0.7*fract(h*91.7));col+=vec3(0.78,0.84,1.0)*st*0.7;' +
    'float d=max(r-R,0.0);float halo=exp(-d*6.5)*step(R*0.985,r);col+=vec3(0.32,0.44,0.86)*halo*0.5+vec3(0.9,0.62,0.25)*exp(-d*22.0)*step(R*0.985,r)*0.18;gl_FragColor=vec4(col,1.0);}';
  const VS = 'attribute vec3 p;attribute vec4 c;uniform mat4 m;uniform vec3 l;uniform vec3 e;varying vec4 vc;varying float sh;varying float rim;void main(){vc=c;vec3 n=normalize(p);sh=0.6+0.5*max(dot(n,l),0.0);rim=pow(1.0-max(dot(n,normalize(e-p)),0.0),3.0);gl_Position=m*vec4(p,1.0);}';
  const FS = 'precision mediump float;varying vec4 vc;varying float sh;varying float rim;void main(){gl_FragColor=vec4(vc.rgb*sh+vec3(0.32,0.44,0.86)*rim*0.6,1.0);}';
  // sprites: a = (x, y, z), s = size px, c = rgba, k = shape (0 unit disc, 1 ring, 2 diamond, 3 square, 4 triangle, 5 soft glow, 6 spark); hidden behind the globe, smaller toward the limb
  const PVS = 'attribute vec3 a;attribute float s;attribute vec4 c;attribute float k;uniform mat4 m;uniform vec3 e;varying vec4 vc;varying float vk;void main(){vc=c;vk=k;float f=dot(normalize(a),normalize(e-a));gl_Position=m*vec4(a,1.0);gl_PointSize=f>0.03?s*(0.55+0.45*min(1.0,f*1.6)):0.0;}';
  const PFS = 'precision mediump float;varying vec4 vc;varying float vk;void main(){vec2 q=gl_PointCoord*2.0-1.0;float r=length(q);vec3 dk=vec3(0.03,0.06,0.1);' +
    'if(vk<0.5){if(r>1.0)discard;gl_FragColor=vec4(r>0.74?dk:(r<0.3?mix(vc.rgb,vec3(1.0),0.8):vc.rgb),vc.a);}' +
    'else if(vk<1.5){if(r>1.0||r<0.7)discard;gl_FragColor=vc;}' +
    'else if(vk<2.5){float d=abs(q.x)+abs(q.y);if(d>1.0)discard;gl_FragColor=vec4(d>0.72?dk:(d<0.28?mix(vc.rgb,vec3(1.0),0.8):vc.rgb),vc.a);}' +
    'else if(vk<3.5){float d=max(abs(q.x),abs(q.y));if(d>0.95)discard;gl_FragColor=vec4(d>0.8?dk:vc.rgb,vc.a);}' +
    'else if(vk<4.5){float a=q.y+0.85;float b=0.95-0.55*a-abs(q.x);if(a<0.0||b<0.0)discard;gl_FragColor=vec4(a<0.3||b<0.2?dk:vc.rgb,vc.a);}' +
    'else if(vk<5.5){if(r>1.0)discard;float g=1.0-r;gl_FragColor=vec4(vc.rgb,vc.a*g*g);}' +
    'else{if(r>1.0)discard;gl_FragColor=vec4(vc.rgb,vc.a);}}';
  const LVS = 'attribute vec3 a;attribute vec4 c;uniform mat4 m;varying vec4 vc;void main(){vc=c;gl_Position=m*vec4(a,1.0);}';
  const LFS = 'precision mediump float;varying vec4 vc;void main(){gl_FragColor=vc;}';

  function prog(gl, vs, fs) {
    const mk = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p;
  }
  // column-major 4x4 helpers
  function persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]; }
  function mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
  function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; }
  function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; }
  function trans(z) { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1]; }
  const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  function hsl(h, s, l) { s /= 100; l /= 100; const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0) * 255, f(8) * 255, f(4) * 255]; }
  // sphere distance (in view units) that fits the whole globe with a margin, for a canvas of this aspect ratio
  const fitDist = (asp) => { const need = 1 / (TANH * 0.86 * Math.min(1, asp)); return Math.sqrt(1 + need * need); };
  const ownerChg = new WeakMap(), prevPos = new WeakMap();
  function ownerChanges(prev, f) { let c = ownerChg.get(f); if (c && c.p === prev) return c.list; const list = [], a = prev.owner, b = f.owner; if (a && b && a.length === b.length) for (let i = 0; i < b.length; i++) if (b[i] !== a[i] && +b[i]) list.push(i, +b[i]); ownerChg.set(f, { p: prev, list }); return list; }
  function prevTiles(fr) { let m = prevPos.get(fr); if (!m) { m = new Map(); for (const u of fr.units) m.set(u[0], u[3]); prevPos.set(fr, m); } return m; }

  function create(canvas, onRestore) {
    let gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: false }) || canvas.getContext('experimental-webgl');
    if (!gl) return null;
    let P, PP, PL, PB, buf, lost = false;
    const cam = { yaw: 0, pitch: 0.25, dist: 0, zt: 0, auto: true };
    let T = null, map = null, mesh = null, cellVerts = null, ownerKey = '', mvp = null, eye = [0, 0, 3], regCol = null, baseCol = null, nearPx = 20, dprNow = 1;
    function setup() {
      P = prog(gl, VS, FS); PP = prog(gl, PVS, PFS); PL = prog(gl, LVS, LFS); PB = prog(gl, BGVS, BGFS);
      buf = { pos: gl.createBuffer(), col: gl.createBuffer(), spr: gl.createBuffer(), lin: gl.createBuffer(), bg: gl.createBuffer() };
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.bg); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      map = null; ownerKey = '';
    }
    setup();
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { lost = false; try { setup(); } catch (e) { lost = true; return; } if (onRestore) onRestore(); });
    // ---- region colours: a greedy colouring so neighbouring sectors never share a hue (same palette as the flat maps) ----
    function colourRegions() {
      const reg = map.region, N = T.N; let R = 0; for (let i = 0; i < N; i++) if (reg[i] >= R) R = reg[i] + 1;
      const adj = Array.from({ length: R }, () => new Set()), size = new Array(R).fill(0);
      for (let i = 0; i < N; i++) { const a = reg[i]; if (a < 0) continue; size[a]++; for (const j of T.nb[i]) { const b = reg[j]; if (b >= 0 && b !== a) adj[a].add(b); } }
      const col = new Array(R).fill(-1), used = new Array(REGION_HUES.length).fill(0), order = [];
      for (let r = 0; r < R; r++) if (size[r]) order.push(r);
      order.sort((a, b) => adj[b].size - adj[a].size || a - b);
      const gap = (i, j) => { const d = Math.abs(REGION_HUES[i] - REGION_HUES[j]); return Math.min(d, 360 - d); };
      for (const r of order) {
        let best = 0, bc = Infinity;
        for (let c = 0; c < REGION_HUES.length; c++) {
          let cost = used[c] * 0.5 + ((c * 7 + r * 13) % 8) * 0.01;
          for (const nb of adj[r]) if (col[nb] >= 0) cost += col[nb] === c ? 100000 : gap(c, col[nb]) < 45 ? 40 : 0;
          if (cost < bc) { bc = cost; best = c; }
        }
        col[r] = best; used[best]++;
      }
      regCol = col;
    }
    function baseColours() { // neutral colour of every cell: its sector's hue, nudged by terrain and a per-cell shade
      const N = T.N, out = new Array(N), cache = new Map();
      for (let i = 0; i < N; i++) {
        const r = map.region[i], ter = map.terrain[i], c = r >= 0 ? regCol[r] : -1, key = c + ter; let e = cache.get(key);
        if (!e) { const tu = TERRAIN[ter] || TERRAIN.p; e = c < 0 ? hsl(210, 14, 22 + tu[0] * 0.4) : hsl(REGION_HUES[c], Math.max(6, REGION_SAT[c] + tu[1]), 31 + tu[0]); cache.set(key, e); }
        out[i] = e;
      }
      baseCol = out;
    }
    // ---- the cell mesh (one fan per cell; corners = centroids of the cell and two consecutive neighbours) ----
    function setMap(m) {
      if (map === m) return; map = m; T = G.CWTopo.build(m.topo); ownerKey = ''; colourRegions(); baseColours();
      const N = T.N, pos = T.pos, verts = [], first = new Int32Array(N + 1);
      for (let i = 0; i < N; i++) {
        first[i] = verts.length / 3;
        const px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
        let ux = -pz, uy = 0, uz = px; if (Math.abs(px) + Math.abs(pz) < 1e-6) { ux = 1; uz = 0; }
        const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
        const vx = py * uz - pz * uy, vy = pz * ux - px * uz, vz = px * uy - py * ux;
        const nb = T.nb[i].slice().sort((a, b) => {
          const ang = (j) => { const dx = pos[3 * j] - px, dy = pos[3 * j + 1] - py, dz = pos[3 * j + 2] - pz; return Math.atan2(dx * vx + dy * vy + dz * vz, dx * ux + dy * uy + dz * uz); };
          return ang(a) - ang(b);
        });
        const corner = (a, b) => { const x = px + pos[3 * a] + pos[3 * b], y = py + pos[3 * a + 1] + pos[3 * b + 1], z = pz + pos[3 * a + 2] + pos[3 * b + 2], l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
        for (let k = 0; k < nb.length; k++) {
          const c0 = corner(nb[k], nb[(k + 1) % nb.length]), c1 = corner(nb[(k + 1) % nb.length], nb[(k + 2) % nb.length]);
          const s = 0.972; // a hairline gap between cells
          verts.push(px, py, pz, px + (c0[0] - px) * s, py + (c0[1] - py) * s, pz + (c0[2] - pz) * s, px + (c1[0] - px) * s, py + (c1[1] - py) * s, pz + (c1[2] - pz) * s);
        }
      }
      first[N] = verts.length / 3; cellVerts = first;
      mesh = { n: verts.length / 3, col: new Uint8Array(verts.length / 3 * 4) };
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.col); gl.bufferData(gl.ARRAY_BUFFER, mesh.col, gl.DYNAMIC_DRAW);
    }
    function paint(f, hl) {
      const key = f.owner + (f.wall ? 'w' : '') + '|' + (hl || []).join(',');
      if (key === ownerKey) return; ownerKey = key;
      const half = T.front.half, col = mesh.col, H = new Set(hl || []), own = f.owner, nb = T.nb;
      for (let i = 0; i < T.N; i++) {
        const o = +own[i]; let c = baseCol[i];
        if (o === 1 || o === 2) {
          const team = TEAMC[o]; let edge = false; const oc = own.charCodeAt(i); for (const j of nb[i]) if (own.charCodeAt(j) !== oc) { edge = true; break; }
          c = lerp3(c, team, 0.5); if (edge) c = lerp3(c, WHITE, 0.2), c = lerp3(c, team, 0.35); // glowing front line
        }
        if (f.wall && half[i] === 0) c = (i % 3) ? [226, 177, 90] : [120, 90, 40];
        if (H.has(i)) c = lerp3(c, WHITE, 0.6);
        const shade = 0.95 + ((i * 2654435761) >>> 0) % 11 / 100;
        const r = Math.min(255, c[0] * shade), g = Math.min(255, c[1] * shade), b = Math.min(255, c[2] * shade);
        for (let v = cellVerts[i]; v < cellVerts[i + 1]; v++) { col[4 * v] = r; col[4 * v + 1] = g; col[4 * v + 2] = b; col[4 * v + 3] = 255; }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.col); gl.bufferSubData(gl.ARRAY_BUFFER, 0, col);
    }
    const at = (t, lift) => [T.pos[3 * t] * lift, T.pos[3 * t + 1] * lift, T.pos[3 * t + 2] * lift];
    // point k of a great-circle arc from tile a to tile b, at radius base + h * sin(pi k)
    function slerpArc(a, b, k, h, base) {
      const A = at(a, 1), B = at(b, 1); let d = A[0] * B[0] + A[1] * B[1] + A[2] * B[2]; d = clamp(d, -1, 1);
      const w = Math.acos(d); let p;
      if (w < 1e-4) p = A;
      else if (w > Math.PI - 1e-3) { // antipodal (HQ to HQ on the globe): any great circle works, so go over the pole side
        let Pp = [-A[2], 0, A[0]]; let pl = Math.hypot(Pp[0], Pp[1], Pp[2]); if (pl < 1e-6) { Pp = [0, -A[2], A[1]]; pl = Math.hypot(Pp[0], Pp[1], Pp[2]); }
        Pp = [Pp[0] / pl, Pp[1] / pl, Pp[2] / pl]; const N = [A[1] * Pp[2] - A[2] * Pp[1], A[2] * Pp[0] - A[0] * Pp[2], A[0] * Pp[1] - A[1] * Pp[0]];
        const c = Math.cos(Math.PI * k), sn = Math.sin(Math.PI * k); p = [A[0] * c + N[0] * sn, A[1] * c + N[1] * sn, A[2] * c + N[2] * sn];
      } else { const s = Math.sin(w), x = Math.sin((1 - k) * w) / s, y = Math.sin(k * w) / s; p = [A[0] * x + B[0] * y, A[1] * x + B[1] * y, A[2] * x + B[2] * y]; }
      const r = (base == null ? 1.012 : base) + h * Math.sin(Math.PI * k); return [p[0] * r, p[1] * r, p[2] * r];
    }
    function tangent(t) { // two unit vectors lying on the surface at tile t
      const px = T.pos[3 * t], py = T.pos[3 * t + 1], pz = T.pos[3 * t + 2]; let ux = -pz, uy = 0, uz = px; if (Math.abs(px) + Math.abs(pz) < 1e-6) { ux = 1; uz = 0; }
      const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul; return [[ux, uy, uz], [py * uz - pz * uy, pz * ux - px * uz, px * uy - py * ux]];
    }
    function size() {
      const d = Math.min(2, G.devicePixelRatio || 1), r = canvas.getBoundingClientRect(), w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      return d;
    }
    // ---- camera: drag with momentum, eased zoom, and a follow-the-action target that yields to the user ----
    const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let vel = [0, 0], lastMove = 0, lastEv = 0, holdUntil = 0, tgt = null, wFi = -1, wRep = null, coasting = false;
    const viewVec = () => [-Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch)];
    function rotate(dx, dy) {
      const k = 2.2 / Math.max(200, canvas.height) * ((cam.dist || 3) - 1), t = nowMs(), dt = Math.max(8, t - lastEv); lastEv = t; lastMove = t;
      const ddx = dx * k, ddy = dy * k; cam.yaw += ddx; cam.pitch = clamp(cam.pitch + ddy, -1.45, 1.45);
      vel = [vel[0] * 0.4 + (ddx / dt * 1000) * 0.6, vel[1] * 0.4 + (ddy / dt * 1000) * 0.6]; holdUntil = t + 7000; tgt = null; coasting = false;
    }
    function grab() { vel = [0, 0]; coasting = false; holdUntil = nowMs() + 7000; tgt = null; }
    function release() { coasting = nowMs() - lastMove < 90 && Math.hypot(vel[0], vel[1]) > 0.25; if (!coasting) vel = [0, 0]; }
    function zoom(f) { cam.auto = false; const base = cam.zt || cam.dist || 3; cam.zt = clamp(1 + (base - 1) / f, 1.25, 5); holdUntil = nowMs() + 7000; }
    function reset() { cam.yaw = 0; cam.pitch = 0.25; cam.zt = cam.dist = 0; cam.auto = true; vel = [0, 0]; coasting = false; tgt = null; holdUntil = 0; }
    function face(t) { const p = at(t, 1); cam.yaw = Math.atan2(-p[0], p[2]); cam.pitch = Math.asin(clamp(p[1], -1, 1)); tgt = null; holdUntil = nowMs() + 7000; }
    // where the action of this frame is: the biggest cluster of impact / capture tiles
    function actionSpot(f) {
      const pts = []; for (const e of f.events || []) { let t = null; if (e.k === 'battle' || e.k === 'trap' || e.k === 'breach' || e.k === 'fortdown' || e.k === 'missile') t = e.t; else if ((e.k === 'capture' || e.k === 'flip') && map.dcs[e.dc]) t = map.dcs[e.dc].t; if (t != null) pts.push(at(t, 1)); if (pts.length >= 60) break; }
      if (!pts.length) return null;
      let best = null, bn = 0; for (const a of pts) { let n = 0; for (const b of pts) if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > 0.82) n++; if (n > bn) { bn = n; best = a; } }
      let x = 0, y = 0, z = 0; for (const b of pts) if (best[0] * b[0] + best[1] * b[1] + best[2] * b[2] > 0.82) { x += b[0]; y += b[1]; z += b[2]; }
      const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l];
    }
    // call each animation tick: when the shown frame changes while playing, steer toward its action (only if it is off-centre)
    function watch(rep, fi, playing) {
      if (rep === wRep && fi === wFi) return; const newRep = rep !== wRep; wRep = rep; wFi = fi; if (!T || !map || !rep || !rep.frames[fi]) return;
      if (newRep) { tgt = null; return; }
      if (!playing || nowMs() < holdUntil) return;
      const s = actionSpot(rep.frames[fi]); if (!s) return; const v = viewVec(); if (v[0] * s[0] + v[1] * s[1] + v[2] * s[2] > Math.cos(0.3)) return;
      tgt = { yaw: Math.atan2(-s[0], s[2]), pitch: clamp(Math.asin(clamp(s[1], -1, 1)), -1.0, 1.0) };
    }
    // returns true while the camera is still moving (the caller redraws)
    function update(dt) {
      dt = Math.min(0.1, dt); let moving = false, t = nowMs();
      if (coasting) { cam.yaw += vel[0] * dt; cam.pitch = clamp(cam.pitch + vel[1] * dt, -1.45, 1.45); const k = Math.exp(-dt * 3.4); vel = [vel[0] * k, vel[1] * k]; if (Math.hypot(vel[0], vel[1]) < 0.03) { coasting = false; vel = [0, 0]; } moving = true; }
      if (tgt && t >= holdUntil) { const k = 1 - Math.exp(-dt * 2.1), dy = wrapPi(tgt.yaw - cam.yaw), dp = tgt.pitch - cam.pitch; cam.yaw += dy * k; cam.pitch += dp * k; if (Math.abs(dy) + Math.abs(dp) < 0.004) tgt = null; moving = true; }
      if (cam.zt && cam.dist) { const dz = cam.zt - cam.dist, k = 1 - Math.exp(-dt * 14); if (Math.abs(dz) < 0.002) { cam.dist = cam.zt; cam.zt = 0; } else cam.dist += dz * k; moving = true; }
      return moving;
    }
    function draw(rep, fi, anim, opts) {
      opts = opts || {}; if (lost) return; setMap(rep.map); const f = rep.frames[fi]; if (!f) return;
      dprNow = size(); const W = canvas.width, Hh = canvas.height, asp = W / Hh;
      if (!cam.dist || (cam.auto && !cam.zt)) cam.dist = fitDist(asp); // untouched zoom keeps the whole globe in view when the window or phone turns
      const shx = opts.shake ? Math.round(opts.shake[0]) : 0, shy = opts.shake ? Math.round(opts.shake[1]) : 0;
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.viewport(0, 0, W, Hh);
      // background: gradient, stars and the atmosphere halo around the globe
      { const rn = 1 / (Math.sqrt(cam.dist * cam.dist - 1) * TANH);
        gl.useProgram(PB); gl.uniform3f(gl.getUniformLocation(PB, 'k'), asp, rn, Hh / (2.6 * dprNow));
        const q = gl.getAttribLocation(PB, 'q'); gl.bindBuffer(gl.ARRAY_BUFFER, buf.bg); gl.enableVertexAttribArray(q); gl.vertexAttribPointer(q, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disableVertexAttribArray(q); }
      gl.viewport(shx, -shy, W, Hh); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      const V = mul(trans(-cam.dist), mul(rotX(cam.pitch), rotY(cam.yaw)));
      mvp = mul(persp(FOV, asp, 0.05, 20), V);
      eye = [-Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, Math.sin(cam.pitch) * cam.dist, Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist]; // camera in world space
      nearPx = (Hh / 2) / (Math.max(0.3, cam.dist - 1) * TANH) * (1.25 / (rep.map.topo.f || 24)); // on-screen size of a cell at the point nearest the camera
      paint(f, opts.highlight);
      gl.useProgram(P);
      gl.uniformMatrix4fv(gl.getUniformLocation(P, 'm'), false, new Float32Array(mvp));
      const el = Math.hypot(eye[0] + 0.6, eye[1] + 0.9, eye[2]); gl.uniform3f(gl.getUniformLocation(P, 'l'), (eye[0] + 0.6) / el, (eye[1] + 0.9) / el, eye[2] / el);
      gl.uniform3f(gl.getUniformLocation(P, 'e'), eye[0], eye[1], eye[2]);
      const lp = gl.getAttribLocation(P, 'p'), lc = gl.getAttribLocation(P, 'c');
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.col); gl.enableVertexAttribArray(lc); gl.vertexAttribPointer(lc, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.disable(gl.CULL_FACE); // the depth test hides the far side
      gl.drawArrays(gl.TRIANGLES, 0, mesh.n);
      gl.disableVertexAttribArray(lp); gl.disableVertexAttribArray(lc);

      const a = Math.min(1, anim), reduced = !!opts.reduced, u = clamp(nearPx * 0.82, 7 * dprNow, 44 * dprNow);
      const L = [], SPN = [], SPA = [], cl = (c, al) => [c[0] / 255, c[1] / 255, c[2] / 255, al];
      const pushL = (p, c) => L.push(p[0], p[1], p[2], c[0], c[1], c[2], c[3]);
      const sp = (list, p, s, c, al, k) => list.push(p[0], p[1], p[2], s, c[0] / 255, c[1] / 255, c[2] / 255, al, k);
      // impact: white-hot flash, an expanding shockwave ring and a few sparks; p = 0..1
      const impact = (t, p, col, sz) => {
        if (p <= 0 || p >= 1) return; const fade = 1 - p, c0 = at(t, 1.016);
        sp(SPA, c0, sz * (1.1 + 1.6 * p), col, 0.9 * fade, 5); sp(SPA, c0, sz * 0.9 * (1 - p * p), WHITE, 0.95 * fade, 5);
        sp(SPN, at(t, 1.017), sz * (0.8 + 2.6 * p), col, 0.85 * fade, 1);
        if (reduced) return; const tg = tangent(t), P0 = at(t, 1), arc = 0.012 + 0.05 * p, seed = (t * 0.618) % 6.283; // sparks fly out along the surface
        for (let k = 0; k < 6; k++) {
          const ph = seed + k * 1.047, cx = Math.cos(ph) * arc, sx = Math.sin(ph) * arc;
          const q = [P0[0] + tg[0][0] * cx + tg[1][0] * sx, P0[1] + tg[0][1] * cx + tg[1][1] * sx, P0[2] + tg[0][2] * cx + tg[1][2] * sx], l = Math.hypot(q[0], q[1], q[2]) / 1.018;
          sp(SPN, [q[0] / l, q[1] / l, q[2] / l], Math.max(2, sz * 0.2), WHITE, 0.9 * fade, 6);
        }
      };
      // comet: faint full path, a bright fading tail and a glowing head. Returns [head position, progress done]
      const comet = (a0, b0, h, col, prog, wd) => {
        const S = 28, upto = Math.max(1, Math.round(S * Math.min(1, prog)));
        for (let k = 0; k < upto; k++) { pushL(slerpArc(a0, b0, k / S, h), cl(col, 0.3)); pushL(slerpArc(a0, b0, (k + 1) / S, h), cl(col, 0.3)); }
        const tail = 10; for (let k = Math.max(0, upto - tail); k <= upto; k++) { const f2 = (k - (upto - tail)) / tail, p = slerpArc(a0, b0, k / S, h); sp(SPA, p, wd * (0.5 + 1.2 * f2), col, 0.12 + 0.6 * f2, 5); if (f2 > 0.55) sp(SPN, p, Math.max(2, wd * 0.34 * f2), WHITE, 0.9, 6); }
        const hd = slerpArc(a0, b0, upto / S, h); sp(SPA, hd, wd * 2.6, col, 0.9, 5); sp(SPN, hd, Math.max(3, wd * 0.62), WHITE, 1, 6); return hd;
      };
      // captured cells pulse in the new owner's colour
      if (opts.prev && a < 1 && !reduced) { const ch = ownerChanges(opts.prev, f), fade = 1 - a; for (let i = 0; i < ch.length && i < 240; i += 2) { const t = ch[i], col = TEAMC[ch[i + 1]]; sp(SPA, at(t, 1.014), nearPx * (1.2 + 1.2 * a), WHITE, 0.55 * fade * fade, 5); sp(SPN, at(t, 1.015), nearPx * (0.9 + 1.5 * a), col, 0.9 * fade, 1); } }
      // datacenters (square in the owner's colour with a gold diamond: grey while disrupted) and structures
      map.dcs.forEach((d, i) => { const s = f.dcs[i]; if (!s) return; const o = s[0], big = d.capital; sp(SPN, at(d.t, 1.013), u * (big ? 2.7 : 2.2), o === 1 ? RED : o === 2 ? BLUE : GOLD, 1, 3); sp(SPN, at(d.t, 1.015), u * (big ? 1.9 : 1.5), s[4] ? [90, 107, 122] : GOLD, 1, 2); });
      if (f.forts) { const RD = G.CWRender; for (const row of f.forts) { if (RD && RD.trapVisible && !RD.trapVisible(row, opts.trapView)) continue; const c = row[1] === 1 ? RED : BLUE; sp(SPN, at(row[3], 1.013), u * 0.8, row[5] > 0 ? [138, 155, 170] : c.map((v) => Math.round(v * 0.7)), 0.95, 3); } }
      // units: one glyph per stack (shape by type, team colour, dark outline, bright core); they glide from last turn's tile
      const pm = opts.prev && opts.prev.units && !reduced ? prevTiles(opts.prev) : null, stacks = new Map();
      for (const un of f.units) { const k = un[1] + ':' + un[3]; let e = stacks.get(k); if (!e) { e = { side: un[1], t: un[3], types: [], first: un[0], ids: [] }; stacks.set(k, e); } e.types.push(un[2]); e.ids.push(un[0]); }
      for (const e of stacks.values()) {
        const col = e.side === 1 ? RED : BLUE, n = e.ids.length;
        const type = ['armor', 'inf', 'factory', 'fort', 'ship', 'drone', 'sat', 'cyber'].find((x) => e.types.includes(x)) || e.types[0];
        const shape = type === 'armor' ? 3 : type === 'drone' || type === 'sat' ? 2 : type === 'ship' ? 4 : 0, lift = type === 'drone' || type === 'sat' ? 1.03 : 1.018;
        let pos = at(e.t, lift), grow = 1;
        if (pm && a < 1) {
          const kk = Math.min(1, a / 0.7), ease = 1 - (1 - kk) * (1 - kk) * (1 - kk); let from = null, nw = 0;
          for (const id of e.ids) { const pt = pm.get(id); if (pt == null) nw++; else if (from == null && pt !== e.t) from = pt; }
          if (from != null && nw === 0) { pos = slerpArc(from, e.t, ease, 0.004, lift); const tr = slerpArc(from, e.t, Math.max(0, ease - 0.18), 0.004, lift); sp(SPA, tr, u * 0.8, col, 0.5 * (1 - ease), 5); }
          else if (nw === n) grow = 0.45 + 0.55 * ease;
        }
        if (type === 'drone' || type === 'sat') sp(SPA, pos, u * 1.9, col, 0.25, 5);
        sp(SPN, pos, u * (n > 1 ? (n > 4 ? 1.55 : 1.3) : 1.0) * grow, col, 1, shape);
        if (n > 1) sp(SPN, pos, u * 0.5 * grow, WHITE, 1, 6); // stack: a white pip over the glyph
      }
      // events: comets for strikes / hacks / tracers, impacts and shockwaves
      for (const e of f.events || []) {
        if (e.k === 'hack' || e.k === 'disrupt') {
          const s = e.from != null && map.dcs[e.from] ? map.dcs[e.from].t : null, dst = e.k === 'hack' ? (map.dcs[e.dc] || {}).t : e.to != null && map.dcs[e.to] ? map.dcs[e.to].t : null; if (s == null || dst == null) continue;
          const col = e.side === 'red' ? RED : BLUE; comet(s, dst, 0.12, col, a * 1.25, u * 0.5); if (e.ok && a > 0.75) sp(SPN, at(dst, 1.02), u * (1.8 + 4 * (a - 0.75)), col, 1 - (a - 0.75) * 2.2, 1);
        } else if (e.k === 'missile') { comet(e.from, e.t, 0.2, SHOT, a * 1.1, u * 0.62); impact(e.t, (a - 0.88) / 0.12, SHOT, u * 2.4); if (a > 0.9) sp(SPN, at(e.t, 1.017), u * 1.5, DANGER, 0.8, 2); }
        else if (e.k === 'drone' || e.k === 'fire') { comet(e.from, e.t, 0.03, SHOT, a * 1.2, u * 0.42); impact(e.t, (a - 0.8) / 0.2, SHOT, u * 0.9); }
        else if (e.k === 'intercept' || e.k === 'fortfire') { const col = e.side === 'red' ? RED : BLUE; comet(e.from, e.t, e.k === 'intercept' ? 0.1 : 0.02, col, a * 1.2, u * 0.42); if (a > 0.85 && (e.k === 'fortfire' || e.ok)) impact(e.t, (a - 0.85) / 0.15, col, u * 0.9); }
        else if (e.k === 'battle') { if (a > 0.3) { impact(e.t, (a - 0.3) / 0.7, [255, 179, 107], u * 1.7); sp(SPN, at(e.t, 1.018), u * (0.7 + 0.6 * a), DANGER, 0.9, 2); } }
        else if (e.k === 'trap' || e.k === 'breach' || e.k === 'fortdown') { if (a > 0.25) { impact(e.t, (a - 0.25) / 0.75, e.k === 'trap' ? DANGER : GOLD, u * 1.5); sp(SPN, at(e.t, 1.02), u * (1 + a * 1.2), e.k === 'trap' ? DANGER : GOLD, 0.9, 2); } }
        else if ((e.k === 'capture' || e.k === 'flip') && map.dcs[e.dc]) sp(SPN, at(map.dcs[e.dc].t, 1.02), u * (2 + 4 * a), GOLD, 1 - a * 0.7, 1);
      }
      for (const t of opts.rings || []) sp(SPN, at(t, 1.02), u * 2.6, [255, 211, 107], 1, 1);
      if (L.length) {
        gl.useProgram(PL); gl.uniformMatrix4fv(gl.getUniformLocation(PL, 'm'), false, new Float32Array(mvp));
        const la = gl.getAttribLocation(PL, 'a'), lc2 = gl.getAttribLocation(PL, 'c');
        gl.bindBuffer(gl.ARRAY_BUFFER, buf.lin); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L), gl.STREAM_DRAW);
        gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 28, 0);
        gl.enableVertexAttribArray(lc2); gl.vertexAttribPointer(lc2, 4, gl.FLOAT, false, 28, 12);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.drawArrays(gl.LINES, 0, L.length / 7); gl.disable(gl.BLEND);
        gl.disableVertexAttribArray(la); gl.disableVertexAttribArray(lc2);
      }
      const batch = (list, additive) => {
        if (!list.length) return;
        gl.useProgram(PP); gl.uniformMatrix4fv(gl.getUniformLocation(PP, 'm'), false, new Float32Array(mvp)); gl.uniform3f(gl.getUniformLocation(PP, 'e'), eye[0], eye[1], eye[2]);
        const la = gl.getAttribLocation(PP, 'a'), ls = gl.getAttribLocation(PP, 's'), lc3 = gl.getAttribLocation(PP, 'c'), lk = gl.getAttribLocation(PP, 'k');
        gl.bindBuffer(gl.ARRAY_BUFFER, buf.spr); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STREAM_DRAW);
        gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 36, 0);
        gl.enableVertexAttribArray(ls); gl.vertexAttribPointer(ls, 1, gl.FLOAT, false, 36, 12);
        gl.enableVertexAttribArray(lc3); gl.vertexAttribPointer(lc3, 4, gl.FLOAT, false, 36, 16);
        gl.enableVertexAttribArray(lk); gl.vertexAttribPointer(lk, 1, gl.FLOAT, false, 36, 32);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false); gl.drawArrays(gl.POINTS, 0, list.length / 9); gl.depthMask(true);
        gl.disable(gl.BLEND); for (const l of [la, ls, lc3, lk]) gl.disableVertexAttribArray(l);
      };
      batch(SPN, false); batch(SPA, true);
      gl.viewport(0, 0, W, Hh);
    }
    // screen (canvas px) of a tile, or null when it is on the far side
    function project(t) {
      if (!mvp || !T) return null; const p = at(t, 1.0);
      const x = mvp[0] * p[0] + mvp[4] * p[1] + mvp[8] * p[2] + mvp[12], y = mvp[1] * p[0] + mvp[5] * p[1] + mvp[9] * p[2] + mvp[13], w = mvp[3] * p[0] + mvp[7] * p[1] + mvp[11] * p[2] + mvp[15];
      const toEye = [eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]]; if (toEye[0] * p[0] + toEye[1] * p[1] + toEye[2] * p[2] < 0) return null;
      return [(x / w * 0.5 + 0.5) * canvas.width, (1 - (y / w * 0.5 + 0.5)) * canvas.height];
    }
    // tile under a canvas pixel (ray against the unit sphere), or -1
    function pick(cx, cy) {
      if (!T || !mvp) return -1;
      const nx = (cx / canvas.width) * 2 - 1, ny = 1 - (cy / canvas.height) * 2, f = 1 / TANH, asp = canvas.width / canvas.height;
      let d = [nx * asp / f, ny / f, -1]; const dl = Math.hypot(d[0], d[1], d[2]); d = [d[0] / dl, d[1] / dl, d[2] / dl];
      // view space: eye at origin, sphere centre at (0,0,-dist)
      const C = [0, 0, -cam.dist], b = d[0] * C[0] + d[1] * C[1] + d[2] * C[2], disc = b * b - (cam.dist * cam.dist - 1);
      if (disc < 0) return -1; const s = b - Math.sqrt(disc); let v = [d[0] * s - C[0], d[1] * s - C[1], d[2] * s - C[2]];
      // back to world: undo rotX(pitch) then rotY(yaw)
      const cp = Math.cos(cam.pitch), sp2 = Math.sin(cam.pitch); v = [v[0], cp * v[1] + sp2 * v[2], -sp2 * v[1] + cp * v[2]];
      const cy2 = Math.cos(cam.yaw), sy = Math.sin(cam.yaw); v = [cy2 * v[0] - sy * v[2], v[1], sy * v[0] + cy2 * v[2]];
      let best = -1, bd = -2; for (let t = 0; t < T.N; t++) { const q = T.pos[3 * t] * v[0] + T.pos[3 * t + 1] * v[1] + T.pos[3 * t + 2] * v[2]; if (q > bd) { bd = q; best = t; } }
      return best;
    }
    return { draw, pick, project, rotate, grab, release, zoom, reset, face, watch, update, cam };
  }
  G.CWGlobe = { create };
})(typeof window !== 'undefined' ? window : globalThis);
