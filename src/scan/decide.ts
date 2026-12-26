// Turns evidence into issues: decides what is a real glitch, joins repeats, and names it.
import type { Evidence, SeriesName, Transient } from "./extract.js";
import { maxHold } from "./extract.js";
import { closest, durationOf, extentOf, family, strengthOf, type Context, type Duration, type Severity } from "./catalog.js";
import type { Region } from "../types.js";
import { median } from "./numbers.js";
import { classify, describe, score, type Model } from "./model.js";
import sensitive from "./sensitive.json" with { type: "json" };
import tuned from "./thresholds.json" with { type: "json" };
import trained from "./model.json" with { type: "json" };

/** Limits found by `npm run improve` on training clips. Never edit these against the test clips. */
export type Thresholds = typeof tuned;
export const DEFAULTS: Thresholds = tuned;

export interface Issue {
  signature: string; family: string; title: string; severity: Severity;
  /** Frames: first wrong frame, and first normal frame after it. */
  on: number; off: number;
  region: Region; occurrences: number;
  /** 0-1. Above 0.5 passed the normal limits. */
  confidence: number;
  measured: { frames: number; areaPercent: number; strength: number; colour?: [number, number, number] };
  /** Pass of the look-back loop that found it. */
  pass: number;
  secondary?: boolean;
}

interface Hit { family: string; variant: string; on: number; off: number; box: Box; area: number; strength: number; margin: number; count: number; full: boolean; colour?: [number, number, number]; duration?: Duration; pass: number }
interface Box { x0: number; y0: number; x1: number; y1: number }

const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1, h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;
  if (w <= 0 || h <= 0) return 0;
  const size = (r: Box) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
  return w * h / Math.min(size(a), size(b));
};
const join = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const together = (a: { on: number; off: number }, b: { on: number; off: number }, slack = 1) => a.on <= b.off + slack && b.on <= a.off + slack;

const NAMED: Array<[string, [number, number, number]]> = [["white", [255, 255, 255]], ["black", [0, 0, 0]], ["grey", [128, 128, 128]], ["red", [230, 30, 30]], ["green", [30, 200, 60]], ["blue", [30, 60, 230]], ["orange", [255, 140, 0]], ["cyan", [0, 220, 230]], ["yellow", [250, 230, 30]]];
export const toRgb = (y: number, u: number, v: number): [number, number, number] => [y + 1.402 * (v - 128), y - .344 * (u - 128) - .714 * (v - 128), y + 1.772 * (u - 128)].map(c => Math.round(Math.max(0, Math.min(255, c)))) as [number, number, number];
export function nameColour(rgb: [number, number, number]): string {
  let best = "grey", low = Infinity;
  for (const [name, c] of NAMED) { const d = Math.hypot(rgb[0] - c[0], rgb[1] - c[1], rgb[2] - c[2]); if (d < low) { low = d; best = name; } }
  return best;
}

/** A problem already found elsewhere in the clip. */
export interface Hint { region: Region; strength: number; frames: number }

/** Scoped to one scan (or a threshold search) over immutable evidence. */
export type ScoreCache = WeakMap<Evidence, { trees: Model["trees"]; bias: number; rows: Array<[Transient, number, number[]]> }>;
export interface DecideOptions {
  scores?: ScoreCache;
  hints?: Hint[];
  thresholds?: Thresholds;
  model?: Model;
  /** Turn off the look-back loop for the ablation study. */
  lookBack?: boolean;
  /** Sensitivity multiplier for issues marked as missed. */
  taught?: (box: Region, frames: number, strength: number) => number;
}

const regionOf = (e: Evidence, b: Box): Region => ({ x: b.x0 / e.cols, y: b.y0 / e.rows, width: (b.x1 - b.x0 + 1) / e.cols, height: (b.y1 - b.y0 + 1) / e.rows });

/** How far each candidate is past the point where the model calls it a glitch (1 = exactly there). */
function marginsOf(e: Evidence, options: DecideOptions, features?: Map<Transient, number[]>): Map<Transient, number> {
  const model = options.model ?? trained as Model, odds = (v: number) => v / (1 - Math.min(.9999, v)), needed = odds(model.cut), out = new Map<Transient, number>();
  const cached = options.scores?.get(e);
  let scored: Array<[Transient, number, number[]]>;
  if (cached && cached.trees === model.trees && cached.bias === model.bias) scored = cached.rows;
  else {
    scored = describe(e).map(({ t, x }) => [t, odds(score(model, x)), x]);
    options.scores?.set(e, { trees: model.trees, bias: model.bias, rows: scored });
  }
  for (const [t, value, x] of scored) {
    features?.set(t, x);
    out.set(t, Math.min(20, Math.sqrt(value / needed) * (options.taught?.(regionOf(e, t), t.off - t.on, t.strength) ?? 1)));
  }
  return out;
}
/** Everything that changed and came back, reported or not. */
export const candidates = (e: Evidence) => [...marginsOf(e, {})].map(([t, margin]) => ({ on: t.on, off: t.off, strength: t.strength, margin, region: regionOf(e, t) }));

export function decide(e: Evidence, options: DecideOptions = {}): { issues: Issue[]; passes: number; perPass: number[] } {
  const p = options.thresholds ?? DEFAULTS, n = e.frames, s = e.series, cells = e.cols * e.rows, hold = maxHold(e.fps);
  const whole: Box = { x0: 0, y0: 0, x1: e.cols - 1, y1: e.rows - 1 };
  const toRegion = (b: Box): Region => regionOf(e, b);
  const cut = (t: number) => t > 0 && s.moving[t]! > .5 && s.match[t]! < .5;
  const around = (name: SeriesName, t: number, k: number) => { const v = s[name]; return [median(v.slice(Math.max(0, t - 3), t)), median(v.slice(t + k, t + k + 3))] as const; };
  const panX = Array.from({ length: n }, (_, t) => median(s.dx.slice(Math.max(1, t - 6), t + 7))), panY = Array.from({ length: n }, (_, t) => median(s.dy.slice(Math.max(1, t - 6), t + 7)));
  const typicalMoving = Array.from({ length: n }, (_, t) => median(s.moving.slice(Math.max(1, t - 10), t + 11)));
  const contextAt = (t: number): Context => Math.hypot(panX[t]!, panY[t]!) > .35 && typicalMoving[t]! > .08 ? "camera" : typicalMoving[t]! > .003 ? "objects" : "still";
  const hits: Hit[] = [];
  const add = (h: Omit<Hit, "count" | "pass" | "full"> & { full?: boolean; count?: number }) => hits.push({ count: 1, pass: 1, full: h.area >= .6, ...h });

  // ---- Whole-picture values that leave their level and come back.
  const spells: Array<{ on: number; off: number; margin: number }> = [];
  const LIMITS: Array<[SeriesName, number]> = [["luma", p.spellLuma], ["u", p.spellChroma], ["v", p.spellChroma], ["chroma", p.spellChroma], ["contrast", p.spellContrast]];
  for (const [name, limit] of LIMITS) for (let on = 1; on < n - 1; on++) {
    const v = s[name];
    if (Math.abs(v[on]! - v[on - 1]!) < limit * .7) continue;
    for (let k = 1; k <= hold && on + k < n; k++) {
      const [a, b] = around(name, on, k), base = (a + b) / 2, deviation = Math.abs(v[on]! - base);
      if (deviation < limit || Math.abs(a - b) > deviation * p.spellReturn) continue;
      let inside = Infinity; for (let i = on; i < on + k; i++) inside = Math.min(inside, Math.abs(v[i]! - base));
      if (inside < deviation * .45 || Math.abs(v[on + k]! - v[on + k - 1]!) < deviation * .45) continue;
      spells.push({ on, off: on + k, margin: deviation / limit }); break;
    }
  }
  // Fine detail is a ratio, not a level.
  for (let on = 1; on < n - 1; on++) for (let k = 1; k <= hold && on + k < n; k++) {
    const [a, b] = around("edge", on, k), base = (a + b) / 2;
    if (base < .3 || Math.abs(a - b) > base * .12) continue;
    const ratios = s.edge.slice(on, on + k).map(v => v / base), low = Math.max(...ratios), high = Math.min(...ratios);
    const amount = low < 1 ? 1 / Math.max(low, .01) - 1 : high > 1 ? high - 1 : 0;
    if (amount < p.spellEdge || Math.abs(s.edge[on + k]! / base - 1) > .1 + amount * .3 || Math.abs(s.edge[on - 1]! / base - 1) > .1 + amount * .3) continue;
    spells.push({ on, off: on + k, margin: amount / p.spellEdge }); break;
  }

  // ---- Areas that changed and came back.
  const features = new Map<Transient, number[]>();
  const margins = marginsOf(e, options, features);

  const taken = new Set<Transient>();
  let passes = 0; const perPass: number[] = [];
  const accepted: Array<{ t: Transient; margin: number; pass: number }> = [];
  // The look-back loop: every pass asks "is there anything else like what was just found?" with a lower limit
  // near known problems, and stops only when a whole pass adds nothing.
  for (;;) {
    passes++;
    let found = 0;
    for (const [t, m] of margins) {
      if (taken.has(t)) continue;
      const again = m >= p.lookBack && options.lookBack !== false && options.hints?.some(h => { const q = toRegion(t), w = Math.min(h.region.x + h.region.width, q.x + q.width) - Math.max(h.region.x, q.x), v = Math.min(h.region.y + h.region.height, q.y + q.height) - Math.max(h.region.y, q.y); return w > 0 && v > 0 && w * v > .4 * Math.min(q.width * q.height, h.region.width * h.region.height) && t.strength < h.strength * 2 && h.strength < t.strength * 2 && t.off - t.on <= h.frames * 3 && h.frames <= (t.off - t.on) * 3; })
        || passes > 1 && m >= p.lookBack && accepted.some(a => overlap(a.t, t) > .4 && Math.sign(a.t.dY) === Math.sign(t.dY) && Math.max(a.t.cells, t.cells) <= 3 * Math.min(a.t.cells, t.cells));
      if (m < 1 && !again) continue;
      taken.add(t); accepted.push({ t, margin: m, pass: passes }); found++;
    }
    perPass.push(found);
    if (!found || options.lookBack === false) break;
  }

  // ---- Join areas that go wrong at the same moment into one event.
  interface Event { on: number; off: number; parts: Transient[]; margin: number; pass: number; box: Box; cells: number }
  const events: Event[] = [];
  for (const { t, margin, pass } of accepted.sort((a, b) => a.t.on - b.t.on || b.t.cells - a.t.cells)) {
    const same = events.find(v => v.on === t.on && Math.abs(v.off - t.off) <= (t.compensated ? 1 : 0));
    if (same) { same.parts.push(t); same.margin = Math.max(same.margin, margin); same.pass = Math.min(same.pass, pass); same.box = join(same.box, t); same.cells += t.cells; }
    else events.push({ on: t.on, off: t.off, parts: [t], margin, pass, box: { x0: t.x0, y0: t.y0, x1: t.x1, y1: t.y1 }, cells: t.cells });
  }
  for (const spell of spells) {
    if (cut(spell.on) && cut(spell.off) === false && s.moving[spell.off]! < .2) continue;
    if (events.some(v => v.cells >= cells * .5 && together(v, spell, 0))) continue;
    if (hits.some(h => h.full && together(h, spell, 0))) continue;
    const wide = events.filter(v => v.on === spell.on && Math.abs(v.off - spell.off) <= 1).reduce((a, v) => a + v.cells, 0) / cells;
    const local = events.some(v => v.on === spell.on && v.off === spell.off) && wide < .5;
    if (local) continue;
    const h = nameWhole(e, spell.on, spell.off, panX, panY);
    add({ ...h, on: spell.on, off: spell.off, box: whole, area: 1, margin: spell.margin });
  }
  for (const v of events) {
    const area = v.cells / cells, strength = v.parts.reduce((a, t) => a + t.strength * t.cells, 0) / v.cells;
    const named = area >= .6 ? nameWhole(e, v.on, v.off, panX, panY) : nameLocal(e, v.parts, v.box, area);
    const main = v.parts[0]!;
    const classifier = (options.model ?? trained as Model).families;
    // Preserve structural rules for full-frame faults, line defects and placeholders.
    if (classifier && area < .6 && !["bars", "line", "missing-texture"].includes(named.family)) {
      const predicted = classify(classifier, features.get(main)!);
      if (predicted && predicted !== named.family) {
        named.family = predicted;
        named.variant = family(predicted).variants[0]!;
      }
    }
    hits.push({ ...named, on: v.on, off: v.off, box: area >= .6 ? whole : v.box, area, strength, margin: v.margin, count: 1, full: area >= .6, pass: v.pass, colour: toRgb(main.Y, main.U, main.V) });
  }

  // ---- Movement of the whole view.
  const jx = s.dx.map((v, t) => v - panX[t]!), jy = s.dy.map((v, t) => v - panY[t]!);
  const kick = (t: number) => Math.hypot(jx[t]!, jy[t]!) * (e.width / 320 >= 1 ? 320 / e.width : 1);
  const sure = (t: number) => s.match[t]! > p.shiftMatch;
  const turns: number[] = [];
  for (let t = 2; t < n; t++) if (kick(t) >= p.shake && kick(t - 1) >= p.shake && jx[t]! * jx[t - 1]! + jy[t]! * jy[t - 1]! < 0 && sure(t) && sure(t - 1)) turns.push(t);
  for (let i = 0; i < turns.length;) {
    let j = i; while (j + 1 < turns.length && turns[j + 1]! - turns[j]! <= 4) j++;
    if (j - i + 1 >= p.shakeTurns) {
      const on = turns[i]! - 1, off = turns[j]! + 1, x = median(jx.slice(on, off).map(Math.abs)), y = median(jy.slice(on, off).map(Math.abs));
      add({ family: "shake", variant: x > 2 * y ? "horizontal" : y > 2 * x ? "vertical" : "both", on, off, box: whole, area: 1, strength: 8 * Math.max(...turns.slice(i, j + 1).map(kick)), margin: 2 });
    }
    i = j + 1;
  }
  for (let on = 1; on < n - 1; on++) {
    if (kick(on) < p.jump || !sure(on)) continue;
    for (let k = 1; k <= hold && on + k < n; k++) {
      const t = on + k;
      if (kick(t) < p.jump * .7 || !sure(t)) continue;
      if (Math.hypot(jx[on]! + jx[t]!, jy[on]! + jy[t]!) > .3 * Math.hypot(jx[on]!, jy[on]!)) break;
      add({ family: "jump", variant: direction(jx[on]!, jy[on]!), on, off: t, box: whole, area: 1, strength: 5 * kick(on), margin: kick(on) / p.jump });
      break;
    }
  }
  for (let t = 3; t < n - 2; t++) {
    const v = Math.hypot(panX[t]!, panY[t]!);
    if (v < p.skipSpeed * e.width / 320 || !sure(t)) continue;
    const ratio = (s.dx[t]! * panX[t]! + s.dy[t]! * panY[t]!) / (v * v), calm = (i: number) => Math.abs((s.dx[i]! * panX[t]! + s.dy[i]! * panY[t]!) / (v * v) - 1) < .35;
    if (ratio > p.skipRatio && calm(t - 1) && calm(t + 1) && calm(t - 2) && calm(t + 2)) add({ family: "skip", variant: ratio < 2.5 ? "lost-1" : ratio < 3.5 ? "lost-2" : ratio < 5 ? "lost-3" : "lost-5", on: t, off: t + 1, box: whole, area: 1, strength: 40, margin: ratio / p.skipRatio });
    if (ratio < -.5 && calm(t - 1) || ratio < -.5 && calm(t + 2)) add({ family: "rewind", variant: ratio > -1.5 ? "swapped-pair" : ratio > -2.5 ? "back-2" : "back-4", on: t, off: t + 1, box: whole, area: 1, strength: 40, margin: 2 });
  }
  // Time running backwards with a still camera: the picture is nearer to two frames ago than to the last one.
  for (let t = 3; t < n - 2; t++) {
    if (contextAt(t) !== "objects" || s.back[t]! < p.back || s.activity[t]! < p.backActivity) continue;
    const usual = median(s.back.slice(Math.max(2, t - 8), t + 9));
    if (usual > .1) continue;
    if (e.transients.some(q => margins.has(q) && margins.get(q)! >= 1 && q.on <= t && q.off >= t)) continue;
    add({ family: "rewind", variant: "back-1", on: t, off: t + 1, box: whole, area: 1, strength: 40, margin: s.back[t]! / p.back });
  }
  // ---- Freezes: movement stops dead and resumes at speed.
  const act = s.activity;
  const frozen = (t: number) => act[t]! < p.freezeFloor || act[t]! < p.freezeRatio * Math.min(median(act.slice(Math.max(1, t - 6), t)), median(act.slice(t + 1, t + 1 + hold)));
  const freezes: Array<[number, number]> = [];
  for (let on = 3; on < n - 2; on++) {
    if (!frozen(on) || frozen(on - 1)) continue;
    let off = on; while (off < n - 1 && act[off]! < Math.max(p.freezeFloor, .15 * act[on - 1]!)) off++;
    if (off - on > hold || off >= n - 1 || off === on) { on = Math.max(on, off); continue; }
    const before = median(act.slice(Math.max(1, on - 4), on)), after = median(act.slice(off, off + 4)), last = act[on - 1]!;
    if (Math.min(before, last, after, act[off]!) >= p.freezeMotion && last >= .5 * before && act[off]! >= .5 * after && Math.max(...act.slice(on, off)) < p.freezeRatio * Math.min(last, after)) freezes.push([on, off]);
    on = off;
  }
  // A recorder can repeat frames when it samples faster than the app renders.
  // Only discount short repeats that are common locally. A longer stall in the
  // same clip still matters, as does an isolated one-frame hitch.
  for (const [on, off] of freezes) {
    if (off - on <= 2) {
      const nearby = freezes.filter(([start, end]) => Math.abs(start - on) <= e.fps / 2 && end - start >= off - on);
      if (nearby.length >= 4) continue;
    }
    if (hits.some(h => h.full && together(h, { on, off }, 0))) continue;
    add({ family: "hitch", variant: act[off]! > 1.5 * median(act.slice(off + 1, off + 5)) ? "catches-up" : "resumes", on, off, box: whole, area: 1, strength: 40, margin: median(act.slice(Math.max(1, on - 4), on)) / p.freezeMotion });
  }
  // ---- Areas left behind.
  for (const a of e.stale) {
    const share = a.cells / cells, box = { x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 }, fill = a.cells / ((a.x1 - a.x0 + 1) * (a.y1 - a.y0 + 1));
    if (share < p.staleShare || fill < p.staleFill || a.motion < .12 || share > .92) continue;
    if (hits.some(h => h.full && together(h, a, 0))) continue;
    const tear = a.width > .9 && a.off - a.on <= 3;
    add({ family: tear ? "tear" : "stuck-area", variant: tear ? a.y0 <= 1 ? "top-behind" : a.y1 >= e.rows - 2 ? "bottom-behind" : "band-behind" : a.y1 - a.y0 > e.rows * .85 ? "column" : "rectangle", on: a.on, off: a.off, box, area: share, strength: 40, margin: share / p.staleShare, full: false });
  }
  for (const d of e.specks) if (contextAt(n >> 1) === "camera" && d.activity >= p.speckActivity && d.share >= p.speckShare) {
    const c = { x: Math.floor(d.x / e.cell), y: Math.floor(d.y / e.cell) };
    add({ family: "stuck-pixel", variant: "white-1", on: 0, off: n, box: { x0: c.x, y0: c.y, x1: c.x, y1: c.y }, area: 1 / cells, strength: 60, margin: 1.5, duration: "always" });
  }
  for (const m of e.placeholders) {
    const share = m.cells / cells, fill = m.cells / ((m.x1 - m.x0 + 1) * (m.y1 - m.y0 + 1));
    if (m.cells < p.magentaCells || (fill < .3 && contextAt(m.on) !== "camera")) continue;
    const long = m.off - m.on > hold;
    for (let i = hits.length - 1; i >= 0; i--) if (!hits[i]!.full && together(hits[i]!, m, 0) && overlap(hits[i]!.box, m) > .3) hits.splice(i, 1);
    add({ family: "missing-texture", variant: "solid", on: m.on, off: m.off, box: { x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1 }, area: share, strength: 80, margin: 3, colour: [255, 0, 255], full: false, ...(long ? { duration: "always" as const } : {}) });
  }

  return { issues: finalize(), passes, perPass };

  /** Join repeats into flicker, let whole-picture problems absorb their local side effects, and name everything. */
  function finalize(): Issue[] {
    const rank = (h: Hit) => ["jump", "shake", "skip", "rewind"].includes(h.family) ? 2 : h.family === "hitch" ? 0 : 1;
    let list = [...hits].sort((a, b) => a.on - b.on || b.area - a.area);
    // Repeats in the same place.
    const merged: Hit[] = [], gap = Math.max(3, Math.round(e.fps * .3));
    for (const h of list) {
      const same = h.duration ? undefined : merged.find(m => !m.duration && m.family !== "hitch" && h.family !== "hitch" && m.family !== "shake" && h.family !== "shake" && m.full === h.full && h.on - m.off <= gap && (h.full || overlap(m.box, h.box) > .4));
      if (!same) { merged.push({ ...h }); continue; }
      if (h.on === same.on || h.on < same.off) { if (rank(h) > rank(same) || (rank(h) === rank(same) && h.margin > same.margin && h.off - h.on >= same.off - same.on)) { same.family = h.family; same.variant = h.variant; } }
      else same.count++;
      same.off = Math.max(same.off, h.off); same.margin = Math.max(same.margin, h.margin); same.area = Math.max(same.area, h.area); same.strength = Math.max(same.strength, h.strength); if (!h.full) same.box = join(same.box, h.box); same.pass = Math.min(same.pass, h.pass);
    }
    for (const m of merged) if (m.count >= 3) {
      const every = (m.off - m.on) / m.count, pace = every <= 2.6 ? "every-frame" : "every-few";
      if (m.full) {
        if (m.family === "jump" || m.family === "rewind") { m.variant = m.variant === "up" || m.variant === "down" ? "vertical" : "horizontal"; m.family = "shake"; }
        else { const tone = m.family === "tint" ? "tint" : s.luma[m.on]! >= s.luma[Math.max(0, m.on - 1)]! ? "bright" : "dark"; m.family = "strobe"; m.variant = `${tone}-${pace}`; }
      } else if (m.family !== "zfight") {
        const tone = m.family === "dropout" ? "vanish" : ["tint", "recolour"].includes(m.family) ? "colour" : m.colour && m.colour[0] + m.colour[1] + m.colour[2] > 380 ? "bright" : "dark";
        m.family = m.variant === "striped" ? "zfight" : "flicker"; m.variant = `${tone}-${pace}`;
      }
    }
    // Whole-picture problems explain smaller ones that happen at the same time.
    const wide = merged.filter(m => m.full);
    list = merged.filter(m => m.full ? !wide.some(w => w !== m && together(w, m, 0) && (rank(w) > rank(m) || (rank(w) === rank(m) && (w.margin > m.margin || (w.margin === m.margin && wide.indexOf(w) < wide.indexOf(m))))))
      : m.duration ? true : !wide.some(w => together(w, m)));
    return list.map((h): Issue => {
      const f = family(h.family), frames = h.off - h.on, spread = (h.box.x1 - h.box.x0 + 1) * (h.box.y1 - h.box.y0 + 1) / cells;
      const signature = closest({ family: h.family, variant: h.variant, extent: h.full ? "full" : extentOf(Math.min(1, Math.max(h.area, spread * .5))), duration: h.duration ?? durationOf(frames, e.fps), strength: strengthOf(h.strength), context: contextAt(h.on) });
      return { signature: signature.id, family: f.id, title: f.title, severity: f.severity, on: h.on, off: h.off, region: toRegion(h.box), occurrences: h.count, confidence: Number((h.margin / (h.margin + 1)).toFixed(2)), measured: { frames, areaPercent: Number((h.area * 100).toFixed(2)), strength: Number(h.strength.toFixed(1)), ...(h.colour ? { colour: h.colour } : {}) }, pass: h.pass };
    }).sort((a, b) => a.on - b.on);
  }
}

const direction = (dx: number, dy: number): string => {
  const x = Math.abs(dx) > .4 * Math.abs(dy) ? dx > 0 ? "right" : "left" : "", y = Math.abs(dy) > .4 * Math.abs(dx) ? dy > 0 ? "down" : "up" : "";
  return y && x ? `${y}-${x}` : y || x || "right";
};

type Named = { family: string; variant: string; strength: number };

/** What happened to the whole picture between frame on-1 and frame on? */
function nameWhole(e: Evidence, on: number, off: number, panX: number[], panY: number[]): Named {
  const s = e.series, b = on - 1, dl = s.luma[on]! - s.luma[b]!, du = s.u[on]! - s.u[b]!, dv = s.v[on]! - s.v[b]!;
  const contrast = s.contrast[on]! / Math.max(1, s.contrast[b]!), edge = s.edge[on]! / Math.max(.2, s.edge[b]!), chroma = s.chroma[on]! / Math.max(1, s.chroma[b]!);
  const dx = s.dx[on]! - panX[on]!, dy = s.dy[on]! - panY[on]!, strength = Math.max(s.activity[on]!, Math.abs(dl) + Math.abs(du) + Math.abs(dv));
  if (s.mirror[on] && s.mirror[Math.min(off, e.frames - 1)]) return { family: "mirror", variant: ["", "left-right", "upside-down", "rotated"][s.mirror[on]!]!, strength };
  if (s.match[on]! > .8 && Math.hypot(dx, dy) > 1.2 && edge > .7 && edge < 1.4) return { family: "jump", variant: direction(dx, dy), strength };
  // A wash of one colour shrinks contrast and detail together and pulls the average toward that colour.
  if (contrast < .87 && edge < .92 && Math.abs(contrast - edge) < .22) {
    const a = 1 - contrast, pull = (now: number, was: number) => (now - was * contrast) / a;
    const y = pull(s.luma[on]!, s.luma[b]!), u = pull(s.u[on]!, s.u[b]!), v = pull(s.v[on]!, s.v[b]!);
    const shift = Math.abs(dl) + Math.abs(du) + Math.abs(dv);
    if (shift > 3 && y > -30 && y < 285) return { family: "flash", variant: nameColour(toRgb(y, u, v)), strength: Math.max(strength, a * 90) };
  }
  if (edge > 1.35 && contrast < 1.5) return { family: "noise", variant: chroma > 1.25 ? "coloured" : edge > 3 ? "speckles" : "grey", strength };
  if (edge < .8 && contrast > .75) return s.flat[on]! > .72 && s.flat[on]! - s.flat[b]! > .12 ? { family: "pixelated", variant: "blocks", strength } : { family: "blur", variant: "soft", strength };
  if (Math.abs(du) + Math.abs(dv) > .55 * Math.abs(dl) && Math.abs(du) + Math.abs(dv) > 2 || Math.abs(chroma - 1) > .35 && Math.abs(dl) < 12) return { family: "tint", variant: chroma < .3 ? "grey" : Math.abs(du) > Math.abs(dv) ? du < 0 ? "no-blue" : "cool" : dv < 0 ? "no-red" : "warm", strength };
  if (Math.abs(dl) > 2.5) return { family: "exposure", variant: dl > 0 ? s.bright[on]! - s.bright[b]! > .08 ? "blown" : "brighter" : s.dark[on]! - s.dark[b]! > .08 ? "crushed" : "darker", strength };
  if (contrast > 1.12) return { family: "exposure", variant: "harsh", strength };
  if (contrast < .9) return { family: "exposure", variant: "washed-out", strength };
  return { family: "zoom", variant: edge < 1 ? "bigger" : "smaller", strength };
}

function nameLocal(e: Evidence, parts: Transient[], box: Box, area: number): Named {
  const total = parts.reduce((a, t) => a + t.cells, 0), avg = (key: "strength" | "dY" | "dU" | "dV" | "dEdge" | "dFlat" | "edgeBefore" | "spread" | "Y" | "U" | "V" | "stood" | "stands") => parts.reduce((a, t) => a + t[key] * t.cells, 0) / total;
  const strength = avg("strength"), rgb = toRgb(avg("Y"), avg("U"), avg("V")), colour = nameColour(rgb), w = box.x1 - box.x0 + 1, h = box.y1 - box.y0 + 1;
  const solid = avg("spread") < 14 && avg("edgeBefore") + avg("dEdge") < 4;
  const thin = (short: number, long: number, full: number) => short <= Math.max(2, 16 / e.cell) && long >= full * .55;
  if (avg("U") >= 185 && avg("V") >= 205) return { family: "missing-texture", variant: "solid", strength };
  if (thin(h, w, e.cols)) return { family: "line", variant: `row-${line(rgb)}`, strength };
  if (thin(w, h, e.rows)) return { family: "line", variant: `column-${line(rgb)}`, strength };
  const across = w >= e.cols * .9, down = h >= e.rows * .9;
  if ((across || down) && avg("spread") < 25 && total / (w * h) < 1.01) {
    const tone = avg("Y") > 128 ? "white" : "black", edges = [box.x0 === 0, box.x1 === e.cols - 1, box.y0 === 0, box.y1 === e.rows - 1];
    if (parts.length === 2 && across && down) return { family: "bars", variant: `${parts[0]!.x1 - parts[0]!.x0 > parts[0]!.y1 - parts[0]!.y0 ? "letterbox" : "pillarbox"}-${tone}`, strength };
    if (parts.length <= 2 && down && !across && edges[0]) return { family: "bars", variant: `left-${tone}`, strength };
    if (parts.length <= 2 && down && !across && edges[1]) return { family: "bars", variant: `right-${tone}`, strength };
    if (parts.length <= 2 && across && !down && edges[2]) return { family: "bars", variant: `top-${tone}`, strength };
    if (parts.length <= 2 && across && !down && edges[3]) return { family: "bars", variant: `bottom-${tone}`, strength };
  }
  if (parts.length >= 4) return { family: "corrupt", variant: avg("dEdge") > 4 ? "garbage" : avg("dEdge") < -2 ? "smeared" : "misplaced", strength };
  const detail = avg("dEdge") / Math.max(1, avg("edgeBefore"));
  if (detail > .8 && avg("dEdge") > 6 && area > .01) return { family: "noise", variant: "grey", strength };
  if (parts.length === 2 && parts[1]!.cells > parts[0]!.cells * .35) {
    const [a, b] = parts[0]!.stood > parts[1]!.stood ? parts : [parts[1]!, parts[0]!];
    return { family: "displaced", variant: direction(b!.x0 + b!.x1 - a!.x0 - a!.x1, b!.y0 + b!.y1 - a!.y0 - a!.y1), strength };
  }
  if (avg("stood") > 12 && avg("stands") < .45 * avg("stood")) return { family: "dropout", variant: "panel", strength };
  if (Math.abs(avg("dEdge")) > 3 && avg("spread") > 25 && avg("stood") < 20 && avg("stands") < 30) return { family: "zfight", variant: "striped", strength };
  if (avg("stood") > 12 && avg("stands") > 12 && Math.abs(avg("dEdge")) < 1.5) return { family: "recolour", variant: colour, strength };
  if (!solid && area > .03 && detail < -.3) return { family: "blur", variant: "soft", strength };
  if (!solid && area > .03 && Math.abs(avg("dU")) + Math.abs(avg("dV")) > Math.abs(avg("dY"))) return { family: "tint", variant: "warm", strength };
  if (!solid && area > .03 && Math.abs(avg("dY")) > 6) return { family: "exposure", variant: avg("dY") > 0 ? "brighter" : "darker", strength };
  if (!solid) return { family: "resize", variant: "bigger", strength };
  return { family: "blink", variant: colour, strength };
}
const line = (rgb: [number, number, number]) => { const c = nameColour(rgb), spread = Math.max(...rgb) - Math.min(...rgb); return spread < 25 ? rgb[0] > 110 ? "white" : "black" : c === "orange" ? "red" : c === "cyan" ? "blue" : c === "grey" ? "white" : c; };

/** A second opinion on the same pixels, using the frozen 0.5.0 model. */
export function additionalIssues(primary: Issue[], secondary: Issue[]): Issue[] {
  return secondary.filter(b => !primary.some(a => {
    if (a.off <= b.on || b.off <= a.on) return false;
    const u = a.region, v = b.region;
    const w = Math.min(u.x + u.width, v.x + v.width) - Math.max(u.x, v.x);
    const h = Math.min(u.y + u.height, v.y + v.height) - Math.max(u.y, v.y);
    return w > 0 && h > 0 && w * h >= .5 * Math.max(u.width * u.height, v.width * v.height);
  })).map(i => ({ ...i, secondary: true }));
}

export function sensitiveIssues(evidence: Evidence): Issue[] {
  return decide(evidence, sensitive).issues;
}
