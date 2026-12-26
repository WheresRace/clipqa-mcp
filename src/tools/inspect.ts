// Looking at clips: the scanner, teaching it, the oddity database, and views for the agent's own eyes.
import { randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import { changeMap, frameStrip, onionSkin } from "../between.js";
import { regionFromCells } from "../media.js";
import { clipMetrics } from "../metrics.js";
import { chooseBoundedInspectionTimestamps } from "../sampling.js";
import { FAMILIES, search, signatureCount } from "../scan/catalog.js";
import { measureAt } from "../scan/scan.js";
import type { RecordingSession, Region } from "../types.js";
import { analyzeMotion, indexVideo } from "../visual.js";
import { appOf, clip, describeScan, eventsNear, findClip, image, range, region, scanClip, scanInput, text, tool, type Context } from "./shared.js";

/** Smoothness, real frame rate, pacing and similar numbers for one stretch of a clip. */
export async function measureMotion(c: Context, s: RecordingSession, start: number, end: number, crop?: Region) {
  const { fps } = await c.media.probe(s.videoPath), rate = Math.min(60, Math.round(fps));
  const { metrics, series } = await clipMetrics(c.config.ffmpegPath, s.videoPath, start, Math.min(end, start + 600), rate, { ...(crop ? { crop } : {}), events: s.events, recordedFps: s.fps || rate });
  const motion = analyzeMotion(series, s.fps || rate);
  return { metrics, motion, summary: { smoothness: metrics.motion.fluidityScore, realFps: metrics.effectiveFps, pacing: metrics.pacing, easing: metrics.easing, stillJitter: metrics.stillJitter, sharpness: metrics.sharpness, exposure: metrics.exposure, hitches: motion.hitches.slice(0, 5), pops: motion.pops.slice(0, 5), settleAfterMarks: metrics.settle.slice(0, 6), warnings: metrics.warnings } };
}

/** Frames worth seeing: around marks and visible changes, evenly filled up. */
export async function overview(c: Context, s: RecordingSession, start: number, end: number, count: number, file: string, crop?: Region): Promise<number[]> {
  const index = await indexVideo(c.config.ffmpegPath, s.videoPath, start, end, 15, crop);
  const times = chooseBoundedInspectionTimestamps({ startSeconds: start, endSeconds: end, eventTimesSeconds: s.events.map(e => e.timestampMs / 1000), visualChangeTimesSeconds: index.changes.map(v => v.timestamp) }, count);
  await c.media.createContactSheet(s.videoPath, file, times, { labels: times.map(t => eventsNear(s.events, t, .25)), ...(crop ? { crop } : {}) });
  return times;
}

export function registerInspection(c: Context): void {
  tool(c, "scan_clip", "Scan a clip", "Read every pixel of every frame and report what should not look like that: flashes, flicker, things popping in or out, tearing, freezes, shaking, z-fighting, corruption and more. After its first pass it looks back over its own results and searches again until a pass finds nothing new. Up to 180 seconds per call.", z.object({
    clip, startSeconds: z.number().min(0).optional(), endSeconds: z.number().positive().optional(), region: region.optional(),
    highSensitivity: z.boolean().default(false).describe("Include extra leads from a second model. More false alarms."),
    minConfidence: z.number().min(0).max(1).default(0).describe("Hide weaker reports. This score is not a probability."),
    pictures: z.number().int().min(0).max(8).default(3).describe("Before / wrong / after pictures for the worst issues."), maxIssues: z.number().int().min(1).max(100).default(20),
    motion: z.boolean().default(false).describe("Also measure smoothness, real frame rate, pacing, easing, sharpness and exposure."),
  }), { readOnly: true }, async a => {
    const s = await findClip(c, a.clip), out = await describeScan(c, s, await scanClip(c, s, { start: a.startSeconds, end: a.endSeconds, region: a.region, highSensitivity: a.highSensitivity }), a.pictures, a.maxIssues, a.minConfidence);
    if (a.motion) { const r = await range(c, s, a.startSeconds, a.endSeconds); out.splice(1, 0, text({ motion: (await measureMotion(c, s, r.start, r.end, a.region)).summary })); }
    return out;
  });

  tool(c, "judge_issue", "Teach the scanner", "Correct the scanner, and it remembers for this app. intended: an issue is by design, so stop reporting it. missed: it overlooked something you can see. forget: remove a lesson. list: show the lessons.", z.object({
    verdict: z.enum(["intended", "missed", "forget", "list"]), clip,
    issue: z.number().int().positive().optional().describe("intended: issue id from the last scan."),
    startSeconds: z.number().min(0).optional().describe("missed: when it happens."), endSeconds: z.number().positive().optional(), region: region.optional().describe("missed: where it happens."),
    lesson: z.string().optional().describe("forget: lesson id."), note: z.string().max(500).optional().describe("What it is, in a few words."),
  }), {}, async a => {
    if (a.verdict === "list") { await c.memory.load(); return [text(c.memory.list())]; }
    if (a.verdict === "forget") {
      if (!a.lesson) throw new Error("Give the lesson id to forget. verdict: \"list\" shows them.");
      if (!await c.memory.forget(a.lesson)) throw new Error(`No lesson "${a.lesson}".`);
      return [text({ forgot: a.lesson })];
    }
    const s = await findClip(c, a.clip), app = appOf(s);
    if (a.verdict === "intended") {
      const found = s.scan?.issues.find(i => i.id === a.issue);
      if (!found) throw new Error(s.scan ? `Issue ${a.issue ?? "(none given)"} is not in the last scan. It has: ${s.scan.issues.map(i => i.id).join(", ") || "no issues"}.` : "Scan this clip first.");
      const lesson = await c.memory.add({ app, verdict: "intended", note: a.note ?? found.title, region: found.region, family: found.family, seconds: found.endSeconds - found.startSeconds });
      return [text({ lesson: lesson.id, app, note: `"${found.title}" at this place, for about this long, will not be reported again for this app.` })];
    }
    if (a.startSeconds === undefined || !a.region) throw new Error("For missed, give startSeconds and region (and endSeconds if you know it).");
    const { input, version } = await scanInput(c, s), end = a.endSeconds ?? a.startSeconds + .2, seen = await measureAt(input, version, a.startSeconds, end, a.region);
    const lesson = await c.memory.add({ app, verdict: "missed", note: a.note ?? "Something the scan missed", region: a.region, ...(seen ? { strength: seen.strength, margin: seen.margin } : {}) });
    if (!seen) return [text({ lesson: lesson.id, app, learned: false, note: "Nothing there changes and then changes back, which is what a scan measures. It is saved as a reminder that every scan of this app will show, so it gets checked by eye." })];
    const again = await scanClip(c, s), hit = again.issues.find(i => i.startSeconds <= end + .05 && i.endSeconds >= a.startSeconds! - .05 && i.region.x < a.region!.x + a.region!.width && a.region!.x < i.region.x + i.region.width && i.region.y < a.region!.y + a.region!.height && a.region!.y < i.region.y + i.region.height);
    return [text({ lesson: lesson.id, app, learned: Boolean(hit), ...(hit ? { nowReportedAs: { id: hit.id, issue: hit.title, startSeconds: hit.startSeconds } } : {}), note: hit ? "The scanner now reports this, and things like it at this place." : "The change is too weak to report without false alarms elsewhere. The lesson makes the scanner more alert at this place." })];
  });

  tool(c, "search_oddities", "Search known glitches", `Look up a glitch in plain words: what it looks like, its usual causes and what to check. The database has ${FAMILIES.length} kinds in ${signatureCount().toLocaleString("en")} forms. Without a query it lists the kinds.`, z.object({ query: z.string().max(200).default(""), limit: z.number().int().min(1).max(FAMILIES.length).default(5) }), { readOnly: true }, async a => {
    if (!a.query.trim()) return [text(FAMILIES.map(f => ({ kind: f.id, title: f.title })))];
    const { total, matches } = search(a.query, a.limit);
    return [text(matches.length ? { signatures: total, matches } : { signatures: 0, note: `Nothing matches "${a.query}". Kinds: ${FAMILIES.map(f => f.id).join(", ")}.` })];
  });

  tool(c, "view_clip", "Look at a clip", "Pictures from a clip for your own eyes. overview: the frames worth seeing. frames: exact times. zoom: enlarge part of one frame (without cell or region it shows a lettered grid to choose from). strip: every frame of a short range, repeats and jumps marked. onion: movement layered into one picture, blue to red. changes: a map of everything that changed at any point.", z.object({
    clip, mode: z.enum(["overview", "frames", "zoom", "strip", "onion", "changes"]).default("overview"),
    times: z.array(z.number().min(0)).min(1).max(16).optional().describe("frames: the times. zoom: one time."),
    startSeconds: z.number().min(0).optional(), endSeconds: z.number().positive().optional().describe("strip and onion cover up to 10 s, changes up to 60 s."),
    count: z.number().int().min(2).max(48).optional().describe("Frames to show. Default 12 for overview, 24 for strip."),
    cell: z.string().max(7).optional().describe("zoom: a grid cell such as C2, or a range such as B2:C3."), region: region.optional(),
    maxWidth: z.number().int().min(320).max(3840).default(1280),
  }), { readOnly: true }, async a => {
    const s = await findClip(c, a.clip), folder = path.join(c.store.sessionDir(s.id), "views", randomUUID()), file = path.join(folder, `${a.mode}.jpg`), crop = a.region, { duration, fps } = await c.media.probe(s.videoPath);
    if (a.mode === "frames" || a.mode === "zoom") {
      const times = a.times ?? (a.startSeconds !== undefined ? [a.startSeconds] : undefined);
      if (!times) throw new Error(`Give times for mode ${a.mode}.`);
      const outside = times.filter(t => t >= duration);
      if (outside.length) throw new Error(`${outside.join(", ")} s is past the end of this ${duration} s clip.`);
      if (a.mode === "zoom") {
        const target = crop ?? (a.cell ? regionFromCells(a.cell, 6, 4) : undefined), at = times[0]!;
        if (!target) { await c.media.gridFrame(s.videoPath, at, file, 6, 4, a.maxWidth); return [text({ clip: s.id, time: at, next: "Call again with cell, for example C2 or B2:C3." }), await image(file)]; }
        const info = await c.media.zoomFrame(s.videoPath, at, target, file, a.maxWidth, true);
        return [text({ clip: s.id, time: at, region: target, magnification: info.magnification, ...(info.magnification > 1.5 ? { note: `Enlarged from ${info.sourceWidth}x${info.sourceHeight} real pixels.` } : {}) }), await image(file)];
      }
      const files = times.map((_, i) => path.join(folder, `${i}.jpg`));
      await c.media.extractFrames(s.videoPath, times.map((timestamp, i) => ({ timestamp, outputPath: files[i]! })), a.maxWidth, crop);
      const pictures = await Promise.all(files.map(image));
      return [text({ clip: s.id, duration }), ...times.flatMap((t, i) => { const near = eventsNear(s.events, t, .25); return [text(`${t.toFixed(3)} s${near ? ` (${near})` : ""}`), pictures[i]!]; })];
    }
    const { start, end } = await range(c, s, a.startSeconds, a.endSeconds);
    if (a.mode === "overview") return [text({ clip: s.id, duration, times: await overview(c, s, start, end, Math.min(24, a.count ?? 12), file, crop), marks: s.events.slice(0, 40).map(e => ({ at: Number((e.timestampMs / 1000).toFixed(3)), label: e.label, kind: e.kind })) }), await image(file)];
    const options = crop ? { crop } : {};
    const result = a.mode === "strip" ? await frameStrip(c.config.ffmpegPath, s.videoPath, start, end, fps, file, { ...options, maxFrames: a.count ?? 24 })
      : a.mode === "onion" ? await onionSkin(c.config.ffmpegPath, s.videoPath, start, end, fps, file, { ...options, frames: a.count ?? 24 })
      : await changeMap(c.config.ffmpegPath, s.videoPath, start, end, fps, file, options);
    const { outputPath: _, ...summary } = "step" in result ? { ...result, frames: result.frames.filter(f => f.kind !== "normal"), shown: result.frames.length, ...(result.step > 1 ? { note: `Shows every ${result.step}th frame. Narrow the range to see them all.` } : {}) } : result;
    return [text({ clip: s.id, startSeconds: start, endSeconds: end, ...summary }), await image(file)];
  });
}
