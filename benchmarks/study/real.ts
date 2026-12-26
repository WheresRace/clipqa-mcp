// The real-footage test. Takes recordings of real apps and games, cuts short stretches out of them, and
//   1. scans them untouched: what is reported there is a false alarm, or a real glitch in the recording
//   2. puts one known oddity from the database into them and checks that it is reported
// Apps are split in two groups. Training only ever sees the first group; results come from the second.
// Nothing leaves this computer: only counts are saved, never frames or window titles.
//   node --import tsx benchmarks/study/real.ts draw --set test --shard 0/2      cut and measure (resumable)
//   node --import tsx benchmarks/study/real.ts report --set test                results
//   node --import tsx benchmarks/study/real.ts pictures out.jpg --set train     alarms on untouched footage, to judge by eye
// --from footage.json uses openly licensed videos from Wikimedia Commons instead, so anyone can repeat the test.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { serialize } from "node:v8";
import sharp, { type OverlayOptions } from "sharp";
import { resolveConfig } from "../../src/config.js";
import { MediaProcessor } from "../../src/media.js";
import { NodeCommandRunner } from "../../src/process-runner.js";
import { signatures } from "../../src/scan/catalog.js";
import { decide } from "../../src/scan/decide.js";
import { readClips } from "./cache.js";
import { interval, judge } from "./pool.js";
import { AFTER, BEFORE, drawClip, FRAMES, random, setSize, VISIBLE } from "./scenes.js";
import { examine, type Drawn } from "./worker.js";

const text = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const [, , command, output] = process.argv, SET = text("set") ?? "test", PER_APP = Number(text("per-app") ?? 40), [part, parts] = (text("shard") ?? "0/1").split("/").map(Number) as [number, number];
const config = resolveConfig(), runner = new NodeCommandRunner(), media = new MediaProcessor(config.ffmpegPath, config.ffprobePath, runner), folder = "benchmarks/study/.cache";
try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed here */ }

if (!["train", "test", "audit"].includes(SET)) throw new Error("Unknown study split");
const TURNS = Number(text("turns") ?? 6);
interface Source { video: string; app: string; id: number; url?: string }
interface Footage { app: string; set: "train" | "test"; title: string; url: string; license: string }
async function sources(): Promise<Source[]> {
  const from = text("from"), found: Array<{ video: string; app: string }> = [];
  if (from) return (JSON.parse(await fs.readFile(from, "utf8")) as Footage[]).map((f, id) => ({ ...f, id, video: path.join(os.tmpdir(), `clipqa-footage-${id}${path.extname(new URL(f.url).pathname)}`) })).filter(f => f.set === SET);
  for (const id of (await fs.readdir(config.dataDir)).sort()) {
    const s = await fs.readFile(path.join(config.dataDir, id, "session.json"), "utf8").then(t => JSON.parse(t) as { state: string; videoPath: string; target: { title?: string } }, () => undefined);
    if (s?.state === "stopped" && existsSync(s.videoPath)) found.push({ video: s.videoPath, app: (s.target.title ?? "screen").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim() });
  }
  const apps = [...Map.groupBy(found, f => f.app)].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  // Big and small apps go to both groups by turns.
  return apps.filter((_, i) => (i % 2 === 0) === (SET !== "test")).flatMap(([app, list], a) => Array.from({ length: Math.min(PER_APP, list.length) }, (_, k) => ({ ...list[Math.floor(k * list.length / Math.min(PER_APP, list.length))]!, app: `app-${a + 1}`, id: a * 1000 + k })));
}

function cut(video: string, start: number, seconds: number, filter: string, bytes: number): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const p = spawn(config.ffmpegPath, ["-loglevel", "error", "-threads", "2", "-ss", start.toFixed(3), "-i", video, "-t", seconds.toFixed(3), "-an", "-vf", filter, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }), chunks: Buffer[] = [];
    p.stdout.on("data", d => chunks.push(d as Buffer)); p.on("error", reject);
    p.on("close", () => { const all = Buffer.concat(chunks); resolve(Array.from({ length: Math.floor(all.length / bytes) }, (_, i) => new Uint8Array(all.subarray(i * bytes, (i + 1) * bytes)))); });
  });
}
async function fetchVideo(s: Source): Promise<void> {
  if (!s.url || existsSync(s.video)) return;
  for (let attempt = 0; ; attempt++) {
    const reply = await fetch(s.url, { headers: { "User-Agent": "clipqa-study/1.0 (video glitch detection test)" } });
    if (reply.ok) { await fs.writeFile(s.video, Buffer.from(await reply.arrayBuffer())); return; }
    if (attempt >= 5) throw new Error(`Could not download ${s.url}: ${reply.status}`);
    await new Promise(resolve => setTimeout(resolve, Math.min(120, Number(reply.headers.get("retry-after")) || 20 * (attempt + 1)) * 1000));
  }
}
/** A stretch of one recording: the whole picture made smaller, or a part of it at its real pixels. */
async function stretch(s: Source, turn: number) {
  const info = await media.probe(s.video).catch(() => undefined), r = random(s.id * 131 + turn * 17 + 5), fps = info ? Math.round(info.exactFps) : 0, need = (FRAMES + BEFORE + AFTER) / Math.max(1, fps);
  if (!info || fps < 20 || fps > 60 || info.duration < need + .2) return undefined;
  const small = Math.floor(turn / 3) % 2 === 1, w = small ? 320 : 640, h = small ? 180 : 360;
  if (info.width < w || info.height < h) return undefined;
  const filter = small ? `crop=${w}:${h}:${Math.floor(r() * (info.width - w))}:${Math.floor(r() * (info.height - h))}` : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`, start = r() * (info.duration - need - .1);
  setSize(w, h);
  const frames = await cut(s.video, start, need + .05, `fps=${fps},${filter}`, w * h * 3);
  return frames.length < FRAMES + BEFORE + AFTER ? undefined : { real: { frames, fps, name: s.app }, start };
}
const seedOf = (s: Source, turn: number) => (SET === "audit" ? 100_000_000 : SET === "train" ? 20_000_000 : 30_000_000) + s.id * 1000 + turn, file = (n: number | string) => path.join(folder, `real-${SET}-${n}.bin`);

async function draw(): Promise<void> {
  await fs.mkdir(folder, { recursive: true });
  const all = await sources(), started = Date.now(), done = new Set<number>(), count = signatures().length; let made = 0, hidden = 0;
  for await (const d of readClips(file(part))) done.add(d.seed);
  // One stretch in three is left untouched, the others get an oddity. Signatures are spread evenly over the database.
  // Audit uses the opposite title groups to the original pilot. Exclude the first group used in early development.
  const jobs = all.filter((s, i) => i % parts === part && (SET !== "audit" || s.id >= 1000)).flatMap(s => Array.from({ length: TURNS }, (_, turn) => ({ s, turn })));
  let last: Source | undefined;
  for (const { s, turn } of jobs) {
    if (last && last !== s && last.url) await fs.rm(last.video, { force: true });
    last = s; if (process.env.STUDY_VERBOSE) console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s] ${s.app} turn ${turn}`); await fetchVideo(s);
    const seed = seedOf(s, turn); if (done.has(seed)) continue;
    const piece = await stretch(s, turn); if (!piece) continue;
    const signature = turn % 3 === 0 ? -1 : Math.floor(random(seed)() * count), clip = drawClip(seed, signature < 0 ? undefined : signatures()[signature], piece.real);
    // For example a freeze put where nothing moves: there is nothing to see, so there is nothing to find.
    if (clip.truth && clip.truth.change < VISIBLE) { hidden++; continue; }
    const d = examine({ seed, signature, baseline: SET !== "train", rows: SET === "train" }, clip); if (SET === "train" && seed % 5) d.evidence = { ...d.evidence, transients: [] };
    const body = serialize(d), head = Buffer.alloc(4); head.writeUInt32LE(body.length); await fs.appendFile(file(part), Buffer.concat([head, body]));
    if (++made % 25 === 0) console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${made} clips, ${hidden} oddities not visible, of ${jobs.length - done.size}`);
  }
  console.log(`done: ${made} clips, ${hidden} not visible`);
}
async function* drawn(): AsyncGenerator<Drawn> { for (const f of (await fs.readdir(folder)).filter(f => f.startsWith(`real-${SET}-`)).sort()) yield* readClips(path.join(folder, f)); }

async function report(): Promise<void> {
  const minGroup = Number(text("first-group") ?? 1), minConfidence = Number(text("min-confidence") ?? 0);
  const seen = new Set<number>(), recordings = new Set<number>();
  const outcomes = ["seed,signature,found,named,extra_reports,baseline_hit"];
  const by = new Map<string, number[]>(), kinds = new Map<string, number>(), t = { clean: 0, alarmed: 0, oldAlarmed: 0, n: 0, found: 0, named: 0, old: 0, exact: 0, extra: 0 }, apps = new Set<string>();
  for await (const d of drawn()) {
    if (SET === "train" && d.seed % 5) continue;
    if (Number(d.background.match(/^app-(\d+)$/)?.[1] ?? 1) < minGroup) continue;
    if (seen.has(d.seed)) throw new Error("Duplicate seed. Use a fresh cache for a new split or shard count.");
    seen.add(d.seed);
    recordings.add(Math.floor(d.seed / 1000));
    const issues = decide(d.evidence).issues.filter(i => i.confidence >= minConfidence), o = judge(d, issues); apps.add(d.background);
    const baseline = d.truth ? d.old?.some(f => f >= d.truth!.on - 1 && f <= d.truth!.off + 1) : Boolean(d.old?.length);
    outcomes.push([d.seed, d.truth ? signatures()[d.signature]!.id : "untouched", +o.found, +o.named, o.extra, Number(baseline ?? false)].join(","));
    if (!d.truth) { t.clean++; if (issues.length) t.alarmed++; if (d.old?.length) t.oldAlarmed++; for (const i of issues) kinds.set(i.family, (kinds.get(i.family) ?? 0) + 1); continue; }
    const s = signatures()[d.signature]!; t.n++; if (o.found) { t.found++; if (o.timing === 0) t.exact++; } if (o.named) t.named++; if (o.extra) t.extra++; if (d.old?.some(f => f >= d.truth!.on - 1 && f <= d.truth!.off + 1)) t.old++;
    for (const k of [s.family, `strength ${s.strength}`, `length ${s.duration}`, `size ${s.extent}`]) { const v = by.get(k) ?? [0, 0, 0]; v[0]!++; if (o.found) v[1]!++; if (o.named) v[2]!++; by.set(k, v); }
  }
  if (!t.n || !t.clean) throw new Error("No usable comparison. Draw both injected and untouched stretches before reporting.");
  const p = (k: number, n: number) => { if (!n) return "n/a"; const [a, b] = interval(k, n); return `${(k / n * 100).toFixed(1)}% (${(a * 100).toFixed(1)}% to ${(b * 100).toFixed(1)}%)`; };
  const rows: Array<[string, string]> = [["Oddities found", p(t.found, t.n)], ["Named with the right kind", p(t.named, t.n)], ["Found at the exact first frame", p(t.exact, t.found)], ["Untouched stretches with a report", p(t.alarmed, t.clean)], ["Extra report next to an oddity", p(t.extra, t.n)], ...(SET !== "train" ? [["Oddities found by v0.4", p(t.old, t.n)], ["Untouched stretches flagged by v0.4", p(t.oldAlarmed, t.clean)]] as Array<[string, string]> : [])];
  const markdown = `# Recorded footage with minimum confidence ${minConfidence}\n\n| Measure | Result |\n|---|---|\n${rows.map(r => `| ${r[0]} | ${r[1]} |`).join("\n")}\n\n${t.n} stretches with an oddity and ${t.clean} untouched ones, from ${recordings.size} recordings across ${apps.size} window-title groups.\n\n| Group | Clips | Found | Named correctly |\n|---|---:|---:|---:|\n${[...by].sort((a, b) => a[0].localeCompare(b[0])).map(([k, [n, f, m]]) => `| ${k} | ${n} | ${(f! / n! * 100).toFixed(0)}% | ${(m! / n! * 100).toFixed(0)}% |`).join("\n")}\n`;
  console.log(markdown); console.log("reported on untouched footage:", [...kinds].sort((a, b) => b[1] - a[1]).map(([a, b]) => `${a}=${b}`).join(" "));
  if (output && !output.startsWith("--")) {
    await fs.writeFile(output, markdown);
    if (output.endsWith(".md")) await fs.writeFile(output.slice(0, -3) + ".csv", outcomes.join("\n") + "\n");
  }
}

/** The frames before, during and after each alarm on untouched footage, so a person can say if it is real. */
async function pictures(): Promise<void> {
  const byId = new Map((await sources()).flatMap(s => Array.from({ length: TURNS }, (_, turn) => turn).filter(t => t % 3 === 0).map(turn => [seedOf(s, turn), { s, turn }] as const))), parts: OverlayOptions[] = [], limit = Number(text("count") ?? 14), skip = Number(text("skip") ?? 0); let row = 0, seen = 0;
  for await (const d of drawn()) {
    if (d.truth || row >= limit) continue;
    const i = decide(d.evidence).issues[0], where = byId.get(d.seed); if (!i || !where || seen++ < skip) continue;
    await fetchVideo(where.s);
    const piece = await stretch(where.s, where.turn), w = d.evidence.width, h = d.evidence.height; if (!piece) continue;
    console.log(`${row}: ${i.family} frames ${i.on}-${i.off} of ${d.fps} fps, area ${i.measured.areaPercent}%, strength ${i.measured.strength}, confidence ${i.confidence}`);
    const shots = [i.on - 1, i.on, Math.floor((i.on + i.off) / 2), i.off].map(t => Math.max(0, Math.min(FRAMES - 1, t)));
    for (const [k, t] of shots.entries()) {
      const box = Buffer.from(`<svg width="320" height="180"><rect x="${i.region.x * 320}" y="${i.region.y * 180}" width="${i.region.width * 320}" height="${i.region.height * 180}" fill="none" stroke="#f05" stroke-width="1.5"/></svg>`);
      parts.push({ input: await sharp(Buffer.from(piece.real.frames[t + BEFORE]!), { raw: { width: w, height: h, channels: 3 } }).resize(320, 180).composite([{ input: box }]).png().toBuffer(), left: k * 324, top: row * 184 });
    }
    row++;
  }
  if (row) await sharp({ create: { width: 4 * 324, height: row * 184, channels: 3, background: "#333" } }).composite(parts).jpeg({ quality: 85 }).toFile(output!);
}
await ({ draw, report, pictures } as Record<string, () => Promise<void>>)[command ?? ""]?.();
