// Draws test clips: a scene, ordinary motion that must NOT be reported, and optionally one injected oddity.
// Everything follows from the seed, so any clip can be drawn again exactly.
import { family, type Context, type Duration, type Extent, type Signature } from "../../src/scan/catalog.js";
import type { Region } from "../../src/types.js";

export const FRAMES = 60;
/** Clip size. Drawn scenes are always 320x180; real footage may be larger. */
export let W = 320, H = 180;
export const setSize = (w: number, h: number) => { W = w; H = h; };
/** Real footage to put an oddity into: RGB frames with `before` extra ones in front and AFTER behind. */
export interface Real { frames: Uint8Array[]; fps: number; name: string }
export const BEFORE = 16, AFTER = 8;
type RGB = [number, number, number];

export function random(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
const between = (r: () => number, a: number, b: number) => a + r() * (b - a);
const smooth = (x: number) => { const v = Math.max(0, Math.min(1, x)); return v * v * (3 - 2 * v); };

const COLOURS: Record<string, RGB> = { white: [255, 255, 255], black: [0, 0, 0], grey: [128, 128, 128], red: [230, 30, 30], green: [30, 200, 60], blue: [30, 60, 230], orange: [255, 140, 0], cyan: [0, 220, 230], yellow: [250, 230, 30], magenta: [255, 0, 255] };
const OPACITY = { faint: .22, clear: .5, strong: 1 } as const;
const WIDTH2 = 640, HEIGHT2 = 360;

// Film grain is read from one long strip of noise at a different place every frame.
const GRAIN = (() => { const g = random(77); return Float32Array.from({ length: 131072 }, () => (g() + g() - 1) * 2); })();

// ---- Backgrounds: 2x the frame, wrapping, so the camera can travel.
function background(r: () => number): { pixels: Uint8Array; kind: string } {
  const kind = pick(r, ["interface", "tiles", "landscape", "organic", "room"]), out = new Uint8Array(WIDTH2 * HEIGHT2 * 3);
  const put = (x: number, y: number, c: RGB) => { const p = (((y % HEIGHT2) + HEIGHT2) % HEIGHT2 * WIDTH2 + ((x % WIDTH2) + WIDTH2) % WIDTH2) * 3; out[p] = c[0]; out[p + 1] = c[1]; out[p + 2] = c[2]; };
  const rect = (x: number, y: number, w: number, h: number, c: RGB) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) put(i, j, c); };
  const tone = (low = 40, high = 210): RGB => [between(r, low, high) | 0, between(r, low, high) | 0, between(r, low, high) | 0];
  const grid = Array.from({ length: 4096 }, () => r());
  const value = (x: number, y: number, size: number, period: number) => {
    const xi = Math.floor(x / size), yi = Math.floor(y / size), ax = x / size - xi, ay = y / size - yi, fx = ax * ax * (3 - 2 * ax), fy = ay * ay * (3 - 2 * ay), n = Math.max(1, Math.round(period / size)), ny = Math.max(1, Math.round(period / 2 * (H * 2 / W) / size));
    const g = (i: number, j: number) => grid[((((j % ny) + ny) % ny) * 61 + (((i % n) + n) % n) * 7 + size * 13) & 4095]!;
    return (g(xi, yi) * (1 - fx) + g(xi + 1, yi) * fx) * (1 - fy) + (g(xi, yi + 1) * (1 - fx) + g(xi + 1, yi + 1) * fx) * fy;
  };
  if (kind === "interface") {
    const night = r() < .5, base: RGB = night ? [24, 27, 34] : [240, 242, 246], card: RGB = night ? [40, 45, 56] : [255, 255, 255], ink: RGB = night ? [200, 206, 216] : [50, 56, 66];
    rect(0, 0, WIDTH2, HEIGHT2, base);
    for (let k = 0; k < 26; k++) {
      const x = r() * WIDTH2 | 0, y = r() * HEIGHT2 | 0, w = between(r, 50, 130) | 0, h = between(r, 30, 80) | 0;
      rect(x, y, w, h, card); rect(x, y, w, 1, tone(90, 160)); if (r() < .5) rect(x + 5, y + 5, 14, 14, tone());
      for (let row = y + 24; row < y + h - 5; row += 7) for (let i = x + 5, end = x + w * between(r, .5, .95); i < end;) { const len = between(r, 3, 12) | 0; rect(i, row, len, 3, ink); i += len + 3; }
    }
  } else if (kind === "tiles") {
    const set = Array.from({ length: 5 }, () => { const c = tone(), d = tone(); const bits = Array.from({ length: 64 }, () => r()); return (x: number, y: number): RGB => bits[(y >> 1) * 8 + (x >> 1)]! < .25 ? d : x === 0 || y === 0 ? [c[0] * .7, c[1] * .7, c[2] * .7] : c; });
    const map = Array.from({ length: 40 * 23 }, () => Math.min(4, Math.floor(r() * r() * 6)));
    for (let y = 0; y < HEIGHT2; y++) for (let x = 0; x < WIDTH2; x++) put(x, y, set[map[(y >> 4) * 40 + (x >> 4)]!]!(x & 15, y & 15));
  } else if (kind === "landscape") {
    const sky = tone(110, 230), ground = tone(50, 140), far = tone(70, 160);
    for (let x = 0; x < WIDTH2; x++) {
      const h1 = HEIGHT2 * .4 + value(x, 0, 80, WIDTH2) * 70, h2 = HEIGHT2 * .6 + value(x, 40, 40, WIDTH2) * 40;
      for (let y = 0; y < HEIGHT2; y++) { const g = value(x, y, 5, WIDTH2) * 50 - 25, f = y / HEIGHT2; const base = y < h1 ? sky : y < h2 ? far : ground, d = y < h1 ? 20 - 60 * f : y < h2 ? g * .5 : g, p = (y * WIDTH2 + x) * 3; for (let n = 0; n < 3; n++) out[p + n] = Math.max(4, Math.min(250, base[n]! + d)); }
    }
  } else if (kind === "organic") {
    const a = tone(20, 120), b = tone(120, 235);
    for (let y = 0; y < HEIGHT2; y++) for (let x = 0; x < WIDTH2; x++) { const v = value(x, y, 64, WIDTH2) * .5 + value(x, y, 20, WIDTH2) * .3 + value(x, y, 4, WIDTH2) * .2; const p = (y * WIDTH2 + x) * 3; for (let n = 0; n < 3; n++) out[p + n] = a[n]! + (b[n]! - a[n]!) * v; }
  } else {
    rect(0, 0, WIDTH2, HEIGHT2, tone(90, 200));
    for (let k = 0; k < 40; k++) { const c = tone(), x = r() * WIDTH2, y = r() * HEIGHT2, w = between(r, 15, 110), h = between(r, 15, 90), lean = between(r, -.6, .6); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) put((x + i + j * lean) | 0, (y + j) | 0, [c[0] * (1 - j / h * .3), c[1] * (1 - j / h * .3), c[2] * (1 - j / h * .3)]); }
  }
  return { pixels: out, kind };
}

/** A drawn element. sample() gets element coordinates in 0..1 and returns nothing where it is see-through. */
interface Element { w: number; h: number; style: string; sample: (u: number, v: number) => RGB | undefined }
interface Look { dx?: number; dy?: number; sx?: number; sy?: number; turn?: number; opacity?: number; colour?: RGB; mix?: number; clip?: [number, number, number, number] }
function element(r: () => number, style: string, area: number): Element {
  const aspect = style === "text" ? between(r, 3, 5) : style === "panel" ? between(r, 1.2, 2.2) : 1;
  let h = Math.sqrt(area * W * H / aspect), w = h * aspect;
  if (w > W * .8) { w = W * .8; h = area * W * H / w; } if (h > H * .8) { h = H * .8; w = area * W * H / h; }
  const a: RGB = [between(r, 20, 240) | 0, between(r, 20, 240) | 0, between(r, 20, 240) | 0], b: RGB = a.map(c => c > 128 ? c - 110 : c + 110) as RGB, bits = Array.from({ length: 256 }, () => r());
  const sample = (u: number, v: number): RGB | undefined => {
    if (style === "text") { const line = Math.max(1, Math.round(h / 9)), row = v * line, x = Math.floor(u * w / 3); return row % 1 < .6 && bits[(x + Math.floor(row) * 31) & 255]! > .3 ? b : undefined; }
    if (style === "panel") { const edge = u * w < 1.5 || v * h < 1.5 || (1 - u) * w < 1.5 || (1 - v) * h < 1.5; return edge ? b : v > .25 && (v * h) % 8 < 3 && u > .08 && u < .5 + bits[Math.floor(v * h / 8) & 255]! * .4 ? b : a; }
    const d = Math.hypot(u - .5, v - .5);
    if (style === "icon") return d < .5 ? (Math.abs(u - .5) < .13 || Math.abs(v - .4) < .12 ? b : a) : undefined;
    return d < .5 ? bits[Math.floor(u * 9) * 9 + Math.floor(v * 9)]! < .4 ? b : v > .6 ? a.map(c => c * .7) as RGB : a : undefined;
  };
  return { w, h, style, sample };
}
function draw(f: Uint8Array, el: Element, cx: number, cy: number, look: Look = {}): void {
  const { dx = 0, dy = 0, sx = 1, sy = 1, turn = 0, opacity = 1, colour, mix = 1, clip } = look, w = el.w * sx, h = el.h * sy, x = cx + dx, y = cy + dy, c = Math.cos(turn), s = Math.sin(turn), reachX = Math.abs(w * c) / 2 + Math.abs(h * s) / 2, reachY = Math.abs(w * s) / 2 + Math.abs(h * c) / 2;
  for (let j = Math.max(0, Math.ceil(y - reachY)); j < Math.min(H, y + reachY); j++) for (let i = Math.max(0, Math.ceil(x - reachX)); i < Math.min(W, x + reachX); i++) {
    const px = i - x, py = j - y, u = (px * c + py * s) / w + .5, v = (-px * s + py * c) / h + .5;
    if (u < 0 || v < 0 || u >= 1 || v >= 1 || (clip && (u < clip[0] || v < clip[1] || u >= clip[2] || v >= clip[3]))) continue;
    let q = el.sample(u, v); if (!q) continue;
    if (colour) q = q.map((k, n) => k + ((colour[n]! * .75 + k * .25) - k) * mix) as RGB;
    const p = (j * W + i) * 3; f[p] = f[p]! + (q[0] - f[p]!) * opacity; f[p + 1] = f[p + 1]! + (q[1] - f[p + 1]!) * opacity; f[p + 2] = f[p + 2]! + (q[2] - f[p + 2]!) * opacity;
  }
}

export interface Clip {
  fps: number; frames: Uint8Array[]; background: string; context: Context; ordinary: string[];
  /** First wrong frame, first normal frame after, and where. */
  truth?: { signature: Signature; on: number; off: number; region: Region; change: number };
}
export const ORDINARY = ["cut", "fade", "projectile", "spinner", "caret", "tooltip", "particles", "pulse", "typing", "slide", "none"] as const;

const AREAS: Record<Extent, [number, number]> = { tiny: [.0008, .004], small: [.007, .03], medium: [.045, .15], large: [.2, .45], full: [1, 1] };
const framesFor = (r: () => number, d: Duration, fps: number, repeating: boolean) => repeating ? Math.round(fps * (d === "short" ? .3 : .7)) : d === "1f" ? 1 : d === "2-3f" ? 2 + Math.floor(r() * 2) : d === "short" ? Math.round(between(r, 4, .2 * fps)) : Math.round(between(r, .2 * fps + 1, .38 * fps));

/** Average change of the wrong pixels, out of 255, that a person could notice. */
export const VISIBLE = 4;
export function drawClip(seed: number, signature?: Signature, real?: Real): Clip {
  for (let attempt = 0; ; attempt++) {
    const clip = attemptClip(seed + attempt * 7919, signature, real);
    // An oddity nobody could see (black on black) is drawn again somewhere else.
    if (!clip.truth || clip.truth.change >= VISIBLE || attempt >= 4) return clip;
  }
}

function attemptClip(seed: number, sig?: Signature, real?: Real): Clip {
  const r = random(seed), fps = real?.fps ?? (r() < .5 ? 30 : 60), context: Context = real ? "still" : sig?.context ?? pick(r, ["still", "objects", "camera"] as const), bg = real ? { pixels: real.frames[0]!, kind: real.name } : background(r), unit = W / 320, family_ = sig ? family(sig.family).id : "";
  const repeating = ["flicker", "strobe", "zfight", "shake"].includes(family_), length = !sig ? 0 : sig.duration === "always" ? FRAMES : framesFor(r, sig.duration, fps, repeating);
  const on = !sig ? -1 : sig.duration === "always" ? 0 : Math.round(between(r, 16, Math.max(17, FRAMES - length - 12))), off = on + length, during = (t: number) => t >= on && t < off;
  const speed = between(r, .7, 3.5), angle = r() * Math.PI * 2, vx = context === "camera" ? Math.cos(angle) * speed : 0, vy = context === "camera" ? Math.sin(angle) * speed * .6 : 0, x0 = r() * WIDTH2, y0 = r() * HEIGHT2;
  const whole = r() < .5; // half the cameras move in whole pixels, half in fractions
  const camera = (t: number) => { const ease = !sig && context === "camera" && seed % 3 === 0 ? smooth(t / 20) * t : t; const x = x0 + vx * ease, y = y0 + vy * ease; return whole ? [Math.round(x), Math.round(y)] as const : [x, y] as const; };
  const movers = Array.from({ length: context === "objects" ? 2 + Math.floor(r() * 3) : context === "camera" && r() < .4 ? 1 : 0 }, () => {
    const el = element(r, pick(r, ["sprite", "icon", "panel"]), between(r, .004, .03)), ax = between(r, 40, W - 40), ay = between(r, 30, H - 30), reach = between(r, 25, 110), dir = r() * 6.28, period = between(r, 35, 90), phase = r() * 6.28, kind = Math.floor(r() * 3);
    const at = (t: number): [number, number] => { const k = kind === 0 ? Math.sin(t / period * 6.28 + phase) : kind === 1 ? (((t / period * 1.5 + phase) % 2) + 2) % 2 - 1 : Math.cos(t / period * 6.28 + phase); const j = kind === 2 ? Math.sin(t / period * 6.28 + phase) : k; const bounce = kind === 1 ? 1 - Math.abs(k) * 2 : 0; return kind === 1 ? [ax + bounce * reach * Math.cos(dir), ay + bounce * reach * .4 * Math.sin(dir)] : [ax + k * reach * Math.cos(dir), ay + j * reach * .5 * Math.sin(dir)]; };
    return { el, at };
  });
  const ordinary = real ? [] : sig ? (r() < .25 ? [pick(r, ["projectile", "spinner", "caret", "particles", "typing", "tooltip"] as const)] : []) : [pick(r, ORDINARY), pick(r, ORDINARY)].filter(o => o !== "none");
  const grain = !real && r() < .35 ? between(r, .4, 1.6) : 0;

  // Where the oddity goes.
  const area = sig ? between(r, ...AREAS[sig.extent]) : 0, elementFamily = ["dropout", "displaced", "duplicate", "resize", "recolour", "spin", "cut-off"].includes(family_) || family_ === "flicker" && sig!.variant.startsWith("vanish");
  const target = element(r, family_ === "dropout" ? sig!.variant : pick(r, ["panel", "sprite", "icon", "text"]), elementFamily ? area : .015);
  const aspect = between(r, .7, 1.9), pw = Math.min(W * .95, Math.max(4, Math.sqrt(area * W * H * aspect))), ph = Math.min(H * .95, Math.max(4, area * W * H / pw));
  const px = between(r, 0, W - pw), py = between(r, 0, H - ph), tx = between(r, target.w / 2 + 4, W - target.w / 2 - 4), ty = between(r, target.h / 2 + 4, H - target.h / 2 - 4);
  const strength = sig ? OPACITY[sig.strength] : 0, level = sig ? { faint: 0, clear: 1, strong: 2 }[sig.strength] : 0;
  let region: Region = { x: px / W, y: py / H, width: pw / W, height: ph / H };
  const seeds = Array.from({ length: 64 }, () => r());
  const DIR: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], "up-left": [-.7, -.7], "up-right": [.7, -.7], "down-left": [-.7, .7], "down-right": [.7, .7] };
  const wrongNow = (t: number): boolean => { // for repeating oddities: is this one of the wrong frames?
    if (!during(t)) return false;
    const k = t - on;
    if (sig!.variant.endsWith("every-frame") || family_ === "zfight") return k % 2 === 0;
    if (sig!.variant.endsWith("every-few")) return Math.floor(k / 3) % 2 === 0;
    return k === 0 || seeds[k % 64]! < .5;
  };

  const layer = (t: number, skipOddity: boolean): Uint8Array => {
    const f = new Uint8Array(W * H * 3), active = !skipOddity && sig !== undefined && during(t);
    let time = t, sx = 0, sy = 0, scale = 1;
    if (active) {
      const k = t - on;
      if (family_ === "hitch") time = on - 1;
      if (family_ === "rewind") time = sig!.variant === "swapped-pair" ? t + 1 : t - 1 - Number(sig!.variant.slice(5));
      if (family_ === "shake") { const a = unit * [1.2, 2.5, 5][level]! * (k % 2 ? -1 : 1) * between(random(seed + k), .8, 1.2); sx = sig!.variant === "vertical" ? 0 : a; sy = sig!.variant === "horizontal" ? 0 : a * (k % 4 < 2 ? 1 : -1); if (sig!.variant === "vertical") sy = a; }
      if (family_ === "jump") { const [dx, dy] = DIR[sig!.variant]!, a = unit * [2.5, 6, 14][level]!; sx = -dx * a; sy = -dy * a; }
      if (family_ === "zoom") scale = sig!.variant === "bigger" ? [1.04, 1.12, 1.35][level]! : 1 / [1.04, 1.12, 1.35][level]!;
    }
    if (!skipOddity && family_ === "rewind" && sig!.variant === "swapped-pair" && t === off) time = t - 1;
    if (!skipOddity && family_ === "hitch" && sig!.variant === "resumes" && t >= off) time = t - length;
    if (!skipOddity && family_ === "skip" && t >= on) time = t + Number(sig!.variant.slice(5));
    const [cx, cy] = camera(time), ox = cx + sx, oy = cy + sy, exact = Number.isInteger(ox) && Number.isInteger(oy) && scale === 1, src = bg.pixels;
    const wrap = (v: number, n: number) => ((v % n) + n) % n;
    if (real) {
      const from = real.frames[Math.max(0, Math.min(real.frames.length - 1, time + BEFORE))]!;
      if (!sx && !sy && scale === 1) f.set(from);
      else for (let y = 0, p = 0; y < H; y++) {
        const wy = Math.max(0, Math.min(H - 1.001, sy + H / 2 + (y - H / 2) / scale)), yf = Math.floor(wy), fy = wy - yf;
        for (let x = 0; x < W; x++, p += 3) { const wx = Math.max(0, Math.min(W - 1.001, sx + W / 2 + (x - W / 2) / scale)), xf = Math.floor(wx), fx = wx - xf, a = (yf * W + xf) * 3, b = a + W * 3; for (let n = 0; n < 3; n++) f[p + n] = (from[a + n]! * (1 - fx) + from[a + 3 + n]! * fx) * (1 - fy) + (from[b + n]! * (1 - fx) + from[b + 3 + n]! * fx) * fy; }
      }
    } else if (scale === 1) {
      // Without zoom the sub-pixel weights are the same everywhere, so rows can be copied or blended quickly.
      const xf = Math.floor(ox), yf = Math.floor(oy), fx = ox - xf, fy = oy - yf, x0w = wrap(xf, WIDTH2), m0 = (1 - fx) * (1 - fy), m1 = fx * (1 - fy), m2 = (1 - fx) * fy, m3 = fx * fy;
      const row = (y: number, into: Uint8Array) => { const at = wrap(y, HEIGHT2) * WIDTH2 * 3, first = Math.min(W + 1, WIDTH2 - x0w); into.set(src.subarray(at + x0w * 3, at + (x0w + first) * 3)); if (first < W + 1) into.set(src.subarray(at, at + (W + 1 - first) * 3), first * 3); };
      let top = new Uint8Array((W + 1) * 3), low = new Uint8Array((W + 1) * 3);
      row(yf, top);
      for (let y = 0; y < H; y++) {
        if (exact) { row(yf + y, top); f.set(top.subarray(0, W * 3), y * W * 3); continue; }
        row(yf + y + 1, low);
        for (let i = 0, p = y * W * 3; i < W * 3; i++, p++) f[p] = top[i]! * m0 + top[i + 3]! * m1 + low[i]! * m2 + low[i + 3]! * m3;
        const swap = top; top = low; low = swap;
      }
    } else for (let y = 0, p = 0; y < H; y++) {
      const wy = oy + H / 2 + (y - H / 2) / scale, yf = Math.floor(wy), fy = wy - yf, r0 = wrap(yf, HEIGHT2) * WIDTH2, r1 = wrap(yf + 1, HEIGHT2) * WIDTH2;
      for (let x = 0; x < W; x++, p += 3) {
        const wx = ox + W / 2 + (x - W / 2) / scale, xf = Math.floor(wx), fx = wx - xf, a = wrap(xf, WIDTH2), b = a + 1 === WIDTH2 ? 0 : a + 1;
        for (let n = 0; n < 3; n++) f[p + n] = (src[(r0 + a) * 3 + n]! * (1 - fx) + src[(r0 + b) * 3 + n]! * fx) * (1 - fy) + (src[(r1 + a) * 3 + n]! * (1 - fx) + src[(r1 + b) * 3 + n]! * fx) * fy;
      }
    }
    // The target element belongs to the world: it moves with the camera and is centred at the oddity's time.
    if (elementFamily || (!sig && !real)) {
      const [bx, by] = camera(on < 0 ? 0 : on + length / 2), ex = tx + bx - cx - sx, ey = ty + by - cy - sy;
      const look: Look = {};
      let extra: Look | undefined, visible = true;
      if (active && elementFamily) {
        const amount = [.12, .3, .7][level]!, [dx, dy] = DIR[sig!.variant] ?? [0, 0];
        if (family_ === "dropout") { look.opacity = 1 - (level === 1 ? .6 : 1); visible = look.opacity > 0; }
        if (family_ === "flicker" && wrongNow(t)) look.opacity = 1 - [.35, .65, 1][level]!;
        if (family_ === "displaced") { const reach = unit * [6, 16, 40][level]!; look.dx = dx * reach; look.dy = dy * reach; }
        if (family_ === "duplicate") extra = { dx: dx * target.w * 1.1, dy: dy * target.h * 1.2, opacity: level === 1 ? .55 : 1 };
        if (family_ === "resize") { const g = sig!.variant === "smaller" ? 1 / (1 + amount * 1.4) : 1 + amount; look.sx = sig!.variant === "taller" ? 1 : g; look.sy = sig!.variant === "wider" ? 1 : g; }
        if (family_ === "recolour") { look.colour = COLOURS[sig!.variant]!; look.mix = strength; }
        if (family_ === "spin") look.turn = sig!.variant === "half-turn" ? Math.PI : Math.PI / 2;
        if (family_ === "cut-off") look.clip = ({ "left-half": [.5, 0, 1, 1], "right-half": [0, 0, .5, 1], "top-half": [0, .5, 1, 1], "bottom-half": [0, 0, 1, .5] } as const)[sig!.variant as "left-half"] as unknown as [number, number, number, number];
      }
      if (visible) draw(f, target, ex, ey, look);
      if (extra) draw(f, target, ex, ey, extra);
    }
    for (const m of movers) { const [mx, my] = m.at(time); draw(f, m.el, mx - sx, my - sy); }
    motion(f, t, time);
    return f;
  };

  const event = Math.round(between(r, 14, 44)), slot = Array.from({ length: 8 }, () => r());
  /** Ordinary things that look a little like glitches. */
  const motion = (f: Uint8Array, t: number, time: number) => {
    const dot = (x: number, y: number, s: number, c: RGB, a = 1) => { for (let j = Math.max(0, y | 0); j < Math.min(H, (y | 0) + s); j++) for (let i = Math.max(0, x | 0); i < Math.min(W, (x | 0) + s); i++) { const p = (j * W + i) * 3; for (let n = 0; n < 3; n++) f[p + n] = f[p + n]! + (c[n]! - f[p + n]!) * a; } };
    const c = COLOURS[["white", "orange", "cyan", "yellow"][Math.floor(slot[7]! * 4)]!]!;
    for (const kind of ordinary) {
      if (kind === "projectile") { const k = time - event; if (k >= 0 && k < 40) dot(slot[0]! * 60 + k * (5 + slot[1]! * 9), 20 + slot[2]! * 140 + k * (slot[3]! - .5) * 4, 4 + (slot[4]! * 5 | 0), c); }
      if (kind === "spinner") for (let k = 0; k < 8; k++) { const a = k / 8 * 6.28, lead = ((k - time * .35) % 8 + 8) % 8; dot(30 + slot[0]! * 240 + Math.cos(a) * 9, 30 + slot[1]! * 110 + Math.sin(a) * 9, 3, [210, 210, 210], .2 + .8 * (1 - lead / 8)); }
      if (kind === "caret" && Math.floor(t / fps / .53) % 2 === 0) for (let j = 0; j < 12; j += 2) dot(30 + slot[0]! * 240, 30 + slot[1]! * 110 + j, 2, slot[2]! < .5 ? [250, 250, 250] : [10, 10, 10]);
      if (kind === "tooltip" && t >= event) { const a = smooth((t - event) / 6); for (let j = 0; j < 24; j += 4) for (let i = 0; i < 60; i += 4) dot(20 + slot[0]! * 200 + i, 20 + slot[1]! * 110 + j, 4, [40, 44, 54], a); }
      if (kind === "particles") for (let k = 0; k < 14; k++) { const q = random(seed + k * 31), life = ((time + q() * 60) % 60) / 60; dot(60 + slot[0]! * 200 + (q() - .5) * 120 * life, 60 + slot[1]! * 80 + (q() - .7) * 90 * life + 40 * life * life, 3, c, 1 - life); }
      if (kind === "typing") { const n = Math.floor(Math.max(0, t - 10) / (fps / 12)); for (let k = 0; k < Math.min(n, 30); k++) dot(20 + k * 6, 20 + slot[1]! * 140, 4, slot[2]! < .5 ? [245, 245, 245] : [15, 15, 15]); }
      if (kind === "slide") { const e2 = smooth((t - event) / 14); for (let j = 0; j < 160; j += 8) for (let i = 0; i < 64; i += 8) dot(W - 64 * e2 + i, 10 + j, 8, [60, 66, 80]); }
    }
  };

  const post = (f: Uint8Array, t: number): Uint8Array => {
    const now = repeating ? family_ !== "shake" && wrongNow(t) : during(t);
    if (!sig || !now) return f;
    const paint = (inside: (x: number, y: number) => boolean, colour: (x: number, y: number, p: number) => RGB, a: number) => { for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p += 3) if (inside(x, y)) { const c = colour(x, y, p); for (let n = 0; n < 3; n++) f[p + n] = Math.max(0, Math.min(255, f[p + n]! + (c[n]! - f[p + n]!) * a)); } };
    const patch = sig.extent === "full" ? () => true : (x: number, y: number) => x >= px && x < px + pw && y >= py && y < py + ph, v = sig.variant, q = random(seed + t * 101);
    const at = (p: number): RGB => [f[p]!, f[p + 1]!, f[p + 2]!], toward = (v.split("-")[0] ?? "");
    switch (family_) {
      case "flash": case "blink": paint(patch, () => COLOURS[v]!, strength); break;
      case "flicker": if (toward !== "vanish") paint(patch, () => toward === "bright" ? [255, 255, 255] : toward === "dark" ? [0, 0, 0] : COLOURS.orange!, [.15, .35, .8][level]!); break;
      case "strobe": paint(() => true, (_x, _y, p) => { const c = at(p), k = [.1, .22, .5][level]!; return toward === "tint" ? [c[0] * (1 + k), c[1], c[2] * (1 - k)] : c.map(n => toward === "bright" ? n * (1 + k) + 12 * k : n * (1 - k)) as RGB; }, 1); break;
      case "zfight": paint((x, y) => patch(x, y) && (v === "rows" ? y % 6 < 3 : v === "columns" ? x % 6 < 3 : v === "diagonal" ? (x + y) % 8 < 4 : v === "checker" ? ((x >> 2) + (y >> 2)) % 2 === 0 : seeds[(x * 7 + y * 13) & 63]! < .5), () => COLOURS[seeds[5]! < .5 ? "grey" : "orange"]!, [.3, .55, 1][level]!); break;
      case "tint": paint(patch, (_x, _y, p) => { const [a, b, c] = at(p), g = .3 * a + .59 * b + .11 * c; return v === "no-red" ? [0, b, c] : v === "no-green" ? [a, 0, c] : v === "no-blue" ? [a, b, 0] : v === "swapped" ? [c, b, a] : v === "grey" ? [g, g, g] : v === "inverted" ? [255 - a, 255 - b, 255 - c] : v === "warm" ? [a * 1.3 + 15, b, c * .6] : [a * .6, b, c * 1.3 + 15]; }, strength); break;
      case "exposure": { const k = [.18, .4, .8][level]!; paint(patch, (_x, _y, p) => at(p).map(n => v === "crushed" ? (n - 70 * k * 1.6) : v === "blown" ? n + 160 * k : v === "darker" ? n * (1 - k * .8) : v === "brighter" ? n * (1 + k) + 8 : v === "washed-out" ? 128 + (n - 128) * (1 - k) : 128 + (n - 128) * (1 + k * 1.5)) as RGB, 1); break; }
      case "noise": { const k = [18, 45, 110][level]!; paint(patch, (_x, _y, p) => { if (v === "speckles") return q() < [.05, .15, .35][level]! ? (q() < .5 ? [255, 255, 255] : [0, 0, 0]) : at(p); const n = (q() - .5) * 2 * k; return v === "grey" ? at(p).map(c => c + n) as RGB : at(p).map(c => c + (q() - .5) * 2 * k) as RGB; }, 1); break; }
      case "pixelated": { const s = Math.round(unit * [4, 8, 16][level]!), copy = f.slice(); paint(patch, (x, y) => { let a = 0, b = 0, c = 0, n = 0; for (let j = y - y % s; j < Math.min(H, y - y % s + s); j += 2) for (let i = x - x % s; i < Math.min(W, x - x % s + s); i += 2) { const p = (j * W + i) * 3; a += copy[p]!; b += copy[p + 1]!; c += copy[p + 2]!; n++; } return [a / n, b / n, c / n]; }, 1); break; }
      case "blur": { const s = Math.round(unit * [1, 3, 6][level]!), copy = f.slice(); paint(patch, (x, y) => { let a = 0, b = 0, c = 0, n = 0; for (let j = v === "sideways" ? 0 : -s; j <= (v === "sideways" ? 0 : s); j++) for (let i = v === "up-down" ? 0 : -s; i <= (v === "up-down" ? 0 : s); i++) { const p = (Math.max(0, Math.min(H - 1, y + j)) * W + Math.max(0, Math.min(W - 1, x + i))) * 3; a += copy[p]!; b += copy[p + 1]!; c += copy[p + 2]!; n++; } return [a / n, b / n, c / n]; }, 1); break; }
      case "mirror": { const copy = f.slice(); paint(() => true, (x, y) => { const p = ((v === "left-right" ? y : H - 1 - y) * W + (v === "upside-down" ? x : W - 1 - x)) * 3; return [copy[p]!, copy[p + 1]!, copy[p + 2]!]; }, 1); break; }
      case "line": { const row = v.startsWith("row"), s = Math.round(unit * (sig.extent === "tiny" ? 1 : 3)), k = Math.floor(seeds[1]! * ((row ? H : W) - 12)) + 6; region = row ? { x: 0, y: k / H, width: 1, height: s / H } : { x: k / W, y: 0, width: s / W, height: 1 }; paint((x, y) => row ? y >= k && y < k + s : x >= k && x < k + s, () => COLOURS[v.split("-")[1]!]!, level === 1 ? .6 : 1); break; }
      case "bars": { const [side, tone] = v.split("-") as [string, string], a = { small: .04, medium: .1, large: .22 }[sig.extent as "small"]; const l = side === "left" || side === "pillarbox", R = side === "right" || side === "pillarbox", T = side === "top" || side === "letterbox", B = side === "bottom" || side === "letterbox"; region = l && !R ? { x: 0, y: 0, width: a, height: 1 } : R && !l ? { x: 1 - a, y: 0, width: a, height: 1 } : T && !B ? { x: 0, y: 0, width: 1, height: a } : B && !T ? { x: 0, y: 1 - a, width: 1, height: a } : { x: 0, y: 0, width: 1, height: 1 }; paint((x, y) => l && x < a * W || R && x >= (1 - a) * W || T && y < a * H || B && y >= (1 - a) * H, () => COLOURS[tone]!, 1); break; }
      case "corrupt": { const s = Math.round(16 * unit), share = { small: .04, medium: .12, large: .35 }[sig.extent as "small"], copy = f.slice(), hit = (x: number, y: number) => seeds[(Math.floor(x / s) * 11 + Math.floor(y / s) * 29 + (seed & 7)) & 63]! < share + .02; region = { x: 0, y: 0, width: 1, height: 1 }; paint(hit, (x, y) => { const bx = x - x % s, by = y - y % s, w = random(bx * 3 + by * 7 + seed); let p = 0; if (v === "garbage") { const g = random(x * 31 + y * 17 + seed); return [g() * 255, g() * 255, g() * 255]; } if (v === "grey") return [128, 128, 128]; p = v === "smeared" ? (y * W + bx) * 3 : v === "repeated" ? (by * W + x % s) * 3 : (Math.floor(w() * (H - s)) + y % s) * W * 3 + (Math.floor(w() * (W - s)) + x % s) * 3; return [copy[p]!, copy[p + 1]!, copy[p + 2]!]; }, level === 1 ? .6 : 1); break; }
      case "ghost": { const old = layer(t - (v === "near" ? 4 : 14), true); paint(() => true, (_x, _y, p) => [old[p]!, old[p + 1]!, old[p + 2]!], [.2, .35, .5][level]!); break; }
      case "missing-texture": paint(patch, (x, y) => v === "checker" && ((x >> 3) + (y >> 3)) % 2 ? [0, 0, 0] : COLOURS.magenta!, 1); break;
      case "stuck-pixel": { const [name, many] = v.split("-") as [string, string], n = many === "1" ? 1 : 4; for (let k = 0; k < n; k++) { const x = 8 + Math.floor(seeds[k * 2]! * (W - 16)), y = 8 + Math.floor(seeds[k * 2 + 1]! * (H - 16)); if (!k) region = { x: x / W, y: y / H, width: 1 / W, height: 1 / H }; for (let j = 0; j < Math.round(unit); j++) for (let i = 0; i < Math.round(unit); i++) f.set(COLOURS[name]!, ((y + j) * W + x + i) * 3); } break; }
      case "tear": case "stuck-area": {
        const back = family_ === "tear" ? Math.min(t - 1, on) : on - 1, old = layer(Math.max(0, back), true), a = { small: .12, medium: .3, large: .6 }[sig.extent as "small"], start = between(random(seed + 5), .1, .9 - a);
        const box: Region = family_ === "tear" ? v === "top-behind" ? { x: 0, y: 0, width: 1, height: a } : v === "bottom-behind" ? { x: 0, y: 1 - a, width: 1, height: a } : { x: 0, y: start, width: 1, height: a } : v === "column" ? { x: start, y: 0, width: a, height: 1 } : { x: start, y: start, width: a, height: a };
        region = box; paint((x, y) => x / W >= box.x && x / W < box.x + box.width && y / H >= box.y && y / H < box.y + box.height, (_x, _y, p) => [old[p]!, old[p + 1]!, old[p + 2]!], 1); break;
      }
    }
    return f;
  };

  const other = ordinary.includes("cut") ? background(random(seed + 99)) : undefined, frames: Uint8Array[] = [];
  let change = 0, changed = 0;
  for (let t = 0; t < FRAMES; t++) {
    const f = post(layer(t, false), t);
    if (sig && during(t)) {
      const plain = layer(t, true); let sum = 0, n = 0;
      for (let p = 0; p < f.length; p += 3) { const d = Math.abs(f[p]! - plain[p]!) + Math.abs(f[p + 1]! - plain[p + 1]!) + Math.abs(f[p + 2]! - plain[p + 2]!); if (d > 6) { sum += d / 3; n++; } }
      const minimum = sig.extent === "tiny" || family_ === "stuck-pixel" ? 1 : 40; if (n >= minimum) { change = Math.max(change, sum / n); changed++; }
    }
    if (other && t >= event) { for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p += 3) { const q = (y * WIDTH2 + x) * 3; f[p] = other.pixels[q]!; f[p + 1] = other.pixels[q + 1]!; f[p + 2] = other.pixels[q + 2]!; } }
    if (ordinary.includes("fade")) { const k = Math.min(1, Math.abs(t - event) / 14); for (let p = 0; p < f.length; p++) f[p] = f[p]! * k; }
    if (ordinary.includes("pulse")) { const k = 1 + .12 * Math.sin(t / fps * 6.28 * .8); for (let p = 0; p < f.length; p++) f[p] = Math.min(255, f[p]! * k); }
    if (grain) { const shift = Math.floor(random(seed * 3 + t)() * 60000); for (let p = 0, q = shift; p < f.length; p += 3, q++) { const n = GRAIN[q & 131071]! * grain; f[p] = Math.max(0, Math.min(255, f[p]! + n + .5)); f[p + 1] = Math.max(0, Math.min(255, f[p + 1]! + n + .5)); f[p + 2] = Math.max(0, Math.min(255, f[p + 2]! + n + .5)); } }
    frames.push(f);
  }
  if (sig && family_ !== "stuck-pixel" && family_ !== "line" && family_ !== "bars" && family_ !== "corrupt" && family_ !== "tear" && family_ !== "stuck-area") {
    if (sig.extent === "full") region = { x: 0, y: 0, width: 1, height: 1 };
    else if (elementFamily) { const m = 40 * unit; region = { x: Math.max(0, (tx - target.w - m) / W), y: Math.max(0, (ty - target.h - m) / H), width: Math.min(1, (target.w * 2 + 2 * m) / W), height: Math.min(1, (target.h * 2 + 2 * m) / H) }; }
  }
  return { fps, frames, background: bg.kind, context, ordinary, ...(sig ? { truth: { signature: sig, on, off, region, change: changed ? change : 0 } } : {}) };
}

/** Full-range BT.601 yuv420p, the format the scanner reads. */
export function toYuv(f: Uint8Array, w = W, h = H): Uint8Array {
  const out = new Uint8Array(w * h * 3 / 2), u0 = w * h, v0 = u0 + (w >> 1) * (h >> 1);
  for (let y = 0; y < h; y++) for (let x = 0, p = y * w * 3; x < w; x++, p += 3) out[y * w + x] = .299 * f[p]! + .587 * f[p + 1]! + .114 * f[p + 2]! + .5;
  for (let y = 0; y < h >> 1; y++) for (let x = 0; x < w >> 1; x++) {
    let a = 0, b = 0, c = 0; for (const p of [(y * 2 * w + x * 2) * 3, (y * 2 * w + x * 2 + 1) * 3, ((y * 2 + 1) * w + x * 2) * 3, ((y * 2 + 1) * w + x * 2 + 1) * 3]) { a += f[p]!; b += f[p + 1]!; c += f[p + 2]!; }
    a /= 4; b /= 4; c /= 4; const q = y * (w >> 1) + x;
    out[u0 + q] = Math.max(0, Math.min(255, 128.5 - .168736 * a - .331264 * b + .5 * c)); out[v0 + q] = Math.max(0, Math.min(255, 128.5 + .5 * a - .418688 * b - .081312 * c));
  }
  return out;
}
