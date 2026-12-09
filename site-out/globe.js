// Cyber War World: the globe view (MAP_GROWTH stages 4-5). A small dependency-free WebGL renderer: the icosahedral hex
// grid from topo.js drawn as lit cell polygons tinted by owner, the wall belt while it is up, units and datacenters as
// sprites on the surface, and strikes / hacks as great-circle arcs. Drag to rotate, pinch or wheel to zoom, tap a cell for
// its tooltip. It only redraws when something changed, so an iPhone stays cool. Plain script: window.CWGlobe.
(function (G) {
  'use strict';
  const TER = { p: [44, 107, 68], f: [35, 85, 54], m: [70, 98, 82], d: [140, 122, 78], u: [23, 48, 73], '.': [10, 24, 36] };
  const RED = [255, 107, 74], BLUE = [61, 220, 255], GOLD = [226, 177, 90], SHOT = [255, 200, 87], DANGER = [255, 93, 74];
  const VS = 'attribute vec3 p;attribute vec4 c;uniform mat4 m;uniform vec3 l;varying vec4 vc;varying float sh;void main(){vc=c;sh=0.5+0.5*max(dot(normalize(p),l),0.0);gl_Position=m*vec4(p,1.0);}';
  const FS = 'precision mediump float;varying vec4 vc;varying float sh;void main(){gl_FragColor=vec4(vc.rgb*sh,1.0);}';
  // sprites: a = (x, y, z), s = size px, c = rgba, k = shape (0 disc, 1 ring, 2 diamond, 3 square); hidden behind the globe
  const PVS = 'attribute vec3 a;attribute float s;attribute vec4 c;attribute float k;uniform mat4 m;uniform vec3 e;varying vec4 vc;varying float vk;void main(){vc=c;vk=k;float f=dot(normalize(a),normalize(e-a));gl_Position=m*vec4(a,1.0);gl_PointSize=f>0.03?s:0.0;}';
  const PFS = 'precision mediump float;varying vec4 vc;varying float vk;void main(){vec2 q=gl_PointCoord*2.0-1.0;float r=length(q);if(vk<0.5){if(r>1.0)discard;gl_FragColor=vec4(vc.rgb*(r>0.78?0.55:1.0),vc.a);}else if(vk<1.5){if(r>1.0||r<0.7)discard;gl_FragColor=vc;}else if(vk<2.5){if(abs(q.x)+abs(q.y)>1.0)discard;gl_FragColor=vec4(vc.rgb*(abs(q.x)+abs(q.y)>0.75?0.5:1.0),vc.a);}else{if(max(abs(q.x),abs(q.y))>0.95)discard;gl_FragColor=vec4(vc.rgb*(max(abs(q.x),abs(q.y))>0.7?0.45:1.0),vc.a);}}';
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

  function create(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: false }) || canvas.getContext('experimental-webgl');
    if (!gl) return null;
    const P = prog(gl, VS, FS), PP = prog(gl, PVS, PFS), PL = prog(gl, LVS, LFS);
    const cam = { yaw: 0, pitch: 0.25, dist: 2.9 };
    let T = null, map = null, mesh = null, cellVerts = null, ownerKey = '', mvp = null, eye = [0, 0, 3];
    const buf = { pos: gl.createBuffer(), col: gl.createBuffer(), spr: gl.createBuffer(), lin: gl.createBuffer() };
    // ---- the cell mesh (one fan per cell; corners = centroids of the cell and two consecutive neighbours) ----
    function setMap(m) {
      if (map === m) return; map = m; T = G.CWTopo.build(m.topo); ownerKey = '';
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
          const s = 0.985; // a hairline gap between cells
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
      const half = T.front.half, col = mesh.col, H = new Set(hl || []);
      for (let i = 0; i < T.N; i++) {
        const ter = map.terrain[i], base = TER[ter] || TER.p, o = +f.owner[i]; let c = base;
        if (o === 1) c = lerp3(base, RED, 0.42); else if (o === 2) c = lerp3(base, BLUE, 0.36);
        if (f.wall && half[i] === 0) c = (i % 3) ? [226, 177, 90] : [120, 90, 40];
        if (H.has(i)) c = lerp3(c, [255, 255, 255], 0.55);
        const shade = 0.94 + ((i * 2654435761) >>> 0) % 13 / 100;
        for (let v = cellVerts[i]; v < cellVerts[i + 1]; v++) { col[4 * v] = Math.min(255, c[0] * shade); col[4 * v + 1] = Math.min(255, c[1] * shade); col[4 * v + 2] = Math.min(255, c[2] * shade); col[4 * v + 3] = 255; }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.col); gl.bufferSubData(gl.ARRAY_BUFFER, 0, col);
    }
    const at = (t, lift) => [T.pos[3 * t] * lift, T.pos[3 * t + 1] * lift, T.pos[3 * t + 2] * lift];
    function slerpArc(a, b, k, h) { // point k of a great-circle arc from tile a to b, lifted by h * sin(pi k)
      const A = at(a, 1), B = at(b, 1); let d = A[0] * B[0] + A[1] * B[1] + A[2] * B[2]; d = Math.max(-1, Math.min(1, d));
      const w = Math.acos(d); let p;
      if (w < 1e-4) p = A;
      else if (w > Math.PI - 1e-3) { // antipodal (HQ to HQ on the globe): any great circle works, so go over the pole side
        let P = [-A[2], 0, A[0]]; let pl = Math.hypot(P[0], P[1], P[2]); if (pl < 1e-6) { P = [0, -A[2], A[1]]; pl = Math.hypot(P[0], P[1], P[2]); }
        P = [P[0] / pl, P[1] / pl, P[2] / pl]; const N = [A[1] * P[2] - A[2] * P[1], A[2] * P[0] - A[0] * P[2], A[0] * P[1] - A[1] * P[0]];
        const c = Math.cos(Math.PI * k), sn = Math.sin(Math.PI * k); p = [A[0] * c + N[0] * sn, A[1] * c + N[1] * sn, A[2] * c + N[2] * sn];
      } else { const s = Math.sin(w), x = Math.sin((1 - k) * w) / s, y = Math.sin(k * w) / s; p = [A[0] * x + B[0] * y, A[1] * x + B[1] * y, A[2] * x + B[2] * y]; }
      const r = 1.012 + h * Math.sin(Math.PI * k); return [p[0] * r, p[1] * r, p[2] * r];
    }
    function size() {
      const d = Math.min(2, G.devicePixelRatio || 1), r = canvas.getBoundingClientRect(), w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      return d;
    }
    function draw(rep, fi, anim, opts = {}) {
      setMap(rep.map); const f = rep.frames[fi]; if (!f) return;
      size(); gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0.027, 0.063, 0.094, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      const V = mul(trans(-cam.dist), mul(rotX(cam.pitch), rotY(cam.yaw)));
      mvp = mul(persp(0.75, canvas.width / canvas.height, 0.05, 20), V);
      eye = [-Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, Math.sin(cam.pitch) * cam.dist, Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist]; // camera in world space
      paint(f, opts.highlight);
      gl.useProgram(P);
      gl.uniformMatrix4fv(gl.getUniformLocation(P, 'm'), false, new Float32Array(mvp));
      const el = Math.hypot(eye[0] + 0.6, eye[1] + 0.9, eye[2]); gl.uniform3f(gl.getUniformLocation(P, 'l'), (eye[0] + 0.6) / el, (eye[1] + 0.9) / el, eye[2] / el);
      const lp = gl.getAttribLocation(P, 'p'), lc = gl.getAttribLocation(P, 'c');
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.col); gl.enableVertexAttribArray(lc); gl.vertexAttribPointer(lc, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.disable(gl.CULL_FACE); // the depth test hides the far side
      gl.drawArrays(gl.TRIANGLES, 0, mesh.n);
      gl.disableVertexAttribArray(lp); gl.disableVertexAttribArray(lc);
      // ---- lines: arcs for strikes and hacks ----
      const L = [], cl = (c, a) => [c[0] / 255, c[1] / 255, c[2] / 255, a];
      const push = (p, c) => L.push(p[0], p[1], p[2], c[0], c[1], c[2], c[3]);
      const heads = [];
      for (const e of f.events || []) {
        let a = null, b = null, col = SHOT, h = 0.05;
        if (e.k === 'hack' || e.k === 'disrupt') { a = e.from != null && map.dcs[e.from] ? map.dcs[e.from].t : null; b = e.k === 'hack' ? (map.dcs[e.dc] || {}).t : e.to != null && map.dcs[e.to] ? map.dcs[e.to].t : null; col = e.side === 'red' ? RED : BLUE; h = 0.12; }
        else if (e.k === 'intercept' || e.k === 'fortfire') { a = e.from; b = e.t; col = e.side === 'red' ? RED : BLUE; h = e.k === 'intercept' ? 0.08 : 0.02; } // SAM / gunner-nest tracers (FORTIFY)
        else if (e.k === 'missile') { a = e.from; b = e.t; h = 0.18; } else if (e.k === 'drone' || e.k === 'fire') { a = e.from; b = e.t; h = 0.03; }
        if (a == null || b == null) continue;
        const S = 24, upto = Math.max(1, Math.round(S * Math.min(1, anim * 1.2)));
        for (let k = 0; k < upto; k++) { push(slerpArc(a, b, k / S, h), cl(col, 0.95)); push(slerpArc(a, b, (k + 1) / S, h), cl(col, 0.95)); }
        heads.push([slerpArc(a, b, upto / S, h), col, anim < 0.9 ? 1 : 2]);
      }
      if (L.length) {
        gl.useProgram(PL); gl.uniformMatrix4fv(gl.getUniformLocation(PL, 'm'), false, new Float32Array(mvp));
        const la = gl.getAttribLocation(PL, 'a'), lc2 = gl.getAttribLocation(PL, 'c');
        gl.bindBuffer(gl.ARRAY_BUFFER, buf.lin); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L), gl.STREAM_DRAW);
        gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 28, 0);
        gl.enableVertexAttribArray(lc2); gl.vertexAttribPointer(lc2, 4, gl.FLOAT, false, 28, 12);
        gl.drawArrays(gl.LINES, 0, L.length / 7);
        gl.disableVertexAttribArray(la); gl.disableVertexAttribArray(lc2);
      }
      // ---- sprites: datacenters, unit stacks, strike heads, battles, highlight rings ----
      const SP = [], px = Math.max(5, canvas.height / (cam.dist * 34)); // sprite scale follows zoom
      const sp = (p, s, c, a, k) => SP.push(p[0], p[1], p[2], s, c[0] / 255, c[1] / 255, c[2] / 255, a, k);
      map.dcs.forEach((d, i) => { const s = f.dcs[i]; if (!s) return; const o = s[0]; sp(at(d.t, 1.01), px * 2.1, o === 1 ? RED : o === 2 ? BLUE : GOLD, 1, 3); sp(at(d.t, 1.012), px * 1.1, s[4] ? [90, 107, 122] : GOLD, 1, 2); });
      if (f.forts) { const RD = G.CWRender; for (const row of f.forts) { if (RD && RD.trapVisible && !RD.trapVisible(row, opts.trapView)) continue; const c = row[1] === 1 ? RED : BLUE; sp(at(row[3], 1.012), px * 0.95, row[5] > 0 ? [138, 155, 170] : c.map((v) => Math.round(v * 0.7)), 0.95, 3); } } // structures (FORTIFY): small squares under the units
      const stacks = new Map(); for (const u of f.units) { const k = u[1] + ':' + u[3]; stacks.set(k, (stacks.get(k) || 0) + 1); }
      for (const [k, n] of stacks) { const [side, t] = k.split(':').map(Number); sp(at(t, 1.015), px * (n > 1 ? 1.5 : 1.15), side === 1 ? RED : BLUE, 1, 0); }
      for (const [p, c, kind] of heads) sp(p, kind === 1 ? px * 0.9 : px * 2.4, kind === 1 ? [255, 255, 255] : c, 1, kind === 1 ? 0 : 1);
      for (const e of f.events || []) if ((e.k === 'trap' || e.k === 'breach' || e.k === 'fortdown') && anim > 0.3) sp(at(e.t, 1.02), px * (1 + anim * 1.2), e.k === 'trap' ? DANGER : GOLD, 0.9, 2);
      for (const e of f.events || []) if (e.k === 'battle' && anim > 0.3) sp(at(e.t, 1.02), px * (1 + anim * 1.4), DANGER, 0.9, 2);
      for (const e of f.events || []) if ((e.k === 'capture' || e.k === 'flip') && map.dcs[e.dc]) sp(at(map.dcs[e.dc].t, 1.02), px * (2 + 4 * anim), GOLD, 1, 1);
      for (const t of opts.rings || []) sp(at(t, 1.02), px * 2.6, [255, 211, 107], 1, 1);
      if (SP.length) {
        gl.useProgram(PP); gl.uniformMatrix4fv(gl.getUniformLocation(PP, 'm'), false, new Float32Array(mvp)); gl.uniform3f(gl.getUniformLocation(PP, 'e'), eye[0], eye[1], eye[2]);
        const la = gl.getAttribLocation(PP, 'a'), ls = gl.getAttribLocation(PP, 's'), lc3 = gl.getAttribLocation(PP, 'c'), lk = gl.getAttribLocation(PP, 'k');
        gl.bindBuffer(gl.ARRAY_BUFFER, buf.spr); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(SP), gl.STREAM_DRAW);
        gl.enableVertexAttribArray(la); gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 36, 0);
        gl.enableVertexAttribArray(ls); gl.vertexAttribPointer(ls, 1, gl.FLOAT, false, 36, 12);
        gl.enableVertexAttribArray(lc3); gl.vertexAttribPointer(lc3, 4, gl.FLOAT, false, 36, 16);
        gl.enableVertexAttribArray(lk); gl.vertexAttribPointer(lk, 1, gl.FLOAT, false, 36, 32);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.POINTS, 0, SP.length / 9);
        gl.disable(gl.BLEND);
        for (const l of [la, ls, lc3, lk]) gl.disableVertexAttribArray(l);
      }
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
      const nx = (cx / canvas.width) * 2 - 1, ny = 1 - (cy / canvas.height) * 2, f = 1 / Math.tan(0.75 / 2), asp = canvas.width / canvas.height;
      let d = [nx * asp / f, ny / f, -1]; const dl = Math.hypot(d[0], d[1], d[2]); d = [d[0] / dl, d[1] / dl, d[2] / dl];
      // view space: eye at origin, sphere centre at (0,0,-dist)
      const C = [0, 0, -cam.dist], b = d[0] * C[0] + d[1] * C[1] + d[2] * C[2], disc = b * b - (cam.dist * cam.dist - 1);
      if (disc < 0) return -1; const s = b - Math.sqrt(disc); let v = [d[0] * s - C[0], d[1] * s - C[1], d[2] * s - C[2]];
      // back to world: undo rotX(pitch) then rotY(yaw)
      const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch); v = [v[0], cp * v[1] + sp * v[2], -sp * v[1] + cp * v[2]];
      const cy2 = Math.cos(cam.yaw), sy = Math.sin(cam.yaw); v = [cy2 * v[0] - sy * v[2], v[1], sy * v[0] + cy2 * v[2]];
      let best = -1, bd = -2; for (let t = 0; t < T.N; t++) { const q = T.pos[3 * t] * v[0] + T.pos[3 * t + 1] * v[1] + T.pos[3 * t + 2] * v[2]; if (q > bd) { bd = q; best = t; } }
      return best;
    }
    function rotate(dx, dy) { const k = 2.2 / Math.max(200, canvas.height) * (cam.dist - 1); cam.yaw += dx * k; cam.pitch = Math.max(-1.45, Math.min(1.45, cam.pitch + dy * k)); }
    function zoom(f) { cam.dist = Math.max(1.25, Math.min(5, 1 + (cam.dist - 1) / f)); }
    function reset() { cam.yaw = 0; cam.pitch = 0.25; cam.dist = 2.9; }
    function face(t) { const p = at(t, 1); cam.yaw = Math.atan2(-p[0], p[2]); cam.pitch = Math.asin(Math.max(-1, Math.min(1, p[1]))); }
    return { draw, pick, project, rotate, zoom, reset, face, cam };
  }
  G.CWGlobe = { create };
})(typeof window !== 'undefined' ? window : globalThis);
