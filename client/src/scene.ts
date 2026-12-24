import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type NodeStatus = "online" | "busy" | "idle" | "offline";
export const STATUS_COLORS: Record<NodeStatus, string> = { online: "#8fbf6f", busy: "#f5a623", idle: "#e0a458", offline: "#8a7a6a" };
export const NODE_ACCENTS: Record<string, string> = { doushabao: "#c94f42", "littel-marlene": "#c98a5e", "grails-tim": "#8a9a5b", "grils-tien": "#b07a8a", owner: "#e8875a" };
const STATUS_LABEL: Record<NodeStatus, string> = { online: "在线", busy: "忙碌", idle: "空闲", offline: "离线" };
export type PresenceKind = "" | "seen" | "thinking" | "typing";
export interface EmployeeVisualInput { id: string; name: string; role: string; status: NodeStatus; activity: string; presence: PresenceKind; presenceLabel: string; }

const SEATS: Record<string, { x: number; z: number }> = {
  doushabao: { x: -2.9, z: 1.55 },
  "grils-tien": { x: 2.9, z: 1.55 },
  "littel-marlene": { x: -2.9, z: -2.35 },
  "grails-tim": { x: 2.9, z: -2.35 },
};

/* ---------- procedural textures (kill the plastic look) ---------- */
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, rx = 1, ry = 1): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry);
  t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const texCache = new Map<string, THREE.CanvasTexture>();
function cached(key: string, make: () => THREE.CanvasTexture): THREE.CanvasTexture {
  const hit = texCache.get(key);
  if (hit) return hit;
  const t = make(); texCache.set(key, t); return t;
}
let seed = 7;
function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

function woodTexture(base: string, dark: string, light: string, planks = 6, rx = 1, ry = 1) {
  return cached(`wood:${base}:${planks}:${rx}:${ry}`, () => canvasTex(512, 512, (g) => {
    g.fillStyle = base; g.fillRect(0, 0, 512, 512);
    const ph = 512 / planks;
    for (let p = 0; p < planks; p++) {
      g.fillStyle = p % 2 ? "rgba(0,0,0,0.10)" : "rgba(255,255,255,0.05)";
      g.fillRect(0, p * ph, 512, ph);
      for (let i = 0; i < 46; i++) { // grain
        g.strokeStyle = rnd() > 0.5 ? dark : light;
        g.globalAlpha = 0.10 + rnd() * 0.20; g.lineWidth = 0.6 + rnd() * 1.8;
        const y = p * ph + rnd() * ph; g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= 512; x += 64) g.lineTo(x, y + Math.sin(x * 0.02 + i) * 2.4 + (rnd() - 0.5) * 3);
        g.stroke();
      }
      g.globalAlpha = 0.55; g.fillStyle = "rgba(0,0,0,0.5)"; g.fillRect(0, p * ph - 1, 512, 2);
      g.globalAlpha = 1; g.fillRect(rnd() * 512, p * ph, 2, ph); // butt joint
    }
  }, rx, ry));
}
function fabricTexture(base: string, rx = 3, ry = 3) {
  return cached(`fabric:${base}:${rx}:${ry}`, () => canvasTex(256, 256, (g) => {
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 3) for (let x = 0; x < 256; x += 3) {
      g.fillStyle = (x + y) % 6 === 0 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.10)";
      g.fillRect(x, y, 2, 1.4);
    }
    for (let i = 0; i < 900; i++) { g.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.08)"; g.fillRect(rnd() * 256, rnd() * 256, 1.6, 1.6); }
  }, rx, ry));
}
function plasterTexture(base: string) {
  return cached(`plaster:${base}`, () => canvasTex(256, 256, (g) => {
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5200; i++) {
      g.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.07)";
      g.fillRect(rnd() * 256, rnd() * 256, 1.8, 1.8);
    }
    for (let i = 0; i < 14; i++) { g.fillStyle = "rgba(0,0,0,0.05)"; g.beginPath(); g.arc(rnd() * 256, rnd() * 256, 18 + rnd() * 42, 0, 7); g.fill(); }
  }, 4, 2));
}
function rugTexture() {
  return cached("rug", () => canvasTex(512, 384, (g) => {
    g.fillStyle = "#4a2c22"; g.fillRect(0, 0, 512, 384);
    for (let i = 0; i < 9000; i++) { g.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.12)"; g.fillRect(rnd() * 512, rnd() * 384, 2, 1.2); }
    g.strokeStyle = "rgba(240,180,110,0.42)"; g.lineWidth = 5; g.strokeRect(26, 26, 460, 332);
    g.strokeStyle = "rgba(201,79,66,0.38)"; g.lineWidth = 3; g.strokeRect(46, 46, 420, 292);
    g.strokeStyle = "rgba(255,255,255,0.10)"; g.lineWidth = 2;
    for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(256, 192, 34 + i * 22, 0, 7); g.stroke(); }
  }));
}
function cityTexture() {
  return cached("city", () => canvasTex(1024, 512, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, "#35203a"); grad.addColorStop(0.45, "#7a4038"); grad.addColorStop(0.78, "#c96f42"); grad.addColorStop(1, "#e89a58");
    g.fillStyle = grad; g.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(255,230,200,${0.15 + rnd() * 0.4})`; g.fillRect(rnd() * 1024, rnd() * 130, 1.6, 1.6); }
    const sunGrad = g.createRadialGradient(760, 330, 8, 760, 330, 150);
    sunGrad.addColorStop(0, "rgba(255,214,150,0.95)"); sunGrad.addColorStop(0.35, "rgba(255,170,100,0.45)"); sunGrad.addColorStop(1, "rgba(255,150,90,0)");
    g.fillStyle = sunGrad; g.fillRect(560, 130, 400, 400);
    g.fillStyle = "#ffd9a0"; g.beginPath(); g.arc(760, 330, 42, 0, 7); g.fill();
    for (let layer = 0; layer < 3; layer++) {
      const baseY = 512, shade = ["#4a2c30", "#38222a", "#26161e"][layer] ?? "#26161e";
      let x = -20;
      while (x < 1044) {
        const bw = 46 + rnd() * 90, bh = 130 + rnd() * (210 - layer * 40) + layer * 60;
        g.fillStyle = shade; g.fillRect(x, baseY - bh, bw, bh);
        for (let wy = baseY - bh + 12; wy < baseY - 14; wy += 17)
          for (let wx = x + 7; wx < x + bw - 9; wx += 14)
            if (rnd() > 0.52) { g.fillStyle = rnd() > 0.2 ? "rgba(255,205,130,0.95)" : "rgba(255,170,110,0.9)"; g.fillRect(wx, wy, 6, 8); }
        x += bw + 4 + rnd() * 18;
      }
    }
  }));
}
function screenTexture(accent: string) {
  return cached(`screen:${accent}`, () => canvasTex(512, 320, (g) => {
    g.fillStyle = "#241a16"; g.fillRect(0, 0, 512, 320);
    g.fillStyle = "#32241c"; g.fillRect(0, 0, 512, 34);
    ["#e0524d", "#f59e0b", "#34d399"].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(22 + i * 24, 17, 6, 0, 7); g.fill(); });
    g.fillStyle = "#2b1f18"; g.fillRect(0, 34, 108, 286);
    for (let i = 0; i < 9; i++) { g.fillStyle = i === 2 ? accent : "rgba(201,171,143,0.4)"; g.globalAlpha = i === 2 ? 0.85 : 1; g.fillRect(14, 56 + i * 28, 52 + rnd() * 28, 8); g.globalAlpha = 1; }
    const cols = [accent, "#f0b46e", "#c98a5e", "#c9ab8f", "#fbbf24", "#a8bf7a"];
    for (let line = 0; line < 13; line++) {
      let x = 132 + (line % 3) * 26;
      const segs = 2 + Math.floor(rnd() * 3);
      for (let sIdx = 0; sIdx < segs && x < 470; sIdx++) {
        const w = 30 + rnd() * 92;
        g.fillStyle = cols[Math.floor(rnd() * cols.length)] ?? accent; g.globalAlpha = 0.55 + rnd() * 0.4;
        g.beginPath(); g.roundRect(x, 56 + line * 20, Math.min(w, 492 - x), 8, 4); g.fill(); g.globalAlpha = 1;
        x += w + 14;
      }
    }
  }));
}
function glowTexture() {
  return cached("glow", () => canvasTex(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, "rgba(255,214,150,0.95)"); grad.addColorStop(0.35, "rgba(255,180,100,0.35)"); grad.addColorStop(1, "rgba(255,170,90,0)");
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  }));
}

function furTexture() {
  // Jolly's cream plush: thousands of short strokes, used as map + bump
  return cached("fur", () => canvasTex(256, 256, (g) => {
    g.fillStyle = "#dec9a4"; g.fillRect(0, 0, 256, 256);
    const cols = ["#efdfc2", "#d9c096", "#c8ab7c", "#e8d6b2", "#bfa071"];
    for (let i = 0; i < 9000; i++) {
      g.strokeStyle = cols[Math.floor(rnd() * cols.length)] ?? "#e2cfa9";
      g.globalAlpha = 0.45 + rnd() * 0.55; g.lineWidth = 1 + rnd() * 1.1;
      const x = rnd() * 256, y = rnd() * 256, len = 5 + rnd() * 8, tilt = (rnd() - 0.5) * 3;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + tilt, y + len); g.stroke();
    }
    g.globalAlpha = 1;
  }, 3.5, 3.5));
}
function hairGradientTexture() {
  // 豆沙包 hair: cream-white at the crown melting into red-bean red at the tips
  return cached("hair-grad", () => {
    const t = canvasTex(128, 256, (g) => {
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, "#f6ecd9"); grad.addColorStop(0.34, "#f2ddc6");
      grad.addColorStop(0.56, "#e08a74"); grad.addColorStop(0.76, "#c14438"); grad.addColorStop(1, "#a52f2c");
      g.fillStyle = grad; g.fillRect(0, 0, 128, 256);
      for (let i = 0; i < 240; i++) { // strand lines
        g.strokeStyle = rnd() > 0.5 ? "rgba(255,255,255,0.20)" : "rgba(120,60,40,0.14)";
        g.lineWidth = 0.8 + rnd();
        const x = rnd() * 128; g.beginPath(); g.moveTo(x, 0);
        g.bezierCurveTo(x + (rnd() - 0.5) * 10, 85, x + (rnd() - 0.5) * 10, 170, x + (rnd() - 0.5) * 14, 256);
        g.stroke();
      }
    }, 2, 1);
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });
}
function hairCreamTexture() {
  return cached("hair-cream", () => canvasTex(128, 128, (g) => {
    g.fillStyle = "#f1e2c8"; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 300; i++) {
      g.strokeStyle = rnd() > 0.5 ? "rgba(255,255,255,0.35)" : "rgba(190,160,120,0.20)";
      g.lineWidth = 0.8 + rnd();
      const x = rnd() * 128; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (rnd() - 0.5) * 8, 128); g.stroke();
    }
  }, 2, 1));
}

/* ---------- material helpers: matte first ---------- */
function mat(color: string, rough = 0.92, metal = 0) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
  m.envMapIntensity = 0.35; return m;
}
function texMat(tex: THREE.Texture, rough = 0.92, bump = 0.012) {
  void bump; const m = new THREE.MeshStandardMaterial({ map: tex, roughness: rough, metalness: 0 });
  m.envMapIntensity = 0.3; return m;
}
function box(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(0.035, h / 3, w / 3)), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}
function cyl(rt: number, rb: number, h: number, material: THREE.Material, x = 0, y = 0, z = 0, seg = 24) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}
function sph(r: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 14), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}
function capsule(r: number, len: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 18), material);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m;
}

/* ---------- nameplate / bubble (the one place status shows in 3D) ---------- */
function wrapText(g: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = []; let cur = "";
  for (const ch of text) {
    if (g.measureText(cur + ch).width > maxW && cur) { lines.push(cur); cur = ch; if (lines.length === maxLines) break; }
    else cur += ch;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines && cur && lines[maxLines - 1] !== cur) lines[maxLines - 1] = `${(lines[maxLines - 1] ?? "").slice(0, -1)}…`;
  return lines;
}
function plateBase(g: CanvasRenderingContext2D, w: number, h: number) {
  g.shadowColor = "rgba(0,0,0,0.5)"; g.shadowBlur = 20; g.shadowOffsetY = 7;
  g.beginPath(); g.roundRect(14, 12, w - 28, h - 30, 34);
  g.fillStyle = "rgba(44,29,21,0.93)"; g.fill();
  g.shadowColor = "transparent";
  g.strokeStyle = "rgba(240,200,160,0.32)"; g.lineWidth = 2; g.stroke();
}
function nameplateTexture(e: EmployeeVisualInput): THREE.Texture {
  const c = document.createElement("canvas"); c.width = 640; c.height = 176;
  const g = c.getContext("2d")!;
  plateBase(g, 640, 176);
  const accent = NODE_ACCENTS[e.id] ?? "#f0a35e";
  g.beginPath(); g.arc(92, 86, 46, 0, Math.PI * 2); g.fillStyle = accent; g.fill();
  g.fillStyle = "#fff"; g.font = "700 52px 'PingFang SC','Microsoft YaHei',sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(e.name.slice(0, 1).toUpperCase(), 92, 90);
  g.textAlign = "left"; g.fillStyle = "#f7ead9"; g.font = "700 46px 'PingFang SC','Microsoft YaHei',sans-serif";
  g.fillText(e.name, 162, 66, 320);
  g.fillStyle = "#c9ab8f"; g.font = "400 34px 'PingFang SC','Microsoft YaHei',sans-serif";
  g.fillText(e.role || "数字员工", 162, 120, 320);
  const replying = e.presence === "thinking" || e.presence === "typing";
  const dotColor = replying ? "#f0a35e" : STATUS_COLORS[e.status];
  const dotX = replying ? 496 : 524;
  g.beginPath(); g.arc(dotX, 86, 16, 0, Math.PI * 2); g.fillStyle = dotColor; g.fill();
  g.beginPath(); g.arc(dotX, 86, 24, 0, Math.PI * 2); g.strokeStyle = `${dotColor}55`; g.lineWidth = 6; g.stroke();
  g.fillStyle = replying ? "#f0b46e" : "#e8d5bd"; g.font = "500 32px 'PingFang SC','Microsoft YaHei',sans-serif";
  g.fillText(e.presence === "typing" ? "输入中" : e.presence === "thinking" ? "回复中" : e.presence === "seen" ? "已读" : STATUS_LABEL[e.status], dotX + 32, 88);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function bubbleTexture(e: EmployeeVisualInput): THREE.Texture {
  const c = document.createElement("canvas"); c.width = 640; c.height = 220;
  const g = c.getContext("2d")!;
  plateBase(g, 640, 190);
  g.beginPath(); g.moveTo(292, 170); g.lineTo(348, 170); g.lineTo(320, 210); g.closePath();
  g.fillStyle = "rgba(44,29,21,0.93)"; g.fill();
  g.fillStyle = "#f0b46e"; g.font = "600 30px 'PingFang SC','Microsoft YaHei',sans-serif"; g.textBaseline = "middle";
  g.fillText(e.presence === "typing" ? "● 正在输入" : e.presence === "thinking" ? "● 正在回复" : e.presence === "seen" ? "● 已看到消息"
    : e.status === "busy" ? "● 正在处理" : e.status === "online" ? "● 当前动态" : e.status === "idle" ? "○ 待命" : "○ 离线", 44, 50);
  g.fillStyle = "#f7ead9"; g.font = "500 38px 'PingFang SC','Microsoft YaHei',sans-serif";
  wrapText(g, e.presenceLabel || e.activity || "暂无动态", 540, 2).forEach((ln, i) => g.fillText(ln, 44, 102 + i * 46));
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; t.colorSpace = THREE.SRGBColorSpace; return t;
}

interface Emp {
  input: EmployeeVisualInput; body: THREE.Group; head: THREE.Group;
  armL: THREE.Group; armR: THREE.Group; plate: THREE.Sprite; bubble: THREE.Sprite;
  hit: THREE.Mesh; phase: number; screen: THREE.MeshStandardMaterial; glow: THREE.Sprite;
}

export class SpaceScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private emps = new Map<string, Emp>();
  private clock = new THREE.Clock();
  private raf = 0; private resizeObs: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private downAt: { x: number; y: number } | null = null;
  private disposed = false;
  private reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  private glowTex = glowTexture();

  constructor(private container: HTMLElement, private onSelect: (id: string) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false; // static shadow pass, refreshed when employees load
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    this.renderer.domElement.setAttribute("aria-label", "3D 互联办公室：拖拽旋转，点击员工查看档案");
    this.scene.background = new THREE.Color("#211510");
    this.scene.fog = new THREE.Fog("#211510", 22, 46);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.camera = new THREE.PerspectiveCamera(44, 1, 0.1, 90);
    this.camera.position.set(0, 9.2, 12.6);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 8; this.controls.maxDistance = 20;
    this.controls.minPolarAngle = 0.55; this.controls.maxPolarAngle = 1.22;
    this.controls.minAzimuthAngle = -0.65; this.controls.maxAzimuthAngle = 0.65;
    this.controls.target.set(0, 0.9, -0.4);
    // Dusk lighting: warm ambient, sunset through windows, glowing pendants
    this.scene.add(new THREE.HemisphereLight("#7a5548", "#33200f", 0.9));
    const moon = new THREE.DirectionalLight("#e8956a", 1.25);
    moon.position.set(-6, 7, -12);
    this.scene.add(moon);
    const warm = new THREE.SpotLight("#ffb877", 340, 30, 1.05, 0.65, 1.7);
    warm.position.set(0, 7.6, 1.2); warm.target.position.set(0, 0, -0.4);
    warm.castShadow = true; warm.shadow.mapSize.set(1024, 1024); warm.shadow.bias = -0.0003; warm.shadow.radius = 5;
    this.scene.add(warm, warm.target);
    this.buildOffice();
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.handleDown);
    el.addEventListener("pointerup", this.handleUp);
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize(); this.loop();
  }

  private addGlow(parent: THREE.Group, x: number, y: number, z: number, scale: number, opacity = 0.55) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    s.position.set(x, y, z); s.scale.set(scale, scale, 1); parent.add(s); return s;
  }

  private buildOffice() {
    const s = this.scene;
    const floorTex = woodTexture("#5d4230", "#3a2617", "#7d5c3e", 7, 3, 2.2);
    const floor = box(17, 0.24, 12, texMat(floorTex, 0.78, 0.02), 0, -0.12, 0); floor.castShadow = false; s.add(floor);
    const rug = box(8.6, 0.035, 5.6, texMat(rugTexture(), 0.98, 0.02), 0, 0.02, -0.4); rug.castShadow = false; s.add(rug);
    // Walls: dark plaster
    const wallMat = texMat(plasterTexture("#4a3428"), 0.96, 0.015);
    const wallMat2 = texMat(plasterTexture("#403026"), 0.96, 0.015);
    s.add(box(17, 1.15, 0.3, wallMat, 0, 6.05, -5.95)); // band above windows
    s.add(box(17, 0.78, 0.3, wallMat, 0, 0.39, -5.95)); // band below windows
    s.add(box(0.9, 6.6, 0.3, wallMat, -8.05, 3.3, -5.95));
    s.add(box(0.9, 6.6, 0.3, wallMat, 8.05, 3.3, -5.95));
    s.add(box(0.3, 6.6, 12, wallMat2, -8.4, 3.3, 0));
    s.add(box(0.3, 6.6, 12, wallMat2, 8.4, 3.3, 0));
    // Night city behind floor-to-ceiling windows
    const city = new THREE.Mesh(new THREE.PlaneGeometry(16.4, 5.6),
      new THREE.MeshBasicMaterial({ map: cityTexture() }));
    city.position.set(0, 3.05, -6.35); s.add(city);
    const frameMat = mat("#2a1c14", 0.55, 0.4);
    const glassMat = new THREE.MeshStandardMaterial({ color: "#f0c9a0", roughness: 0.15, metalness: 0, transparent: true, opacity: 0.08, envMapIntensity: 0.8 });
    for (let i = 0; i < 5; i++) {
      const x = -6.4 + i * 3.2;
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(2.72, 4.62), glassMat);
      glass.position.set(x, 3.12, -5.78); s.add(glass);
      s.add(box(2.88, 0.11, 0.14, frameMat, x, 5.48, -5.74));
      s.add(box(2.88, 0.11, 0.14, frameMat, x, 0.76, -5.74));
      s.add(box(0.11, 4.82, 0.14, frameMat, x - 1.43, 3.12, -5.74));
      s.add(box(0.11, 4.82, 0.14, frameMat, x + 1.43, 3.12, -5.74));
      s.add(box(2.72, 0.06, 0.08, frameMat, x, 3.12, -5.75));
    }
    // Dark glass board on left wall with muted chart + sticky notes
    const board = box(0.07, 2.0, 3.6, mat("#2e211b", 0.4, 0.1), -8.2, 2.5, -1.1); s.add(board);
    s.add(box(0.05, 2.14, 3.74, frameMat, -8.24, 2.5, -1.1));
    ["#f0a35e", "#c94f42", "#d99a35", "#a8bf7a"].forEach((col, i) => {
      const bar = box(0.04, 0.42 + i * 0.3, 0.4, mat(col, 0.85), -8.14, 1.85 + i * 0.15, -2.35 + i * 0.68);
      (bar.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(col);
      (bar.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.22;
      s.add(bar);
    });
    ["#c9a94e", "#7fb069", "#c47f9a"].forEach((col, i) => {
      const note = box(0.03, 0.34, 0.34, mat(col, 0.95), -8.15, 3.05, 0.05 + i * 0.0 - i * 0.0 + (i - 1) * 0.02);
      note.position.z = -0.1 + i * 0.42; note.rotation.x = (i - 1) * 0.06; s.add(note);
    });
    // Bookshelf (dark walnut) right wall
    const shelfWood = texMat(woodTexture("#4f3722", "#2e1d0f", "#6e5136", 3, 1, 1), 0.82, 0.015);
    const shelf = new THREE.Group(); shelf.position.set(7.85, 0, -2.4); shelf.rotation.y = -Math.PI / 2;
    for (const y of [0.14, 1.02, 1.9, 2.78]) shelf.add(box(3.7, 0.1, 0.52, shelfWood, 0, y, 0));
    shelf.add(box(0.1, 2.84, 0.52, shelfWood, -1.82, 1.42, 0));
    shelf.add(box(0.1, 2.84, 0.52, shelfWood, 1.82, 1.42, 0));
    shelf.add(box(3.7, 2.84, 0.05, mat("#33241a", 0.95), 0, 1.42, -0.25));
    const bookCols = ["#7a3b34", "#2f5d5a", "#8a6428", "#33526e", "#54457a", "#7a4460", "#3f6248", "#6e5636"];
    for (let lvl = 0; lvl < 3; lvl++) {
      let bx = -1.62;
      while (bx < 1.55) {
        if (rnd() > 0.86) { bx += 0.34; continue; }
        const bw = 0.13 + rnd() * 0.11, bh = 0.58 + rnd() * 0.2;
        const book = box(bw, bh, 0.36, mat(bookCols[Math.floor(rnd() * bookCols.length)] ?? "#555", 0.94), bx + bw / 2, 0.19 + lvl * 0.88 + bh / 2, 0);
        if (rnd() > 0.9) book.rotation.z = 0.09;
        shelf.add(book); bx += bw + 0.015;
      }
    }
    s.add(shelf);
    // Plants: ceramic pots, layered matte leaves
    const plant = (x: number, z: number, scale = 1) => {
      const p = new THREE.Group(); p.position.set(x, 0, z); p.scale.setScalar(scale);
      p.add(cyl(0.36, 0.27, 0.56, mat("#8a4f38", 0.88), 0, 0.28, 0));
      p.add(cyl(0.38, 0.38, 0.08, mat("#74402e", 0.9), 0, 0.56, 0));
      p.add(cyl(0.045, 0.07, 0.95, mat("#3d2c1e", 0.95), 0, 0.95, 0));
      const greens = ["#2f6b3f", "#3a7d4a", "#478a52", "#265c36"];
      for (let i = 0; i < 11; i++) {
        const leaf = sph(0.34 + rnd() * 0.16, mat(greens[i % 4] ?? "#3a7d4a", 0.96),
          Math.cos(i * 2.4) * (0.22 + rnd() * 0.3), 1.5 + (i % 4) * 0.22, Math.sin(i * 2.4) * (0.22 + rnd() * 0.3));
        leaf.scale.set(1.25, 0.55, 0.8); leaf.rotation.set(rnd() * 0.7 - 0.35, i * 2.4, rnd() * 0.5 - 0.25);
        p.add(leaf);
      }
      s.add(p);
    };
    plant(-7.35, -4.65, 1.3); plant(7.35, -4.65, 1.12); plant(-7.5, 4.0, 0.95); plant(7.5, 4.2, 1.05); plant(0, -4.95, 0.78);
    // Pendant lights: dark metal shades, warm bulbs + glow
    for (const x of [-4.4, 0, 4.4]) {
      s.add(cyl(0.022, 0.022, 1.9, mat("#2a1c14", 0.6, 0.4), x, 5.65, -0.4, 8));
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.58, 0.56, 36, 1, true),
        new THREE.MeshStandardMaterial({ color: "#7a4230", roughness: 0.45, metalness: 0.55, side: THREE.DoubleSide, envMapIntensity: 0.5 }));
      shade.position.set(x, 4.72, -0.4); shade.castShadow = true; s.add(shade);
      const bulbMat = new THREE.MeshStandardMaterial({ color: "#ffd9a0", emissive: new THREE.Color("#ffb45e"), emissiveIntensity: 3.0, roughness: 0.4 });
      s.add(sph(0.15, bulbMat, x, 4.5, -0.4));
      const glowGroup = new THREE.Group(); s.add(glowGroup);
      this.addGlow(glowGroup, x, 4.48, -0.4, 2.9, 0.62);
    }
    // Sofa corner: woven fabric, cushions, wood coffee table, floor lamp
    const sofaMat = texMat(fabricTexture("#6e3f35"), 0.98, 0.02);
    const sofa = new THREE.Group(); sofa.position.set(-6.05, 0, 4.4); sofa.rotation.y = 0.5;
    sofa.add(box(2.7, 0.52, 1.08, sofaMat, 0, 0.44, 0));
    sofa.add(box(2.7, 0.88, 0.28, sofaMat, 0, 0.96, -0.44));
    sofa.add(box(0.3, 0.52, 1.08, sofaMat, -1.32, 0.82, 0));
    sofa.add(box(0.3, 0.52, 1.08, sofaMat, 1.32, 0.82, 0));
    const cush1 = box(0.6, 0.6, 0.17, texMat(fabricTexture("#c98a3d"), 0.98, 0.02), -0.62, 0.88, -0.24); cush1.rotation.x = -0.16; sofa.add(cush1);
    const cush2 = box(0.6, 0.6, 0.17, texMat(fabricTexture("#a85a4a"), 0.98, 0.02), 0.56, 0.88, -0.24); cush2.rotation.x = -0.16; sofa.add(cush2);
    for (const [lx, lz] of [[-1.2, 0.42], [1.2, 0.42], [-1.2, -0.42], [1.2, -0.42]] as const)
      sofa.add(cyl(0.035, 0.03, 0.2, mat("#2a1d12", 0.8), lx, 0.1, lz, 10));
    s.add(sofa);
    const tableWood = texMat(woodTexture("#5d4230", "#3a2617", "#7d5c3e", 3), 0.8, 0.015);
    s.add(cyl(0.64, 0.64, 0.07, tableWood, -4.55, 0.44, 4.55, 36));
    s.add(cyl(0.05, 0.07, 0.42, mat("#2a1c14", 0.5, 0.5), -4.55, 0.21, 4.55));
    // Floor lamp
    const lamp = new THREE.Group(); lamp.position.set(6.9, 0, 4.6);
    lamp.add(cyl(0.3, 0.34, 0.06, mat("#2a1c14", 0.5, 0.5), 0, 0.03, 0));
    lamp.add(cyl(0.03, 0.03, 1.75, mat("#3a2a1e", 0.45, 0.55), 0, 0.92, 0, 12));
    const lampShadeMat = new THREE.MeshStandardMaterial({ color: "#b99a6b", roughness: 0.9, emissive: new THREE.Color("#ff9e4a"), emissiveIntensity: 0.85 });
    lamp.add(cyl(0.34, 0.44, 0.55, lampShadeMat, 0, 1.95, 0, 28));
    s.add(lamp);
    const lampGlow = new THREE.Group(); s.add(lampGlow);
    this.addGlow(lampGlow, 6.9, 1.95, 4.6, 2.5, 0.55);
    // Wall clock + muted sign
    const clockFace = cyl(0.42, 0.42, 0.07, mat("#f3e6cf", 0.7), 7.3, 5.75, -5.72, 36); clockFace.rotation.x = Math.PI / 2; s.add(clockFace);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 10, 40), mat("#2a1c14", 0.5, 0.5));
    rim.position.set(7.3, 5.75, -5.7); s.add(rim);
    s.add(box(0.045, 0.28, 0.03, mat("#4a3428", 0.7), 7.3, 5.86, -5.67));
    const minute = box(0.035, 0.36, 0.03, mat("#4a3428", 0.7), 7.42, 5.75, -5.67); minute.rotation.z = Math.PI / 2.4; s.add(minute);
    const signMat = mat("#4a2a1c", 0.6, 0.2);
    signMat.emissive = new THREE.Color("#f0a35e"); signMat.emissiveIntensity = 0.28;
    s.add(box(3.4, 0.6, 0.09, signMat, 0, 6.05, -5.72));
    // Sunset paintings flanking the sign
    for (const px of [-5.6, 5.6]) {
      s.add(box(1.54, 0.88, 0.07, texMat(woodTexture("#4f3722", "#2e1d0f", "#6e5136", 2), 0.8, 0.01), px, 6.05, -5.74));
      s.add(box(1.36, 0.24, 0.03, mat("#7a4038", 0.95), px, 6.28, -5.69));
      s.add(box(1.36, 0.24, 0.03, mat("#c96f42", 0.95), px, 6.05, -5.69));
      s.add(box(1.36, 0.22, 0.03, mat("#4a2c22", 0.95), px, 5.83, -5.69));
      const sun = sph(0.13, mat("#ffd9a0", 0.6), px + 0.32, 6.08, -5.67); sun.scale.z = 0.25; s.add(sun);
    }
    // String lights sagging across the window wall
    const bulbMat = new THREE.MeshStandardMaterial({ color: "#ffd9a0", emissive: new THREE.Color("#ffb45e"), emissiveIntensity: 2.4, roughness: 0.4 });
    const wirePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 56; i++) {
      const x = -7.6 + (i / 56) * 15.2;
      const sag = Math.abs(Math.sin(((x + 7.6) / 3.8) * Math.PI)) * 0.34;
      const y = 5.42 - sag;
      wirePts.push(new THREE.Vector3(x, y, -5.52));
      if (i % 2 === 0) s.add(sph(0.045, bulbMat, x, y - 0.07, -5.52));
    }
    const wire = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(wirePts),
      new THREE.LineBasicMaterial({ color: "#2a1c14" }));
    s.add(wire);
    const stringGlow = new THREE.Group(); s.add(stringGlow);
    for (const gx of [-5.7, -1.9, 1.9, 5.7]) this.addGlow(stringGlow, gx, 5.12, -5.42, 1.9, 0.32);
  }

  setEmployees(list: EmployeeVisualInput[]) {
    for (const e of list) {
      const existing = this.emps.get(e.id);
      if (existing) {
        const changed = JSON.stringify(existing.input) !== JSON.stringify(e);
        existing.input = e;
        if (changed) {
          (existing.plate.material as THREE.SpriteMaterial).map?.dispose();
          (existing.plate.material as THREE.SpriteMaterial).map = nameplateTexture(e);
          (existing.bubble.material as THREE.SpriteMaterial).map?.dispose();
          (existing.bubble.material as THREE.SpriteMaterial).map = bubbleTexture(e);
          const off = e.status === "offline";
          existing.screen.emissiveIntensity = off ? 0.04 : e.status === "busy" ? 1.15 : 0.8;
          (existing.glow.material as THREE.SpriteMaterial).opacity = off ? 0.06 : 0.4;
        }
      } else this.createEmployee(e);
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private createEmployee(e: EmployeeVisualInput) {
    const seat = SEATS[e.id] ?? { x: 0, z: 0 };
    const accent = NODE_ACCENTS[e.id] ?? "#f0a35e";
    const group = new THREE.Group(); group.position.set(seat.x, 0, seat.z);
    // Desk: walnut top, black steel legs, drawer unit
    const deskWood = texMat(woodTexture("#63462e", "#402a18", "#84603f", 4, 1.6, 0.8), 0.72, 0.015);
    const steel = mat("#2e2119", 0.42, 0.6);
    group.add(box(3.1, 0.11, 1.35, deskWood, 0, 0.88, 0.95));
    for (const [lx, lz] of [[-1.44, 0.4], [1.44, 0.4], [-1.44, 1.5], [1.44, 1.5]] as const)
      group.add(box(0.07, 0.84, 0.07, steel, lx, 0.42, lz));
    group.add(box(2.9, 0.06, 0.06, steel, 0, 0.18, 1.5));
    const drawerMat = texMat(plasterTexture("#4a3628"), 0.9, 0.01);
    group.add(box(0.82, 0.66, 1.08, drawerMat, -1.08, 0.42, 0.95));
    for (const y of [0.58, 0.34]) group.add(box(0.52, 0.04, 0.05, steel, -1.08, y, 1.51));
    // Monitor with code screen + stand, keyboard, mouse
    const monitor = new THREE.Group(); monitor.position.set(-0.12, 0.94, 1.18); monitor.rotation.y = Math.PI + 0.06;
    const screenTex = screenTexture(accent);
    const screenMat = new THREE.MeshStandardMaterial({
      map: screenTex, emissive: new THREE.Color("#ffffff"),
      emissiveMap: screenTex, emissiveIntensity: 0.85, roughness: 0.35,
    });
    monitor.add(box(1.34, 0.82, 0.055, mat("#1d1510", 0.45, 0.3), 0, 0.58, 0));
    const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 0.72), screenMat);
    screenMesh.position.set(0, 0.58, 0.032); monitor.add(screenMesh);
    monitor.add(box(0.09, 0.34, 0.06, steel, 0, 0.1, -0.05));
    monitor.add(box(0.52, 0.035, 0.3, steel, 0, 0.02, 0.02));
    group.add(monitor);
    const kb = box(0.98, 0.035, 0.34, mat("#3a2a1e", 0.6, 0.2), -0.1, 0.955, 0.66); kb.rotation.y = 0.03; group.add(kb);
    const mouse = sph(0.085, mat("#4a3628", 0.5, 0.2), 0.62, 0.96, 0.68); mouse.scale.set(0.85, 0.55, 1.25); group.add(mouse);
    // Desk lamp with warm glow (emissive + sprite, no extra real light)
    const lampG = new THREE.Group(); lampG.position.set(1.22, 0.94, 1.32);
    lampG.add(cyl(0.15, 0.17, 0.04, steel, 0, 0.02, 0, 20));
    const arm1 = cyl(0.025, 0.025, 0.62, steel, -0.1, 0.3, 0, 10); arm1.rotation.z = 0.38; lampG.add(arm1);
    const arm2 = cyl(0.025, 0.025, 0.55, steel, -0.34, 0.62, -0.04, 10); arm2.rotation.z = -0.7; arm2.rotation.x = 0.2; lampG.add(arm2);
    const shadeMat = new THREE.MeshStandardMaterial({ color: "#7a4230", roughness: 0.45, metalness: 0.55, side: THREE.DoubleSide, envMapIntensity: 0.5 });
    const dShade = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.26, 28, 1, true), shadeMat);
    dShade.position.set(-0.52, 0.72, -0.1); dShade.rotation.z = -0.65; dShade.castShadow = true; lampG.add(dShade);
    const dBulbMat = new THREE.MeshStandardMaterial({ color: "#ffd9a0", emissive: new THREE.Color("#ffb45e"), emissiveIntensity: 2.9, roughness: 0.4 });
    lampG.add(sph(0.06, dBulbMat, -0.58, 0.66, -0.1));
    group.add(lampG);
    const glow = this.addGlow(group, 0.64, 1.58, 1.22, 1.15, e.status === "offline" ? 0.06 : 0.4);
    // Props: ceramic mug, notebook, pencil cup, small plant, headphones stand
    group.add(cyl(0.1, 0.085, 0.19, mat(accent, 0.38), 0.92, 1.03, 0.72, 22));
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.018, 8, 20, Math.PI), mat(accent, 0.38));
    handle.position.set(1.02, 1.03, 0.72); handle.rotation.z = -Math.PI / 2; group.add(handle);
    const nb = box(0.52, 0.035, 0.7, mat("#c9c2b2", 0.95), -1.05, 0.955, 0.72); nb.rotation.y = 0.28; group.add(nb);
    const nbCover = box(0.54, 0.018, 0.72, mat("#7a4a3a", 0.9), -1.05, 0.94, 0.72); nbCover.rotation.y = 0.28; group.add(nbCover);
    group.add(cyl(0.09, 0.08, 0.2, mat("#4a3628", 0.6, 0.3), 1.34, 1.04, 0.62, 18));
    for (let i = 0; i < 3; i++) {
      const pencil = cyl(0.012, 0.012, 0.3, mat(["#c9a94e", "#7a3b34", "#2f5d5a"][i] ?? "#888", 0.8), 1.32 + i * 0.035, 1.2, 0.62, 8);
      pencil.rotation.z = (i - 1) * 0.14; group.add(pencil);
    }
    group.add(cyl(0.12, 0.095, 0.17, mat("#8a4f38", 0.88), -1.34, 1.02, 1.3, 18));
    for (let i = 0; i < 6; i++) {
      const leaf = sph(0.13, mat(i % 2 ? "#3a7d4a" : "#2f6b3f", 0.96), -1.34 + Math.cos(i * 2.2) * 0.1, 1.24 + (i % 3) * 0.06, 1.3 + Math.sin(i * 2.2) * 0.1);
      leaf.scale.set(1.3, 0.55, 0.8); group.add(leaf);
    }
    // Chair: woven fabric, armrests, five-star base with casters
    const chairMat = texMat(fabricTexture("#5a4034"), 0.98, 0.02);
    const chair = new THREE.Group(); chair.position.set(0, 0, -0.18);
    chair.add(box(0.98, 0.15, 0.92, chairMat, 0, 0.6, 0));
    const back = box(0.94, 1.12, 0.15, chairMat, 0, 1.28, -0.5); back.rotation.x = 0.09; chair.add(back);
    chair.add(box(0.7, 0.2, 0.1, texMat(fabricTexture("#4a3428"), 0.98, 0.02), 0, 1.78, -0.56));
    for (const sx of [-0.56, 0.56]) {
      chair.add(box(0.07, 0.3, 0.07, steel, sx, 0.78, 0.05));
      chair.add(box(0.11, 0.05, 0.52, mat("#3a2a1e", 0.8), sx, 0.95, 0.05));
    }
    chair.add(cyl(0.045, 0.045, 0.5, steel, 0, 0.32, 0, 14));
    for (let i = 0; i < 5; i++) {
      const leg = box(0.66, 0.05, 0.08, steel, Math.cos(i * 1.257) * 0.3, 0.09, Math.sin(i * 1.257) * 0.3);
      leg.rotation.y = -i * 1.257; chair.add(leg);
      chair.add(sph(0.055, mat("#241a12", 0.6), Math.cos(i * 1.257) * 0.6, 0.055, Math.sin(i * 1.257) * 0.6));
    }
    group.add(chair);
    // Character: each account's actual Muse, chibi-proportioned.
    // 豆沙包 = custom girl (cream hair -> red-bean tips, bun + red cord,
    // red dress + white apron). The other three are the default Muse
    // "Jolly": cream plush blob with a smooth cream face inset — identical
    // on purpose, told apart by their nameplates.
    const body = new THREE.Group(); body.position.set(0, 0.6, -0.08);
    const head = new THREE.Group(); head.position.y = 1.14;
    const eyeMat = mat("#2a2019", 0.35);
    const blushMat = mat("#f0a294", 0.95);
    const mouthMat = mat("#8a5546", 0.8);
    const addFace = (eyeX: number, eyeY: number, eyeZ: number, eyeR: number, blushX: number, blushY: number, blushZ: number, mouthY: number, mouthZ: number, highlight: boolean) => {
      for (const sx of [-1, 1]) {
        const eye = sph(eyeR, eyeMat, sx * eyeX, eyeY, eyeZ); eye.scale.set(0.85, 1.3, 0.5); head.add(eye);
        if (highlight) head.add(sph(eyeR * 0.32, mat("#ffffff", 0.3), sx * eyeX + eyeR * 0.3, eyeY + eyeR * 0.45, eyeZ + eyeR * 0.42));
        const cheek = sph(0.085, blushMat, sx * blushX, blushY, blushZ);
        cheek.scale.set(1.15, 0.65, 0.35); cheek.rotation.y = sx * 0.55; head.add(cheek);
      }
      const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.015, 8, 18, Math.PI), mouthMat);
      mouth.position.set(0, mouthY, mouthZ); mouth.rotation.z = Math.PI; head.add(mouth);
    };
    let armL: THREE.Group; let armR: THREE.Group;
    if (e.id === "doushabao") {
      const skinMat = mat("#ffeedd", 0.58);
      const hairCream = new THREE.MeshPhysicalMaterial({ map: hairCreamTexture(), roughness: 0.62, sheen: 0.5, sheenColor: new THREE.Color("#ffe9d2"), sheenRoughness: 0.6, envMapIntensity: 0.35 });
      const hairGrad = new THREE.MeshPhysicalMaterial({ map: hairGradientTexture(), roughness: 0.62, sheen: 0.5, sheenColor: new THREE.Color("#ffd9c4"), sheenRoughness: 0.6, envMapIntensity: 0.35 });
      const dressMat = texMat(fabricTexture("#a52f2f", 3, 2), 0.94, 0.015);
      const dressDark = mat("#8c2626", 0.92);
      const apronMat = texMat(fabricTexture("#fbf5ea", 2, 2), 0.96, 0.012);
      const blouseMat = texMat(fabricTexture("#f6ecdc", 2, 2), 0.96, 0.012);
      const cordMat = mat("#b03a36", 0.85);
      const beanMat = mat("#a63a36", 0.42);
      const goldMat = mat("#c9a94e", 0.35, 0.7);
      // Long hair down the back + side locks, cream melting to red-bean red
      const backHair = capsule(0.36, 0.72, hairGrad, 0, 0.6, -0.3); backHair.scale.set(1.3, 1, 0.62); body.add(backHair);
      for (const sx of [-1, 1]) {
        const lock = capsule(0.14, 0.58, hairGrad, sx * 0.49, 0.58, 0.1);
        lock.rotation.z = sx * 0.07; body.add(lock);
      }
      // Red dress: bodice + skirt flare + cream hem, white apron over the front
      const skirt = cyl(0.4, 0.62, 0.62, dressMat, 0, 0.32, 0, 28); skirt.scale.z = 0.86; body.add(skirt);
      const chest = sph(0.37, dressMat, 0, 0.74, 0); chest.scale.set(1, 0.88, 0.86); body.add(chest);
      const hem = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.065, 10, 32), blouseMat);
      hem.position.set(0, 0.06, 0); hem.rotation.x = Math.PI / 2; hem.scale.set(1, 0.86, 1); hem.castShadow = true; body.add(hem);
      const apron = sph(0.44, apronMat, 0, 0.42, 0.24); apron.scale.set(0.8, 1.04, 0.46); body.add(apron);
      const bib = sph(0.3, apronMat, 0, 0.8, 0.2); bib.scale.set(0.72, 0.8, 0.42); body.add(bib);
      const pocket = box(0.2, 0.17, 0.035, mat("#f3e9d6", 0.95), 0.09, 0.26, 0.46); pocket.rotation.x = -0.14; body.add(pocket);
      const bunMark = sph(0.046, mat("#e8d9bc", 0.9), 0.09, 0.26, 0.485); bunMark.scale.set(1, 0.82, 0.4); body.add(bunMark);
      body.add(sph(0.016, beanMat, 0.09, 0.3, 0.5));
      // Mandarin collar + gold frog button
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.052, 10, 24), dressDark);
      collar.position.set(0, 0.95, 0.03); collar.rotation.x = Math.PI / 2.3; collar.castShadow = true; body.add(collar);
      body.add(sph(0.032, goldMat, 0, 0.9, 0.31));
      // Head: pale face, cream hair cap with fringe scallops, cheek locks
      const skull = sph(0.45, skinMat, 0, 0, 0); skull.scale.set(0.96, 1, 0.94); head.add(skull);
      const hairCap = sph(0.475, hairCream, 0, 0.17, -0.05); hairCap.scale.set(1, 0.84, 0.97); head.add(hairCap);
      for (const fx of [-0.25, 0, 0.25]) {
        const fringe = sph(0.125, hairCream, fx, fx === 0 ? 0.35 : 0.31, fx === 0 ? 0.36 : 0.33);
        fringe.scale.set(1.2, 0.72, 0.7); head.add(fringe);
      }
      for (const sx of [-1, 1]) {
        const cheekLock = capsule(0.105, 0.4, hairGrad, sx * 0.42, -0.32, 0.13);
        cheekLock.rotation.z = sx * 0.05; head.add(cheekLock);
      }
      // Steamed-bun topknot with fold rings, red cord bow, dangling red beans
      const bun = sph(0.19, hairCream, 0.25, 0.48, 0.0); bun.scale.set(1, 0.92, 1); head.add(bun);
      for (const rz of [0.5, 1.25, 2.0]) {
        const fold = new THREE.Mesh(new THREE.TorusGeometry(0.172, 0.012, 6, 24), mat("#e3d2b4", 0.8));
        fold.position.set(0.25, 0.48, 0.0); fold.rotation.set(1.25, 0, rz); head.add(fold);
      }
      const cord = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.028, 8, 22), cordMat);
      cord.position.set(0.24, 0.36, -0.03); cord.rotation.x = Math.PI / 2.3; cord.castShadow = true; head.add(cord);
      for (const sx of [-1, 1]) {
        const loop = sph(0.07, cordMat, 0.24 + sx * 0.11, 0.4, 0.1);
        loop.scale.set(1.35, 0.55, 0.4); loop.rotation.z = sx * -0.45; head.add(loop);
      }
      head.add(sph(0.038, cordMat, 0.24, 0.4, 0.12));
      const dangle = (x: number, topY: number, len: number) => {
        head.add(cyl(0.008, 0.008, len, cordMat, x, topY - len / 2, 0.1, 6));
        head.add(sph(0.02, goldMat, x, topY - len, 0.1));
        const bean = sph(0.046, beanMat, x, topY - len - 0.055, 0.1); bean.scale.set(0.85, 1.3, 0.85); head.add(bean);
      };
      dangle(0.38, 0.38, 0.3); dangle(0.31, 0.38, 0.18);
      addFace(0.155, 0.02, 0.4, 0.06, 0.27, -0.11, 0.34, -0.14, 0.415, true);
      body.add(head);
      // Legs: white socks, red Mary Janes with a gold dot
      for (const sx of [-0.22, 0.22]) {
        const thigh = capsule(0.13, 0.28, blouseMat, sx, -0.02, 0.34); thigh.rotation.x = Math.PI / 2.2; body.add(thigh);
        body.add(capsule(0.11, 0.26, blouseMat, sx, -0.3, 0.56));
        const shoe = sph(0.145, mat("#9e2f2c", 0.38), sx, -0.5, 0.67); shoe.scale.set(0.9, 0.6, 1.4); body.add(shoe);
        body.add(sph(0.022, goldMat, sx, -0.43, 0.72));
      }
      // Arms: cream puff sleeves with red cuffs, skin forearms and hands
      const mkArm = (side: 1 | -1) => {
        const arm = new THREE.Group(); arm.position.set(side * 0.44, 0.8, 0.05);
        const puff = sph(0.175, blouseMat, 0, -0.1, 0); puff.scale.set(1, 1.12, 1); arm.add(puff);
        const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.034, 8, 20), dressDark);
        cuff.position.set(0, -0.28, 0); cuff.rotation.x = Math.PI / 2; cuff.castShadow = true; arm.add(cuff);
        arm.add(capsule(0.095, 0.3, skinMat, 0, -0.44, 0.02));
        arm.add(sph(0.105, skinMat, 0, -0.68, 0.04));
        arm.rotation.z = side * 0.14;
        body.add(arm); return arm;
      };
      armL = mkArm(-1); armR = mkArm(1);
    } else {
      // Jolly: one cream plush blob — fuzzy hood/body, smooth face inset
      const fur = furTexture();
      const furMat = new THREE.MeshPhysicalMaterial({
        map: fur, bumpMap: fur, bumpScale: 0.6, roughness: 1,
        sheen: 0.6, sheenColor: new THREE.Color("#fff2dd"), sheenRoughness: 0.6, envMapIntensity: 0.22,
      });
      const furShade = new THREE.MeshPhysicalMaterial({
        map: fur, bumpMap: fur, bumpScale: 0.6, roughness: 1, color: new THREE.Color("#e8dcc4"),
        sheen: 0.9, sheenColor: new THREE.Color("#fff2dd"), sheenRoughness: 0.55, envMapIntensity: 0.25,
      });
      const belly = sph(0.52, furMat, 0, 0.44, 0); belly.scale.set(1.04, 1.14, 0.95); body.add(belly);
      const shoulders = sph(0.5, furMat, 0, 0.86, -0.02); shoulders.scale.set(1.06, 0.92, 0.96); body.add(shoulders);
      const hood = sph(0.47, furMat, 0, 0, 0); hood.scale.set(0.99, 1.03, 0.97); head.add(hood);
      const face = sph(0.36, mat("#f8eed6", 0.5), 0, 0.01, 0.22); face.scale.set(1.06, 0.9, 0.56); head.add(face);
      addFace(0.15, 0.05, 0.405, 0.052, 0.255, -0.09, 0.355, -0.085, 0.425, false);
      body.add(head);
      for (const sx of [-0.23, 0.23]) {
        const leg = capsule(0.155, 0.3, furMat, sx, -0.02, 0.36); leg.rotation.x = Math.PI / 2.2; body.add(leg);
        body.add(capsule(0.13, 0.26, furMat, sx, -0.3, 0.58));
        const foot = sph(0.15, furShade, sx, -0.5, 0.67); foot.scale.set(0.9, 0.62, 1.35); body.add(foot);
      }
      const mkArm = (side: 1 | -1) => {
        const arm = new THREE.Group(); arm.position.set(side * 0.48, 0.78, 0.06);
        arm.add(capsule(0.155, 0.34, furMat, 0, -0.27, 0));
        const hand = sph(0.15, furMat, 0, -0.58, 0.03); hand.scale.set(0.92, 1.05, 0.92); arm.add(hand);
        arm.rotation.z = side * 0.14;
        body.add(arm); return arm;
      };
      armL = mkArm(-1); armR = mkArm(1);
    }
    group.add(body);
    const plate = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameplateTexture(e), transparent: true, depthWrite: false }));
    plate.scale.set(2.3, 0.63, 1); plate.position.set(0, 2.9, 0.4); group.add(plate);
    const bubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: bubbleTexture(e), transparent: true, depthWrite: false }));
    bubble.scale.set(2.4, 0.83, 1); bubble.position.set(0, 3.66, 0.4); group.add(bubble);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.2, 2.6), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(0, 1.95, 0.4); hit.userData.nodeId = e.id; group.add(hit);
    this.scene.add(group);
    this.emps.set(e.id, { input: e, body, head, armL, armR, plate, bubble, hit, phase: Math.random() * 6.28, screen: screenMat, glow });
  }

  private handleDown = (e: PointerEvent) => { this.downAt = { x: e.clientX, y: e.clientY }; };
  private handleUp = (e: PointerEvent) => {
    if (!this.downAt) return;
    const moved = Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y);
    this.downAt = null;
    if (moved > 6) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects([...this.emps.values()].map((v) => v.hit), false);
    const first = hits[0];
    if (first) this.onSelect(String(first.object.userData.nodeId));
  };

  private resize() {
    const w = this.container.clientWidth; const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 56 : 44;
    const dist = w < h ? 17.5 : 15.2;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.position.copy(this.controls.target).add(dir.multiplyScalar(dist));
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    try {
      const t = this.clock.getElapsedTime();
      const amp = this.reduced ? 0.15 : 1;
      for (const v of this.emps.values()) {
        // Composing a reply overrides the base status animation.
        const presence = v.input.presence;
        const st = presence === "thinking" || presence === "typing" ? "busy" : v.input.status;
        if (st === "busy" || st === "online") {
          // Leaning in, stubby hands pattering on the keyboard, body jiggling;
          // thinking = slower patter, typing = fast.
          const speed = presence === "typing" ? 14 : presence === "thinking" ? 5.5 : st === "busy" ? 13 : 8;
          const pat = Math.sin(t * speed + v.phase) * amp;
          const pat2 = Math.cos(t * speed + v.phase) * amp;
          v.armL.rotation.x = -0.88 + pat * 0.17;
          v.armR.rotation.x = -0.88 + pat2 * 0.17;
          v.armL.rotation.z = -0.3 + pat * 0.05;
          v.armR.rotation.z = 0.3 + pat2 * 0.05;
          v.body.rotation.x = (st === "busy" ? 0.16 : 0.1) + Math.abs(pat) * 0.025;
          v.body.rotation.z = pat * 0.018;
          v.body.position.y = 0.6 + Math.abs(Math.sin(t * speed * 0.5 + v.phase)) * 0.022 * amp;
          const sq = 1 + Math.sin(t * speed + v.phase) * 0.028 * amp;
          v.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
          v.head.rotation.x = 0.14 + Math.sin(t * 2.6 + v.phase) * 0.05 * amp;
          v.head.rotation.z = pat * 0.03 + (presence === "thinking" ? 0.14 : 0);
        } else if (st === "idle") {
          // Swaying side to side, looking around, occasional big stretch
          const stretch = Math.pow(Math.max(0, Math.sin(t * 0.32 + v.phase)), 10) * amp;
          v.body.rotation.x = -stretch * 0.1;
          v.body.rotation.z = Math.sin(t * 1.15 + v.phase) * 0.045 * amp;
          v.body.position.y = 0.6 + Math.sin(t * 1.5 + v.phase) * 0.016 * amp + stretch * 0.05;
          const sq = 1 + Math.sin(t * 1.5 + v.phase) * 0.016 * amp + stretch * 0.07;
          v.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));
          v.armL.rotation.x = -0.18 + Math.sin(t * 1.3 + v.phase) * 0.09 * amp - stretch * 2.2;
          v.armR.rotation.x = -0.18 + Math.cos(t * 1.3 + v.phase) * 0.09 * amp - stretch * 2.2;
          v.armL.rotation.z = -0.16 - stretch * 0.55;
          v.armR.rotation.z = 0.16 + stretch * 0.55;
          v.head.rotation.x = Math.sin(t * 0.9 + v.phase) * 0.07 * amp - stretch * 0.18;
          v.head.rotation.y = Math.sin(t * 0.55 + v.phase) * 0.3 * amp;
          v.head.rotation.z = Math.sin(t * 1.15 + v.phase + 0.5) * 0.07 * amp;
        } else {
          // Offline: slumped face-down on the desk, arms sprawled, slow breathing
          const breathe = Math.sin(t * 0.9 + v.phase) * 0.014 * amp;
          v.body.rotation.x = 0.52; v.body.rotation.z = 0.06;
          v.body.position.y = 0.52;
          v.body.scale.set(1.04 - breathe, 0.94 + breathe, 1.04 - breathe);
          v.armL.rotation.x = -1.25; v.armR.rotation.x = -1.18;
          v.armL.rotation.z = -0.5; v.armR.rotation.z = 0.55;
          v.head.rotation.x = 0.3; v.head.rotation.y = 0.35; v.head.rotation.z = 0.22;
        }
        if (st === "busy" || st === "online") v.head.rotation.y = Math.sin(t * 0.8 + v.phase) * 0.07 * amp;
        v.bubble.position.y = 3.66 + Math.sin(t * 1.5 + v.phase) * 0.05 * amp;
        v.plate.position.y = 2.9 + Math.sin(t * 1.5 + v.phase + 0.6) * 0.028 * amp;
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    } catch { /* keep loop alive */ }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.renderer.domElement.removeEventListener("pointerdown", this.handleDown);
    this.renderer.domElement.removeEventListener("pointerup", this.handleUp);
    this.controls.dispose();
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const m = obj.material as THREE.Material & { map?: THREE.Texture | null };
        m.map?.dispose(); m.dispose();
      }
      if (obj instanceof THREE.Sprite) { (obj.material as THREE.SpriteMaterial).map?.dispose(); (obj.material as THREE.SpriteMaterial).dispose(); }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
