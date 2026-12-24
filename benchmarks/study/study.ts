// The study: does the scanner find what it claims to find? Every signature in the database is drawn once into a
// scene the scanner was never trained on, next to thousands of clips with nothing wrong in them.
//   npm run study                       everything on this computer (about an hour on 4 threads)
//   npm run study -- --step 20          a quick look at one signature in twenty
//   npm run study -- --shard 0/16       one part, written to benchmarks/study/.cache/part-0.json
//   npm run study -- --merge <folder>   join parts and write docs/study
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { signatures } from "../../src/scan/catalog.js";
import { decide, type Issue } from "../../src/scan/decide.js";
import { scan } from "../../src/scan/scan.js";
import { resolveConfig } from "../../src/config.js";
import { MediaProcessor } from "../../src/media.js";
import { NodeCommandRunner } from "../../src/process-runner.js";
import { drawAll, interval, judge, plan } from "./pool.js";
import { drawClip, FRAMES, H, random, W } from "./scenes.js";
import type { Drawn, Job } from "./worker.js";

const text = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; }, number = (name: string, value: number) => Number(text(name) ?? value);
const STEP = number("step", 1), CLEAN = number("clean", Math.max(100, Math.round(3000 / STEP))), VIDEOS = number("videos", 40);
const [part, parts] = (text("shard") ?? "0/1").split("/").map(Number) as [number, number], started = Date.now();

/** One clip's result. Numbers are 0 or 1 unless noted. */
interface Row { seed: number; signature: number; context: string; fps: number; found: number; named: number; /** frames off */ late: number; extra: number; single: number; old: number; shots: number[] }
interface VideoRow { seed: number; signature: number; found: number; named: number; extra: number }
interface Part { rows: Row[]; videos: VideoRow[]; msPerFrame: number }

/** Would someone looking at a screenshot every `every` seconds have had the glitch on one of them? Assumes they always notice. */
const onScreenshot = (d: Drawn, every: number) => { const r = random(d.seed ^ 0x5eed)() * every; for (let t = r; t < FRAMES / d.fps; t += every) { const f = Math.floor(t * d.fps); if (f >= d.truth!.on && f < d.truth!.off) return 1; } return 0; };

function row(d: Drawn): Row {
  const o = judge(d, decide(d.evidence).issues), one = judge(d, decide(d.evidence, { lookBack: false }).issues), old = d.old ?? [];
  return { seed: d.seed, signature: d.signature, context: d.context, fps: d.fps, found: Number(o.found), named: Number(o.named), late: o.timing, extra: o.extra, single: Number(d.truth ? one.found : one.extra > 0),
    old: Number(d.truth ? old.some(f => f >= d.truth!.on - 1 && f <= d.truth!.off + 1) : old.length > 0), shots: d.truth ? [onScreenshot(d, 1), onScreenshot(d, .25)] : [] };
}

/** The same clips as real H.264 files, read back through the shipped scanner. */
async function throughVideo(jobs: Job[]): Promise<VideoRow[]> {
  const config = resolveConfig(), media = new MediaProcessor(config.ffmpegPath, config.ffprobePath, new NodeCommandRunner()), dir = await fs.mkdtemp(path.join(os.tmpdir(), "clipqa-study-")), out: VideoRow[] = [];
  try {
    for (const job of jobs) {
      const c = drawClip(job.seed, job.signature >= 0 ? signatures()[job.signature] : undefined), video = path.join(dir, `${job.seed}.mp4`);
      await new Promise<void>((resolve, reject) => {
        const p = spawn(config.ffmpegPath, ["-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-r", String(c.fps), "-i", "pipe:0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", video], { stdio: ["pipe", "ignore", "inherit"] });
        p.on("close", code => code ? reject(new Error(`ffmpeg ${code}`)) : resolve()); p.stdin.end(Buffer.concat(c.frames.map(f => Buffer.from(f.buffer, f.byteOffset, f.byteLength))));
      });
      const info = await media.probe(video), { issues } = await scan({ ffmpeg: config.ffmpegPath, video, start: 0, end: info.duration, fps: info.exactFps, width: W, height: H }, { version: info.version });
      const o = judge({ signature: job.signature, ...(c.truth ? { truth: c.truth } : {}) } as Drawn, issues.map(i => ({ ...i, on: i.frame, off: i.frame + i.measured.frames })) as Issue[]);
      out.push({ seed: job.seed, signature: job.signature, found: Number(o.found), named: Number(o.named), extra: o.extra }); await fs.rm(video);
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
  return out;
}

async function run(): Promise<Part> {
  const jobs = plan("test", { step: STEP, clean: CLEAN, baselineStep: 1 }).filter((_, i) => i % parts === part), rows: Row[] = []; let ms = 0;
  await drawAll(jobs, d => { rows.push(row(d)); ms += d.milliseconds / d.evidence.frames; if (rows.length % 200 === 0) console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${rows.length}/${jobs.length}`); });
  return { rows, videos: await throughVideo(jobs.slice(0, VIDEOS)), msPerFrame: ms / rows.length };
}

const percent = (v: number) => `${(v * 100).toFixed(1)}%`;
const share = (list: number[]) => { const k = list.filter(Boolean).length, n = list.length, [low, high] = interval(k, n); return { share: n ? k / n : 0, low, high, k, n }; };
type Share = ReturnType<typeof share>;
const show = (s: Share) => `${percent(s.share)} (${percent(s.low)} to ${percent(s.high)})`;

async function report(all: Part[]): Promise<void> {
  const rows = all.flatMap(p => p.rows), videos = all.flatMap(p => p.videos), bad = rows.filter(r => r.signature >= 0), clean = rows.filter(r => r.signature < 0), sig = signatures();
  const group = (key: (r: Row) => string) => Object.fromEntries([...Map.groupBy(bad, key)].map(([k, v]) => [k, { found: share(v.map(r => r.found)), named: share(v.map(r => r.named)), old: share(v.map(r => r.old)) }]));
  const hit = bad.filter(r => r.found), vb = videos.filter(v => v.signature >= 0), vc = videos.filter(v => v.signature < 0);
  const result = {
    date: new Date().toISOString().slice(0, 10), clips: rows.length, oddityClips: bad.length, cleanClips: clean.length, signatures: sig.length, frames: rows.length * FRAMES,
    found: share(bad.map(r => r.found)), named: share(bad.map(r => r.named)), falseAlarms: share(clean.map(r => r.extra)), extraIssues: share(bad.map(r => r.extra)),
    exactFrame: share(hit.map(r => Number(r.late === 0))), withinOneFrame: share(hit.map(r => Number(r.late <= 1))),
    withoutLookingBack: { found: share(bad.map(r => r.single)), falseAlarms: share(clean.map(r => r.single)) },
    version04: { found: share(bad.map(r => r.old)), falseAlarms: share(clean.map(r => r.old)) },
    screenshots: { everySecond: share(bad.map(r => r.shots[0]!)), fourPerSecond: share(bad.map(r => r.shots[1]!)) },
    videoFiles: { found: share(vb.map(r => r.found)), named: share(vb.map(r => r.named)), falseAlarms: share(vc.map(r => r.extra)) },
    byKind: group(r => sig[r.signature]!.family), byStrength: group(r => sig[r.signature]!.strength), byLength: group(r => sig[r.signature]!.duration), byScene: group(r => sig[r.signature]!.context), bySize: group(r => sig[r.signature]!.extent),
  };
  await fs.mkdir("docs/study", { recursive: true });
  await fs.writeFile("docs/study/results.json", `${JSON.stringify(result, (_, v) => typeof v === "number" ? Number(v.toFixed(4)) : v, 2)}\n`);
  // One line per clip, so anyone can check the totals or redraw a single clip from its seed.
  await fs.writeFile("docs/study/clips.csv", `seed,signature,scene,fps,found,named,frames_off,extra_issues,found_single_pass,found_v04\n${rows.sort((a, b) => a.seed - b.seed).map(r => [r.seed, r.signature < 0 ? "clean" : sig[r.signature]!.id, r.context, r.fps, r.found, r.named, r.late, r.extra, r.single, r.old].join(",")).join("\n")}\n`);
  const table = (title: string, by: typeof result.byKind) => `| ${title} | Clips | Found | Named correctly | v0.4 found |\n|---|---:|---:|---:|---:|\n${Object.entries(by).sort((a, b) => b[1].found.share - a[1].found.share).map(([k, v]) => `| ${k} | ${v.found.n} | ${percent(v.found.share)} | ${percent(v.named.share)} | ${percent(v.old.share)} |`).join("\n")}\n`;
  await fs.writeFile("docs/study/TABLES.md", `# Study tables\n\nWritten by \`npm run study\` on ${result.date}. Ranges are 95% Wilson intervals.\n\n| Measure | Result |\n|---|---|\n${([["Oddities found", result.found], ["Named with the right kind", result.named], ["Clean clips with a false alarm", result.falseAlarms], ["Oddity clips with an extra, unrelated issue", result.extraIssues], ["Found at the exact first frame", result.exactFrame], ["Found within one frame", result.withinOneFrame], ["Found without the look-back loop", result.withoutLookingBack.found], ["False alarms without the look-back loop", result.withoutLookingBack.falseAlarms], ["Found by the v0.4 detectors", result.version04.found], ["False alarms of the v0.4 detectors", result.version04.falseAlarms], ["On a screenshot taken every second", result.screenshots.everySecond], ["On one of four screenshots a second", result.screenshots.fourPerSecond], [`Found after H.264 compression (${result.videoFiles.found.n} files)`, result.videoFiles.found], [`False alarms after H.264 compression (${result.videoFiles.falseAlarms.n} files)`, result.videoFiles.falseAlarms]] as Array<[string, Share]>).map(([k, v]) => `| ${k} | ${show(v)} |`).join("\n")}\n\n${[table("Kind", result.byKind), table("Strength", result.byStrength), table("Length", result.byLength), table("Scene", result.byScene), table("Size", result.bySize)].join("\n")}`);
  console.log(await fs.readFile("docs/study/TABLES.md", "utf8"));
}

const merge = text("merge");
if (merge) await report(await Promise.all((await fs.readdir(merge)).filter(f => /^part-\d+\.json$/.test(f)).map(async f => JSON.parse(await fs.readFile(path.join(merge, f), "utf8")) as Part)));
else {
  const mine = await run();
  if (parts > 1) { await fs.mkdir("benchmarks/study/.cache", { recursive: true }); await fs.writeFile(`benchmarks/study/.cache/part-${part}.json`, JSON.stringify(mine)); } else await report([mine]);
}
