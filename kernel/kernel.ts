// AssemblyScript (compiled to WebAssembly SIMD): the loop that reads every pixel. Build: npm run build:kernel
// Explained in src/scan/extract.ts. Frames are full-range yuv420p.

let W: i32, H: i32, C: i32, cols: i32, rows: i32, cells: i32, hold: i32, n: i32, planes: i32;
let frameA: usize, frameB: usize, ref: usize, stuck: usize;
let L: usize, U: usize, V: usize, E: usize, F: usize, A: usize, pU: usize, pV: usize, rU: usize, rV: usize, onset: usize, peak: usize, colP: usize, rowP: usize, back: usize;
let dark: i32, bright: i32;

const CHANGE: f32 = 3, CHROMA: f32 = 4, SPIKE: i32 = 24, STUCK: i32 = 40;

export function setup(width: i32, height: i32, cell: i32, holdFrames: i32): void {
  W = width; H = height; C = cell; hold = holdFrames; n = 0;
  cols = (W + C - 1) / C; rows = (H + C - 1) / C; cells = cols * rows; planes = W * H * 3 / 2;
  let at: usize = (__heap_base + 63) & ~63;
  frameA = at; at += (planes + 127) & ~63; frameB = at; at += (planes + 127) & ~63; ref = at; at += (W * H + 127) & ~63; stuck = at; at += (W * H + 127) & ~63;
  const block: usize = (cells * 4 + 63) & ~63;
  L = at; at += block; U = at; at += block; V = at; at += block; E = at; at += block; F = at; at += block; A = at; at += block;
  pU = at; at += block; pV = at; at += block; rU = at; at += block; rV = at; at += block; onset = at; at += block; peak = at; at += block;
  colP = at; at += (W * 4 + 127) & ~63; rowP = at; at += (H * 4 + 127) & ~63; back = at; at += cells * 12 + 64;
  const need = <i32>((at + 65535) >> 16) - memory.size();
  if (need > 0) memory.grow(need);
  memory.fill(stuck, 0, W * H);
  for (let c = 0; c < cells; c++) store<i32>(onset + (<usize>c << 2), -1);
}
/** Where the next frame should be written. */
export function input(): usize { return n & 1 ? frameB : frameA; }
export function out(i: i32): usize { return i == 0 ? L : i == 1 ? U : i == 2 ? V : i == 3 ? E : i == 4 ? F : i == 5 ? A : i == 6 ? colP : i == 7 ? rowP : i == 8 ? back : stuck; }
export function darkCount(): i32 { return dark; }
export function brightCount(): i32 { return bright; }

@inline function add16(v: v128): v128 { return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(v)); }
@inline function total(v: v128): i32 { return i32x4.extract_lane(v, 0) + i32x4.extract_lane(v, 1) + i32x4.extract_lane(v, 2) + i32x4.extract_lane(v, 3); }
@inline function apart(a: v128, b: v128): v128 { return v128.sub<u8>(v128.max<u8>(a, b), v128.min<u8>(a, b)); }
@inline function fetch(p: usize, w: i32): v128 { return w == 4 ? v128.load32_zero(p) : w == 8 ? v128.load64_zero(p) : v128.load(p); }

let sum: i32, sad: i32, edge: i32, flat: i32, spikes: i32;

function full(cur: usize, prev: usize, first: bool): void {
  let a = i32x4.splat(0), b = a, c = a;
  let f = 0, s = 0, dk = 0, br = 0;
  const step = C < 16 ? C : 16, mask = step == 4 ? 15 : step == 8 ? 255 : 65535;
  const two = i8x16.splat(2), spike = i8x16.splat(<i8>SPIKE), six = i8x16.splat(6), high = i8x16.splat(<i8>249);
  for (let y = 0; y < C; y++) {
    for (let x = 0; x < C; x += step) {
      const v = fetch(cur + x, step), w = fetch(prev + x, step);
      const l = first && x == 0 ? v128.shuffle<u8>(v, v, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14) : fetch(cur + x - 1, step);
      const d = apart(v, w), e0 = apart(v, l), e = step == 16 ? e0 : v128.and(e0, step == 8 ? i64x2(-1, 0) : i32x4(-1, 0, 0, 0));
      a = i32x4.add(a, add16(v)); b = i32x4.add(b, add16(d)); c = i32x4.add(c, add16(e));
      f += popcnt(i8x16.bitmask(i8x16.lt_u(e, two)) & mask);
      s += popcnt(i8x16.bitmask(i8x16.gt_u(d, spike)));
      dk += popcnt(i8x16.bitmask(i8x16.lt_u(v, six)) & mask);
      br += popcnt(i8x16.bitmask(i8x16.gt_u(v, high)));
    }
    cur += W; prev += W;
  }
  sum = total(a); sad = total(b); edge = total(c); flat = f; spikes = s; dark += dk; bright += br;
}
function partial(cur: usize, prev: usize, w: i32, h: i32, first: bool): void {
  sum = 0; sad = 0; edge = 0; flat = 0; spikes = 0;
  for (let y = 0; y < h; y++) {
    let left = <i32>load<u8>(first ? cur : cur - 1);
    for (let x = 0; x < w; x++) {
      const v = <i32>load<u8>(cur + x), d = abs(v - <i32>load<u8>(prev + x)), e = abs(v - left);
      sum += v; sad += d; if (d > SPIKE) spikes++; edge += e; if (e < 2) flat++; if (v < 6) dark++; else if (v > 249) bright++;
      left = v;
    }
    cur += W; prev += W;
  }
}
function distance(a: usize, b: usize, w: i32, h: i32): i32 {
  if (w != C || h != C) { let s = 0; for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) s += abs(<i32>load<u8>(a + x) - <i32>load<u8>(b + x)); a += W; b += W; } return s; }
  let s = i32x4.splat(0); const step = C < 16 ? C : 16;
  for (let y = 0; y < C; y++) { for (let x = 0; x < C; x += step) s = i32x4.add(s, add16(apart(fetch(a + x, step), fetch(b + x, step)))); a += W; b += W; }
  return total(s);
}
function area(p: usize, w: i32, h: i32, stride: i32): i32 {
  let s = 0;
  if (w >= 4 && (w & (w - 1)) == 0) { let v = i32x4.splat(0); const step = w < 16 ? w : 16; for (let y = 0; y < h; y++) { for (let x = 0; x < w; x += step) v = i32x4.add(v, add16(fetch(p + x, step))); p += stride; } return total(v); }
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) s += load<u8>(p + x); p += stride; }
  return s;
}

/** Read the frame just written at input(). Returns how many cells went back to how they were. */
export function read(): i32 {
  const cur = n & 1 ? frameB : frameA, prev = n == 0 ? cur : n & 1 ? frameA : frameB, half = C >> 1, hw = W >> 1, hh = H >> 1, u0 = cur + W * H, v0 = u0 + hw * hh;
  let returned = 0; dark = 0; bright = 0;
  for (let cy = 0, c = 0; cy < rows; cy++) {
    const y = cy * C, h = min(C, H - y), ch = min(half, hh - cy * half);
    for (let cx = 0; cx < cols; cx++, c++) {
      const x = cx * C, w = min(C, W - x), at = y * W + x, cw = min(half, hw - cx * half), q = cy * half * hw + cx * half, i = <usize>c << 2;
      if (w == C && h == C) full(cur + at, prev + at, cx == 0); else partial(cur + at, prev + at, w, h, cx == 0);
      const count = <f32>(w * h), k = <f32>(cw * ch), u = <f32>area(u0 + q, cw, ch, hw) / k, v = <f32>area(v0 + q, cw, ch, hw) / k, s = <f32>sad / count;
      store<f32>(L + i, <f32>sum / count); store<f32>(U + i, u); store<f32>(V + i, v); store<f32>(E + i, <f32>edge / count); store<f32>(F + i, <f32>flat / count);
      const pu = n ? load<f32>(pU + i) : u, pv = n ? load<f32>(pV + i) : v, chroma = abs(u - pu) + abs(v - pv);
      store<f32>(A + i, s + chroma);
      const since = load<i32>(onset + i);
      if (since < 0) {
        if (n && (s >= CHANGE || chroma >= CHROMA || <f32>spikes >= max<f32>(2, count * .02))) {
          for (let j = 0; j < h; j++) memory.copy(ref + at + j * W, prev + at + j * W, w);
          store<f32>(rU + i, pu); store<f32>(rV + i, pv); store<i32>(onset + i, n); store<f32>(peak + i, s + chroma);
        }
      } else {
        const d = <f32>distance(cur + at, ref + at, w, h) / count + abs(u - load<f32>(rU + i)) + abs(v - load<f32>(rV + i)), p = load<f32>(peak + i);
        if (d <= max(min<f32>(1.2, p * .5), p * .22)) {
          const o = back + returned * 12; store<i32>(o, c); store<i32>(o + 4, since); store<f32>(o + 8, p); returned++;
          store<i32>(onset + i, -1);
        } else { if (d > p) store<f32>(peak + i, d); if (n - since >= hold) store<i32>(onset + i, -1); }
      }
      store<f32>(pU + i, u); store<f32>(pV + i, v);
    }
  }
  profiles(cur);
  n++;
  return returned;
}

/** Average of every column and row, used to measure how the whole view moves. */
function profiles(cur: usize): void {
  memory.fill(colP, 0, W * 4);
  const every = H >= 720 ? 4 : H >= 360 ? 2 : 1; let used = 0;
  for (let y = 0; y < H; y++) {
    const row = cur + y * W; let s = i32x4.splat(0), x = 0, rest = 0;
    for (; x + 16 <= W; x += 16) s = i32x4.add(s, add16(v128.load(row + x)));
    for (; x < W; x++) rest += load<u8>(row + x);
    store<f32>(rowP + (<usize>y << 2), <f32>(total(s) + rest) / <f32>W);
    if (y % every) continue;
    used++; x = 0;
    for (; x + 8 <= W; x += 8) {
      const v = i16x8.extend_low_i8x16_u(v128.load64_zero(row + x)), o = colP + (<usize>x << 2);
      v128.store(o, i32x4.add(v128.load(o), i32x4.extend_low_i16x8_u(v))); v128.store(o, i32x4.add(v128.load(o, 16), i32x4.extend_high_i16x8_u(v)), 16);
    }
    for (; x < W; x++) { const o = colP + (<usize>x << 2); store<i32>(o, load<i32>(o) + load<u8>(row + x)); }
  }
  for (let x = 0; x < W; x++) { const o = colP + (<usize>x << 2); store<f32>(o, <f32>load<i32>(o) / <f32>used); }
}

/** Count isolated one- or two-pixel dots in the frame just read. */
export function dots(): void {
  const f = n & 1 ? frameA : frameB, limit = i8x16.splat(<i8>STUCK), one = i8x16.splat(1);
  for (let y = 2; y < H - 2; y++) {
    let x = 2;
    for (; x + 18 <= W; x += 16) {
      const p = f + y * W + x, v = v128.load(p), l = v128.load(p - 2), r = v128.load(p + 2), u = v128.load(p - 2 * W), d = v128.load(p + 2 * W);
      const over = v128.gt<u8>(v128.sub_sat<u8>(v, v128.max<u8>(v128.max<u8>(l, r), v128.max<u8>(u, d))), limit), under = v128.gt<u8>(v128.sub_sat<u8>(v128.min<u8>(v128.min<u8>(l, r), v128.min<u8>(u, d)), v), limit), hit = v128.or(over, under);
      if (v128.any_true(hit)) { const s = stuck + y * W + x; v128.store(s, i8x16.add_sat_u(v128.load(s), v128.and(hit, one))); }
    }
  }
}
