// Northlight Curling — a complete 3D curling game in the browser.
// You throw red stones against a yellow AI skip over four ends on a winter
// sheet under string lights. Aim, charge, release, sweep. Closest to the
// button scores; the hammer (last stone) passes to the team that did not score.
'use strict';

// ---------------------------------------------------------------- constants
const SHEET_W = 4.75;          // metres, real curling sheet width
const SHEET_L = 45;            // metres of ice we draw
const HOUSE_Z = 17.37;         // tee (button) distance from the hack
const HOUSE_R = 1.83;          // 12-foot ring radius
const STONE_R = 0.145;
const HOG_Z = 10.06;           // far hog line from the hack
const BACK_Z = HOUSE_Z + 1.83; // back line
const STONES_PER_END = 8;
const ENDS = 4;
const FRICTION = 0.115;        // m/s^2 of ice deceleration
const SWEEP_FACTOR = 0.55;     // friction multiplier while sweeping

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');           // start | play | end (screenshots)
let seed = Number(params.get('seed') || 7);
function rand() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }

// ------------------------------------------------------------------- audio
let audioCtx = null, muted = false;
function beep(freq, dur, type, gain) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(gain || 0.08, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (e) { /* sound is decoration */ }
}
const sfx = {
  throwStone: () => beep(180, 0.25, 'triangle', 0.05),
  hit: (v) => beep(90 + v * 60, 0.18, 'square', Math.min(0.16, 0.04 + v * 0.1)),
  score: () => { beep(660, 0.18, 'sine', 0.09); setTimeout(() => beep(880, 0.28, 'sine', 0.09), 140); },
  sweep: () => beep(1200 + Math.random() * 500, 0.05, 'sawtooth', 0.012),
};

// ---------------------------------------------------------------- renderer
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1a33);
scene.fog = new THREE.Fog(0x0a1a33, 55, 130);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 300);

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

scene.add(new THREE.HemisphereLight(0xbfe0ff, 0x2a3c5e, 0.55));
const sun = new THREE.DirectionalLight(0xfff2d8, 0.85);
sun.position.set(14, 26, -6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -16; sun.shadow.camera.right = 16;
sun.shadow.camera.top = 34; sun.shadow.camera.bottom = -14;
scene.add(sun);
const glow = new THREE.PointLight(0xffc37a, 0.7, 60);
glow.position.set(0, 7, 14); scene.add(glow);

// ------------------------------------------------------------- ice texture
function iceTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 2048;
  const x = c.getContext('2d');
  const px = (mx) => (mx / SHEET_W + 0.5) * c.width;         // sheet x -> canvas
  const pz = (mz) => (1 - (mz + 6) / SHEET_L) * c.height;    // sheet z -> canvas
  const sx = c.width / SHEET_W, sz = c.height / SHEET_L;
  const grad = x.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, '#b9dcf8'); grad.addColorStop(0.5, '#93c2ec'); grad.addColorStop(1, '#7fb0e2');
  x.fillStyle = grad; x.fillRect(0, 0, c.width, c.height);
  // pebbled ice speckle + skate scratches
  for (let i = 0; i < 5200; i++) {
    x.fillStyle = `rgba(255,255,255,${0.05 + rand() * 0.16})`;
    x.fillRect(rand() * c.width, rand() * c.height, 2, 2);
  }
  x.strokeStyle = 'rgba(255,255,255,0.20)'; x.lineWidth = 1;
  for (let i = 0; i < 130; i++) {
    const a = rand() * c.width, b = rand() * c.height;
    x.beginPath(); x.moveTo(a, b); x.lineTo(a + (rand() - 0.5) * 26, b + 30 + rand() * 90); x.stroke();
  }
  // house rings
  const ring = (r, col) => { x.fillStyle = col; x.beginPath();
    x.ellipse(px(0), pz(HOUSE_Z), r * sx, r * sz, 0, 0, Math.PI * 2); x.fill(); };
  ring(1.83, '#1c4fb8'); ring(1.22, '#f4f9ff'); ring(0.61, '#d92c1c'); ring(0.15, '#f4f9ff');
  // lines: hog, tee, back, centre
  const line = (z, col, w) => { x.fillStyle = col; x.fillRect(0, pz(z) - w / 2, c.width, w); };
  line(HOG_Z, '#d92c1c', 5); line(HOUSE_Z, '#33548c', 3); line(BACK_Z, '#33548c', 4);
  line(0, '#33548c', 3);
  x.fillStyle = 'rgba(51,84,140,0.55)'; x.fillRect(px(0) - 1.5, 0, 3, c.height);
  // hack
  x.fillStyle = '#22314d'; x.fillRect(px(-0.28), pz(-0.25), 0.56 * sx, 0.3 * sz);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  return tex;
}

const ice = new THREE.Mesh(
  new THREE.PlaneGeometry(SHEET_W, SHEET_L),
  new THREE.MeshStandardMaterial({ map: iceTexture(), color: 0xa8c4e4, roughness: 0.32, metalness: 0.05 }));
ice.rotation.x = -Math.PI / 2;
ice.position.z = SHEET_L / 2 - 6;
ice.receiveShadow = true;
scene.add(ice);

// snow ground around the sheet
const snow = new THREE.Mesh(
  new THREE.PlaneGeometry(240, 240),
  new THREE.MeshStandardMaterial({ color: 0xafc3dc, roughness: 1 }));
snow.rotation.x = -Math.PI / 2; snow.position.y = -0.06; snow.position.z = 16;
snow.receiveShadow = true;
scene.add(snow);

// ------------------------------------------------------- arena dressing
const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.9 });
const darkWood = new THREE.MeshStandardMaterial({ color: 0x5e3c20, roughness: 0.95 });
function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  scene.add(m); return m;
}
// side boards with a snow cap
for (const side of [-1, 1]) {
  box(0.18, 0.55, SHEET_L, woodMat, side * (SHEET_W / 2 + 0.35), 0.27, SHEET_L / 2 - 6);
  box(0.3, 0.12, SHEET_L, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }),
    side * (SHEET_W / 2 + 0.35), 0.6, SHEET_L / 2 - 6);
}
// banners on the boards
function bannerTexture(text, sub) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 192;
  const x = c.getContext('2d');
  x.fillStyle = '#173a75'; x.fillRect(0, 0, 512, 192);
  x.strokeStyle = '#7fc4ff'; x.lineWidth = 6; x.strokeRect(10, 10, 492, 172);
  x.fillStyle = '#ffffff'; x.textAlign = 'center';
  x.font = '800 52px sans-serif'; x.fillText(text, 256, 88);
  x.font = '600 34px sans-serif'; x.fillStyle = '#bfe0ff'; x.fillText(sub, 256, 145);
  return new THREE.CanvasTexture(c);
}
const banners = [
  ['NORTHLIGHT', 'CURLING CLUB ❄', -1, 6], ['WINTER LEAGUE', 'FOUR ENDS', 1, 11],
  ['SWEEP HARD', 'HURRY! HURRY!', -1, 17], ['PEBBLED ICE', 'FRESH SHEET', 1, 22],
];
for (const [t, s, side, z] of banners) {
  const b = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.7),
    new THREE.MeshStandardMaterial({ map: bannerTexture(t, s), roughness: 0.85 }));
  b.position.set(side * (SHEET_W / 2 + 0.9), 1.25, z);
  b.rotation.y = side < 0 ? Math.PI / 2.6 : -Math.PI / 2.6;
  scene.add(b);
  box(0.09, 2.4, 0.09, darkWood, side * (SHEET_W / 2 + 1.15), 1.2, z - 2.1);
  box(0.09, 2.4, 0.09, darkWood, side * (SHEET_W / 2 + 1.15), 1.2, z + 2.1);
}
// pine trees with snow
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a2f1a, roughness: 1 });
const pineMat = new THREE.MeshStandardMaterial({ color: 0x1e5c3a, roughness: 1 });
const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4faff, roughness: 1 });
function pine(x, z, s) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.09 * s, 0.13 * s, 0.8 * s, 7), trunkMat);
  trunk.position.y = 0.4 * s; g.add(trunk);
  for (let i = 0; i < 3; i++) {
    const r = (1.15 - i * 0.3) * s, y = (1.0 + i * 0.72) * s;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, 1.25 * s, 9), pineMat);
    cone.position.y = y; cone.castShadow = true; g.add(cone);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.72, 0.5 * s, 9), snowMat);
    cap.position.y = y + 0.42 * s; g.add(cap);
  }
  g.position.set(x, 0, z); scene.add(g);
}
for (let i = 0; i < 26; i++) {
  const side = i % 2 ? 1 : -1;
  pine(side * (7.2 + rand() * 6), -4 + rand() * 38, 0.65 + rand() * 1.0);
}
// string lights across the sheet
const bulbGeo = new THREE.SphereGeometry(0.038, 8, 8);
const bulbMats = [0xffd98a, 0xff9a7a, 0x9ad1ff, 0xb8ffb0].map((col) =>
  new THREE.MeshBasicMaterial({ color: col }));
for (let row = 0; row < 6; row++) {
  const z = 1 + row * 5.2;
  for (let i = 0; i <= 16; i++) {
    const t = i / 16, x = -4.6 + t * 9.2;
    const y = 4.4 - Math.sin(t * Math.PI) * 0.85;
    const bulb = new THREE.Mesh(bulbGeo, bulbMats[(i + row) % 4]);
    bulb.position.set(x, y, z); scene.add(bulb);
  }
  box(0.1, 4.6, 0.1, darkWood, -4.7, 2.3, z);
  box(0.1, 4.6, 0.1, darkWood, 4.7, 2.3, z);
}

// ------------------------------------------------------------------ stones
const granite = new THREE.MeshStandardMaterial({ color: 0x8d939e, roughness: 0.45, metalness: 0.15 });
const graniteDark = new THREE.MeshStandardMaterial({ color: 0x565d68, roughness: 0.6 });
const handleMats = {
  red: new THREE.MeshStandardMaterial({ color: 0xd92c1c, roughness: 0.35 }),
  yellow: new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.35 }),
};
function makeStoneMesh(team) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(STONE_R, STONE_R * 0.92, 0.115, 28), granite);
  body.position.y = 0.058; body.castShadow = true; g.add(body);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(STONE_R * 1.005, STONE_R * 1.005, 0.035, 28), graniteDark);
  band.position.y = 0.045; g.add(band);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(STONE_R * 0.82, STONE_R * 0.95, 0.03, 28),
    new THREE.MeshStandardMaterial({ color: 0xaab1bc, roughness: 0.35 }));
  top.position.y = 0.128; g.add(top);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.07, 10), graniteDark);
  post.position.y = 0.17; g.add(post);
  const grip = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.021, 10, 20, Math.PI), handleMats[team]);
  grip.position.y = 0.205; grip.castShadow = true; g.add(grip);
  g.scale.setScalar(1.9);
  scene.add(g);
  return g;
}

// brooms that sweep in front of a sliding stone
function makeBroom() {
  const g = new THREE.Group();
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.07, 0.13),
    new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.8 }));
  head.position.y = 0.04; g.add(head);
  const bristles = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.06, 0.13),
    new THREE.MeshStandardMaterial({ color: 0xd8c690, roughness: 1 }));
  bristles.position.y = 0.012; g.add(bristles);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.35, 8),
    new THREE.MeshStandardMaterial({ color: 0x333a45, roughness: 0.5 }));
  shaft.position.set(0, 0.62, -0.3); shaft.rotation.x = 0.45; g.add(shaft);
  g.visible = false; scene.add(g);
  return g;
}
const brooms = [makeBroom(), makeBroom()];

// brush trail: a fading ribbon of swept-ice sparkles behind the stone
const TRAIL_N = 240;
const trailPos = new Float32Array(TRAIL_N * 3);
const trailGeo = new THREE.BufferGeometry();
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
const trail = new THREE.Points(trailGeo, new THREE.PointsMaterial({
  color: 0xffffff, size: 0.09, transparent: true, opacity: 0.85, depthWrite: false }));
trail.frustumCulled = false; scene.add(trail);
let trailHead = 0;
function addTrail(x, z) {
  for (let i = 0; i < 3; i++) {
    trailPos[trailHead * 3] = x + (rand() - 0.5) * 0.3;
    trailPos[trailHead * 3 + 1] = 0.03 + rand() * 0.05;
    trailPos[trailHead * 3 + 2] = z + (rand() - 0.5) * 0.3;
    trailHead = (trailHead + 1) % TRAIL_N;
  }
  trailGeo.attributes.position.needsUpdate = true;
}

// aim guide: dotted line + target ring at the house
const aimGeo = new THREE.BufferGeometry();
const aimPos = new Float32Array(2 * 3);
aimGeo.setAttribute('position', new THREE.BufferAttribute(aimPos, 3));
const aimLine = new THREE.Line(aimGeo, new THREE.LineDashedMaterial({
  color: 0xffffff, dashSize: 0.35, gapSize: 0.25, transparent: true, opacity: 0.9 }));
aimLine.frustumCulled = false; scene.add(aimLine);
const aimRing = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.26, 32),
  new THREE.MeshBasicMaterial({ color: 0xffd21f, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
aimRing.rotation.x = -Math.PI / 2; aimRing.position.y = 0.02; scene.add(aimRing);

// ------------------------------------------------------------------- state
const G = {
  phase: 'menu',            // menu | aim | charge | slide | aiWait | endScore | over
  end: 1, score: { red: 0, yellow: 0 }, hammer: 'red',
  thrown: { red: 0, yellow: 0 }, turn: 'red',
  stones: [],               // {team,x,z,vx,vz,spin,mesh,live}
  aimX: 0, curl: 1, power: 0, chargeDir: 1,
  sweeping: false, aiTimer: 0, msgTimer: 0, camZ: -7,
};
const $ = (id) => document.getElementById(id);
function say(text, hold) { $('message').textContent = text; G.msgTimer = hold || 2.6; }
function refreshHud() {
  $('endVal').textContent = G.end;
  $('scoreRed').textContent = G.score.red;
  $('scoreYellow').textContent = G.score.yellow;
  $('hammerDot').className = 'dot ' + G.hammer;
  $('leftRed').textContent = '× ' + (STONES_PER_END - G.thrown.red);
  $('leftYellow').textContent = '× ' + (STONES_PER_END - G.thrown.yellow);
  $('boxRed').classList.toggle('active', G.turn === 'red' && G.phase !== 'menu');
  $('boxYellow').classList.toggle('active', G.turn === 'yellow' && G.phase !== 'menu');
}
function clearStones() {
  for (const s of G.stones) scene.remove(s.mesh);
  G.stones = [];
}
function spawnStone(team, x, z) {
  const s = { team, x, z, vx: 0, vz: 0, spin: 0, live: true, mesh: makeStoneMesh(team) };
  s.mesh.position.set(x, 0, z);
  G.stones.push(s);
  return s;
}
function nextTurnTeam() {
  // hammer team throws last: the other team leads off, then alternate
  const lead = G.hammer === 'red' ? 'yellow' : 'red';
  const total = G.thrown.red + G.thrown.yellow;
  return total % 2 === 0 ? lead : G.hammer;
}
function beginThrow() {
  if (G.thrown.red >= STONES_PER_END && G.thrown.yellow >= STONES_PER_END) return scoreEnd();
  G.turn = nextTurnTeam();
  refreshHud();
  if (G.turn === 'red') {
    G.phase = 'aim'; G.aimX = 0; G.power = 0;
    say('Your stone, skip — aim, hold, release!', 3.2);
  } else {
    G.phase = 'aiWait'; G.aiTimer = 1.1;
    say('Yellow skip is reading the ice…', 2.2);
  }
}
function launch(team, aimX, power, curl) {
  const s = spawnStone(team, 0, 0);
  const speed = 2.15 + power * 2.6;               // draw weight .. takeout
  const ang = Math.atan2(aimX, HOUSE_Z);
  s.vx = Math.sin(ang) * speed;
  s.vz = Math.cos(ang) * speed;
  s.spin = curl;
  s.moving = true;
  G.thrown[team]++;
  G.phase = 'slide';
  G.active = s;
  sfx.throwStone();
  refreshHud();
}

// ----------------------------------------------------------------- physics
function stepPhysics(dt) {
  let anyMoving = false;
  for (const s of G.stones) {
    if (!s.live) continue;
    const speed = Math.hypot(s.vx, s.vz);
    if (speed > 0.001) {
      anyMoving = true;
      const swept = G.sweeping && s === G.active && s.vz > 0.4;
      const dec = FRICTION * (swept ? SWEEP_FACTOR : 1);
      // curl: lateral bend grows as the stone slows
      const curlAccel = s.spin * 0.028 * Math.max(0, 1.6 - speed);
      s.vx += curlAccel * dt * (swept ? 0.45 : 1);
      const ns = Math.max(0, speed - dec * dt);
      const k = speed > 0 ? ns / speed : 0;
      s.vx *= k; s.vz *= k;
      s.x += s.vx * dt; s.z += s.vz * dt;
      s.mesh.rotation.y += s.spin * dt * 0.9;
      if (s === G.active && speed > 0.5) {
        addTrail(s.x, s.z - 0.25);
        if (swept) { addTrail(s.x, s.z + 0.45); if (Math.random() < 0.3) sfx.sweep(); }
      }
    }
    s.mesh.position.set(s.x, 0, s.z);
  }
  // stone-stone collisions (equal mass, slightly lossy)
  for (let i = 0; i < G.stones.length; i++) for (let j = i + 1; j < G.stones.length; j++) {
    const a = G.stones[i], b = G.stones[j];
    if (!a.live || !b.live) continue;
    const dx = b.x - a.x, dz = b.z - a.z;
    const d2 = dx * dx + dz * dz, min = STONE_R * 2;
    if (d2 > 0.000001 && d2 < min * min) {
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d;
      const push = (min - d) / 2;
      a.x -= nx * push; a.z -= nz * push; b.x += nx * push; b.z += nz * push;
      const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
      if (rel > 0) {
        const imp = rel * 0.96;
        a.vx -= imp * nx; a.vz -= imp * nz;
        b.vx += imp * nx; b.vz += imp * nz;
        b.spin = a.spin * 0.4;
        sfx.hit(Math.min(1, rel));
        say(rel > 1.4 ? '💥 Big takeout!' : 'Stone on stone!', 1.4);
      }
      a.mesh.position.set(a.x, 0, a.z); b.mesh.position.set(b.x, 0, b.z);
    }
  }
  // out of play: past the back line, off the sides, or short of the hog line
  for (const s of G.stones) {
    if (!s.live) continue;
    const stopped = Math.hypot(s.vx, s.vz) < 0.02;
    if (s.z - STONE_R > BACK_Z || Math.abs(s.x) > SHEET_W / 2) {
      if (stopped || s.z > BACK_Z + 1.2 || Math.abs(s.x) > SHEET_W / 2 + 0.4) retire(s, 'Out of play!');
    } else if (stopped && s.z + STONE_R < HOG_Z && s.z > 1) {
      retire(s, 'Short of the hog line — removed.');
    }
  }
  return anyMoving;
}
function retire(s, why) {
  if (!s.live) return;
  s.live = false; s.vx = s.vz = 0;
  if (s === G.active) say(why, 1.8);
  // slide the dead stone off to the boards
  s.deadX = (s.x >= 0 ? 1 : -1) * (SHEET_W / 2 + 1.1);
}
function settleDead(dt) {
  for (const s of G.stones) {
    if (s.live || s.deadX === undefined) continue;
    s.x += (s.deadX - s.x) * Math.min(1, dt * 2.2);
    s.mesh.position.x = s.x;
  }
}

// ---------------------------------------------------------------------- AI
function aiThrow() {
  // Yellow reads the house: draw to the button, or hit the shot stone.
  const inHouse = G.stones.filter((s) => s.live && distToButton(s) < HOUSE_R + STONE_R);
  const shot = inHouse.sort((a, b) => distToButton(a) - distToButton(b))[0];
  const skill = 0.16;                       // aim error scale (metres)
  let aimX, power;
  if (shot && shot.team === 'red' && rand() < 0.72) {
    aimX = shot.x + (rand() - 0.5) * skill * 2;
    power = 0.62 + rand() * 0.2;           // takeout weight
    say('Yellow goes for the takeout!', 1.8);
  } else {
    aimX = (rand() - 0.5) * skill * 2.4;
    power = 0.34 + rand() * 0.14;          // draw weight
    say('Yellow draws toward the button…', 1.8);
  }
  launch('yellow', aimX, power, rand() < 0.5 ? -1 : 1);
}
function distToButton(s) { return Math.hypot(s.x, s.z - HOUSE_Z); }

// ------------------------------------------------------------------ scoring
function scoreEnd() {
  G.phase = 'endScore';
  const inHouse = G.stones.filter((s) => s.live && distToButton(s) <= HOUSE_R + STONE_R * 0.4)
    .sort((a, b) => distToButton(a) - distToButton(b));
  let text;
  if (!inHouse.length) {
    text = `End ${G.end} blanked — no score. Hammer stays.`;
  } else {
    const winner = inHouse[0].team;
    let pts = 0;
    for (const s of inHouse) { if (s.team === winner) pts++; else break; }
    G.score[winner] += pts;
    G.hammer = winner === 'red' ? 'yellow' : 'red';
    text = `${winner === 'red' ? '🔴 Red' : '🟡 Yellow'} scores ${pts} in end ${G.end}!`;
    if (winner === 'red') sfx.score();
  }
  say(text, 4.2);
  refreshHud();
  setTimeout(() => {
    if (G.end >= ENDS) return gameOver();
    G.end++; G.thrown = { red: 0, yellow: 0 };
    clearStones(); refreshHud(); beginThrow();
  }, SHOT ? 60000 : 3600);
}
function gameOver() {
  G.phase = 'over';
  const r = G.score.red, y = G.score.yellow;
  const title = r > y ? '🏆 RED WINS THE BONSPIEL!' : r < y ? 'Yellow takes the trophy' : 'A dead-even draw!';
  $('overlay').classList.remove('hidden');
  $('overlay').querySelector('h1').innerHTML = title;
  $('overlay').querySelector('p').textContent =
    `Final score after ${ENDS} ends: Red ${r} – ${y} Yellow. ` +
    (r > y ? 'The string lights are yours tonight, skip.' : 'Shake hands and run it back.');
  $('playBtn').textContent = '↻  PLAY AGAIN';
  say('', 0.1);
}
function startMatch() {
  G.end = 1; G.score = { red: 0, yellow: 0 }; G.hammer = 'red';
  G.thrown = { red: 0, yellow: 0 };
  clearStones();
  $('overlay').classList.add('hidden');
  refreshHud(); beginThrow();
}

// ------------------------------------------------------------------- input
const keys = {};
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Space') { e.preventDefault(); pressDown(); }
  if (e.code === 'KeyQ') G.curl = -1;
  if (e.code === 'KeyE') G.curl = 1;
  if (e.code === 'KeyM') { muted = !muted; $('soundVal').textContent = muted ? '🔇' : '🔊'; }
  if (e.code === 'Enter' && (G.phase === 'menu' || G.phase === 'over')) startMatch();
});
addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Space') pressUp();
});
let mouseDown = false;
canvas.addEventListener('pointerdown', (e) => { mouseDown = true; pressDown(); });
addEventListener('pointerup', () => { if (mouseDown) { mouseDown = false; pressUp(); } });
addEventListener('pointermove', (e) => {
  if (G.phase === 'aim' || G.phase === 'charge') {
    G.aimX = THREE.MathUtils.clamp((e.clientX / innerWidth - 0.5) * 4.4, -2.1, 2.1);
  }
});
function pressDown() {
  if (G.phase === 'aim') { G.phase = 'charge'; G.power = 0; G.chargeDir = 1; }
  else if (G.phase === 'slide') G.sweeping = true;
}
function pressUp() {
  if (G.phase === 'charge') launch('red', G.aimX, G.power, G.curl);
  G.sweeping = false;
}
$('sweepBtn').addEventListener('pointerdown', (e) => { e.stopPropagation(); pressDown(); });
$('sweepBtn').addEventListener('pointerup', pressUp);
$('playBtn').addEventListener('click', startMatch);

// ------------------------------------------------------------- camera work
function updateCamera(dt, t) {
  let tx = 0, ty = 4.2, tz = -5.6, lx = 0, lz = 12;
  if (G.phase === 'slide' && G.active) {
    const s = G.active;
    tz = Math.min(s.z - 4.6, 13.2); ty = 3.1; tx = s.x * 0.55;
    lx = s.x * 0.8; lz = s.z + 6;
  } else if (G.phase === 'menu' || G.phase === 'over') {
    tx = Math.sin(t * 0.14) * 3.4; ty = 5.4; tz = -6.5; lz = 15;
  } else if (G.phase === 'endScore') {
    ty = 9.5; tz = 6.5; lz = HOUSE_Z;
  }
  const k = Math.min(1, dt * 2.4);
  camera.position.x += (tx - camera.position.x) * k;
  camera.position.y += (ty - camera.position.y) * k;
  camera.position.z += (tz - camera.position.z) * k;
  camera.lookAt(lx, 0.2, lz);
}
camera.position.set(0, 4.2, -5.6);

// -------------------------------------------------------------------- loop
let last = performance.now(), stillTime = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const t = now / 1000;

  if (keys.ArrowLeft) G.aimX = Math.max(-2.1, G.aimX - dt * 1.6);
  if (keys.ArrowRight) G.aimX = Math.min(2.1, G.aimX + dt * 1.6);

  if (G.phase === 'charge') {
    G.power += G.chargeDir * dt * 0.85;
    if (G.power >= 1) { G.power = 1; G.chargeDir = -1; }
    if (G.power <= 0) { G.power = 0; G.chargeDir = 1; }
  }
  $('powerFill').style.height = (G.power * 100) + '%';
  $('powerKnob').style.bottom = `calc(${G.power * 100}% - 5px)`;
  $('sweepBtn').classList.toggle('on', G.sweeping && G.phase === 'slide');

  // aim guide while the player is up
  const aiming = G.phase === 'aim' || G.phase === 'charge';
  aimLine.visible = aimRing.visible = aiming;
  if (aiming) {
    aimPos[0] = 0; aimPos[1] = 0.05; aimPos[2] = 0.4;
    aimPos[3] = G.aimX; aimPos[4] = 0.05; aimPos[5] = HOUSE_Z;
    aimGeo.attributes.position.needsUpdate = true;
    aimLine.computeLineDistances();
    aimRing.position.x = G.aimX; aimRing.position.z = HOUSE_Z;
    aimRing.scale.setScalar(1 + Math.sin(t * 5) * 0.12);
  }

  if (G.phase === 'aiWait') {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0) aiThrow();
  }
  if (G.phase === 'slide') {
    const moving = stepPhysics(dt);
    // brooms chase the active stone while sweeping (AI sweeps its own too)
    const aiSweep = G.active && G.active.team === 'yellow' && G.active.vz > 1.1;
    if (aiSweep) G.sweeping = true;
    const showBrooms = G.sweeping && G.active && G.active.vz > 0.35;
    brooms.forEach((b, i) => {
      b.visible = !!showBrooms;
      if (showBrooms) {
        const s = G.active;
        b.position.set(s.x + (i ? 0.42 : -0.42), 0, s.z + 0.55);
        b.rotation.y = Math.sin(t * 26 + i * Math.PI) * 0.5;
      }
    });
    if (!moving) {
      stillTime += dt;
      if (stillTime > 0.55) {
        stillTime = 0; G.sweeping = false;
        brooms.forEach((b) => { b.visible = false; });
        beginThrow();
      }
    } else stillTime = 0;
  } else {
    brooms.forEach((b) => { b.visible = false; });
  }
  settleDead(dt);

  if (G.msgTimer > 0) { G.msgTimer -= dt; if (G.msgTimer <= 0) $('message').textContent = ''; }
  updateCamera(dt, t);
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// ------------------------------------------------- staged screenshot scenes
// ?shot=start|play|end renders a fixed, honest in-game moment for the
// entry screenshots: real stones, real HUD, the real brush trail.
function stageShot(kind) {
  $('overlay').classList.add('hidden');
  G.end = 3; G.score = { red: 4, yellow: 3 }; G.hammer = 'red';
  if (kind === 'start') {
    G.thrown = { red: 0, yellow: 0 }; G.turn = 'red'; G.phase = 'aim';
    G.aimX = 0.35; G.power = 0.42;
    spawnStone('red', 0, 0);
    say('End 3 — your stone, skip. Aim, hold, release!', 9999);
  } else if (kind === 'play') {
    G.thrown = { red: 4, yellow: 4 }; G.turn = 'yellow'; G.phase = 'slide';
    const placed = [
      ['red', -0.35, HOUSE_Z + 0.42], ['yellow', 0.3, HOUSE_Z + 0.18],
      ['red', 0.05, HOUSE_Z - 0.55], ['yellow', -0.72, HOUSE_Z - 0.25],
      ['red', 0.85, HOUSE_Z - 0.7], ['yellow', 0.55, HOUSE_Z + 0.95],
      ['red', -1.05, HOUSE_Z + 0.75],
    ];
    for (const [team, x, z] of placed) spawnStone(team, x, z);
    const s = spawnStone('yellow', 0.18, 12.6);
    s.vz = 1.55; s.vx = -0.05; s.spin = -1; G.active = s; G.sweeping = true;
    for (let i = 0; i < 90; i++) addTrail(0.18 + Math.sin(i * 0.2) * 0.16, 12.4 - i * 0.055);
    say('Yellow stone sliding — sweep! Sweep!', 9999);
  } else {
    G.thrown = { red: 8, yellow: 8 }; G.turn = 'red';
    const placed = [
      ['red', 0.08, HOUSE_Z + 0.1], ['red', -0.42, HOUSE_Z - 0.3],
      ['yellow', 0.62, HOUSE_Z + 0.55], ['yellow', -0.15, HOUSE_Z + 0.85],
      ['red', 1.0, HOUSE_Z - 0.45], ['yellow', -0.95, HOUSE_Z + 0.2],
      ['red', 0.3, HOUSE_Z - 1.05], ['yellow', 1.25, HOUSE_Z + 0.9],
    ];
    for (const [team, x, z] of placed) spawnStone(team, x, z);
    G.phase = 'endScore';
    say('🔴 Red scores 2 in end 3!', 9999);
  }
  refreshHud();
}
if (SHOT) stageShot(SHOT); else refreshHud();
