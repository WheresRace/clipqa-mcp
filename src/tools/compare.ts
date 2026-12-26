// Before / after: lines two clips up, measures both and says what was fixed, what is new and what differs.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import * as z from "zod/v4";
import { escapeXml } from "../media.js";
import { clipMetrics, compareMetrics, differenceTimeline, sideBySide } from "../metrics.js";
import { compareReviews } from "../qa.js";
import { chooseBoundedInspectionTimestamps } from "../sampling.js";
import type { FoundIssue } from "../scan/scan.js";
import type { QaEvent, Region } from "../types.js";
import { compareVideos, estimateLag, indexVideo, motionSeries } from "../visual.js";
import { eventsNear, findClip, image, region, scanClip, text, tool, type Context } from "./shared.js";

/** How far apart the same labelled mark is in the two clips. Actions are preferred. */
export function lagFromEvents(before: QaEvent[], after: QaEvent[]): { lagSeconds: number; label: string } | undefined {
  const ordered = [...after].sort((a, b) => (a.kind === "action" ? 0 : 1) - (b.kind === "action" ? 0 : 1) || a.timestampMs - b.timestampMs);
  for (const event of ordered) {
    const match = before.find(e => e.label === event.label);
    if (match) return { lagSeconds: (match.timestampMs - event.timestampMs) / 1000, label: event.label };
  }
  return undefined;
}

const touches = (a: Region, b: Region) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** Matches issues of two scans. `lag` is how much later the same moment is in the first clip. */
export function compareIssues(before: FoundIssue[], after: FoundIssue[], lag: number): { fixed: FoundIssue[]; remaining: FoundIssue[]; new: FoundIssue[] } {
  const open = [...before], remaining: FoundIssue[] = [], fresh: FoundIssue[] = [];
  for (const issue of after) {
    const alike = open.filter(b => b.family === issue.family && touches(b.region, issue.region)).sort((a, b) => Math.abs(a.startSeconds - lag - issue.startSeconds) - Math.abs(b.startSeconds - lag - issue.startSeconds))[0];
    if (alike) { open.splice(open.indexOf(alike), 1); remaining.push(issue); } else fresh.push(issue);
  }
  return { fixed: open, remaining, new: fresh };
}
const short = (i: FoundIssue) => ({ issue: i.title, startSeconds: i.startSeconds, severity: i.severity });

export function registerComparison(c: Context): void {
  tool(c, "compare_clips", "Compare two clips", "Compare a clip from before a change with one from after it: which issues are fixed, still there or new, which quality measurements moved, and where the pictures differ. The clips are lined up by a shared mark_event label, or else by their movement.", z.object({
    before: z.string().min(1).describe("Clip id or absolute file path."), after: z.string().min(1).describe("Clip id or absolute file path."),
    align: z.enum(["auto", "events", "motion", "none"]).default("auto"), beforeStart: z.number().min(0).optional(), afterStart: z.number().min(0).optional().describe("Set these to line the clips up yourself."),
    seconds: z.number().positive().max(600).optional(), samples: z.number().int().min(2).max(60).default(12), evenly: z.boolean().default(false).describe("Spread samples evenly instead of around changes."), threshold: z.number().positive().max(1).default(.08),
    ignore: z.array(region).max(20).default([]).describe("Parts to leave out, such as a clock."), scan: z.boolean().default(true).describe("Scan both clips and compare their issues."), video: z.boolean().default(false).describe("Also save a side-by-side video."),
  }), { readOnly: true }, async a => {
    const before = await findClip(c, a.before), after = await findClip(c, a.after), ffmpeg = c.config.ffmpegPath;
    const [x, y] = await Promise.all([c.media.probe(before.videoPath), c.media.probe(after.videoPath)]);
    const manual = a.align === "none" || (a.align === "auto" && (a.beforeStart !== undefined || a.afterStart !== undefined)), alignment: Record<string, unknown> = { by: "you" };
    let lag = manual ? (a.beforeStart ?? 0) - (a.afterStart ?? 0) : 0;
    if (!manual) {
      const marks = a.align !== "motion" ? lagFromEvents(before.events, after.events) : undefined;
      if (marks) { lag = marks.lagSeconds; Object.assign(alignment, { by: "mark", label: marks.label, lagSeconds: lag }); }
      else if (a.align === "events") throw new Error("No mark_event label appears in both clips. Use align: \"motion\" or set the starts yourself.");
      else {
        const [m, n] = await Promise.all([motionSeries(ffmpeg, before.videoPath, 0, Math.min(x.duration, 600), 10), motionSeries(ffmpeg, after.videoPath, 0, Math.min(y.duration, 600), 10)]);
        const guess = estimateLag(m.scores, n.scores, 10, 10);
        if (guess.confidence >= .3) lag = guess.lagSeconds;
        Object.assign(alignment, { by: "movement", ...guess, ...(guess.confidence >= .3 ? {} : { warning: "Not sure how the clips line up, so both are compared from their starts. Put the same mark_event label in both recordings to fix this." }) });
      }
    }
    const startBefore = manual ? a.beforeStart ?? 0 : Math.max(0, lag), startAfter = manual ? a.afterStart ?? 0 : Math.max(0, -lag), seconds = Math.min(a.seconds ?? 600, x.lastFrame - startBefore, y.lastFrame - startAfter);
    if (seconds <= 0) throw new Error("The clips do not overlap at those times.");
    let offsets: number[] | undefined;
    if (!a.evenly) {
      const [m, n] = await Promise.all([indexVideo(ffmpeg, before.videoPath, startBefore, startBefore + seconds), indexVideo(ffmpeg, after.videoPath, startAfter, startAfter + seconds)]);
      offsets = chooseBoundedInspectionTimestamps({ startSeconds: 0, endSeconds: seconds, eventTimesSeconds: after.events.map(e => e.timestampMs / 1000 - startAfter), visualChangeTimesSeconds: [...m.changes.map(v => v.timestamp - startBefore), ...n.changes.map(v => v.timestamp - startAfter)] }, a.samples);
      if (offsets.length < 2) offsets = undefined;
    }
    const notes = (offsets ?? Array.from({ length: a.samples }, (_, i) => i * seconds / a.samples)).map(o => eventsNear(after.events, startAfter + o, .25));
    const folder = path.join(c.store.sessionDir(after.id), "comparisons", randomUUID()), rate = Math.min(60, Math.round(Math.min(x.fps, y.fps)));
    const [m, n] = await Promise.all([[before, startBefore] as const, [after, startAfter] as const].map(([s, start]) => clipMetrics(ffmpeg, s.videoPath, start, start + seconds, rate, { events: s.events, recordedFps: s.fps })));
    const quality = compareMetrics(m!.metrics, n!.metrics);
    const [line, video] = await Promise.all([
      differenceTimeline(ffmpeg, before.videoPath, startBefore, after.videoPath, startAfter, seconds, path.join(folder, "timeline.png"), { threshold: a.threshold, ignore: a.ignore }),
      a.video ? sideBySide(ffmpeg, c.runner, before.videoPath, startBefore, after.videoPath, startAfter, seconds, path.join(folder, "side-by-side.mp4")) : undefined,
    ]);
    // One after the other: each scan already uses several threads.
    const issues = a.scan ? compareIssues((await scanClip(c, before, { start: startBefore, end: startBefore + seconds })).issues, (await scanClip(c, after, { start: startAfter, end: startAfter + seconds })).issues, lag) : undefined;
    const colour = (v: string) => v === "improved" ? "#4ade80" : v === "regressed" ? "#f87171" : v === "changed" ? "#fbbf24" : "#8b949e", list = (name: string, items: FoundIssue[]) => `<li><b>${name}: ${items.length}</b>${items.map(i => `<br>${escapeXml(i.title)} at ${i.startSeconds} s`).join("")}</li>`;
    const extraHtml = [
      issues ? `<h2>Issues</h2><ul>${list("Fixed", issues.fixed)}${list("Still there", issues.remaining)}${list("New", issues.new)}</ul>` : "",
      `<h2>Quality: ${quality.overall}</h2><table style="border-collapse:collapse">${quality.rows.map(r => `<tr style="color:${colour(r.verdict)}"><td style="padding:3px 12px 3px 0">${escapeXml(r.label)}</td><td>${r.before ?? "–"}</td><td>→ ${r.after ?? "–"}</td><td style="padding-left:12px">${r.verdict}</td></tr>`).join("")}</table>`,
      `<h2>Difference in every frame</h2><img alt="Difference over time" src="data:image/png;base64,${(await fs.readFile(line.chartPath)).toString("base64")}">`,
      video ? `<h2>Side by side</h2><video controls width="960" src="side-by-side.mp4"></video>` : "",
    ].join("");
    const report = await compareVideos(c.media, before.videoPath, after.videoPath, folder, { beforeStart: startBefore, afterStart: startAfter, seconds, samples: a.samples, threshold: a.threshold, ignore: a.ignore, analysisWidth: 320, notes, extraHtml, ...(offsets ? { offsets } : {}) });
    return [text({
      alignment, ...(issues ? { issues: { fixed: issues.fixed.map(short), stillThere: issues.remaining.map(short), new: issues.new.map(short) } } : {}),
      quality: { overall: quality.overall, moved: quality.rows.filter(r => r.verdict !== "unchanged" && r.verdict !== "n/a") },
      differsAt: line.divergent, ...(before.findings?.length && after.findings?.length ? { review: compareReviews(before, after) } : {}),
      changedSamples: report.changedSamples, samples: report.rows.length, rows: report.rows.filter(r => r.changed).map(r => ({ beforeSeconds: r.beforeSeconds, afterSeconds: r.afterSeconds, score: Number(r.score.toFixed(4)), ...(r.note ? { mark: r.note } : {}) })),
      report: report.reportPath, ...(video ? { video: video.videoPath } : {}),
    }), text("Biggest difference: before | after | difference"), await image(report.previewPath), await image(line.chartPath)];
  });
}
