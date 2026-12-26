// Judging the work: the graded checklist, the report, and seeing a 3D subject from every side.
import { randomUUID } from "node:crypto";
import path from "node:path";
import * as z from "zod/v4";
import { escapeXml } from "../media.js";
import { blenderOrbitScript, locateViews, orbitViews, robloxOrbitScript } from "../orbit.js";
import { autoFindings, checklistText, latestFindings, PROFILES, scoreFindings, sessionCheckpoints, writeQaReport, type Checkpoint } from "../qa.js";
import { buildPacket, panelHtml } from "../roundtable.js";
import type { FoundIssue } from "../scan/scan.js";
import type { QaFinding, RecordingSession, RoundtableRecord } from "../types.js";
import { motionSeries } from "../visual.js";
import { measureMotion, overview } from "./inspect.js";
import { clip, describeScan, findClip, image, range, region, scanClip, text, tool, type Context } from "./shared.js";

/** The glitch checkpoints follow from the scan unless the reviewer already graded them. */
export function scanFindings(checkpoints: Checkpoint[], existing: QaFinding[] = [], issues: FoundIssue[]): QaFinding[] {
  const graded = latestFindings(existing), sure = issues.filter(i => i.severity !== "minor" && i.confidence >= .5);
  if (!sure.length) return [];
  const blocker = sure.some(i => i.severity === "blocker"), first = sure[0]!;
  return checkpoints.filter(p => ["general.glitches", "render.flicker"].includes(p.id) && !graded.has(p.id)).map(p => ({ checkpoint: p.id, status: "fail", grade: blocker ? 0 : 1, severity: blocker ? "blocker" : "major", note: `auto: the scan found ${sure.length} issue(s): ${sure.slice(0, 4).map(i => `${i.title} at ${i.startSeconds} s`).join("; ")}`, timestampSeconds: first.startSeconds, region: first.region, recordedAt: new Date().toISOString() }));
}

const orbitShape = {
  azimuthSteps: z.number().int().min(4).max(36).default(8).describe("Views around the subject at each height."), elevations: z.array(z.number().min(-89).max(89)).min(1).max(8).default([-30, 0, 30, 60, 89]).describe("Camera heights in degrees; negative looks up from below."),
  zoomLevels: z.array(z.number().min(.25).max(8)).min(1).max(3).default([1, 2.5]), holdSeconds: z.number().min(.2).max(3).default(.6), leadSeconds: z.number().min(0).max(5).default(1).describe("Extra time on the first view."), distanceScale: z.number().min(.5).max(4).default(1.3),
};

export function registerReview(c: Context): void {
  const folder = (s: RecordingSession, name: string) => path.join(c.store.sessionDir(s.id), "qa", name);
  const progress = (s: RecordingSession) => { const p = scoreFindings(s.findings, sessionCheckpoints(s), s.qualityMetrics, s.fps); return { score: p.score, bonus: p.bonus, verdict: p.verdict, checked: `${p.checked}/${p.of}`, remaining: p.unchecked }; };

  tool(c, "qa_review", "Start a review", "Start a graded review of a clip: a checklist for this kind of work, the scan result, motion measurements and an overview picture. Then grade every checkpoint with record_findings and finish with qa_report.", z.object({
    clip, request: z.string().max(4000).optional().describe("What the user asked for, in their words."), profile: z.enum(PROFILES).optional().describe("Kind of work. Default: character (models and animation)."),
    requirements: z.array(z.string().min(2).max(300)).max(12).optional().describe("Must-pass requirements, for example \"waves with the LEFT hand\". Each becomes a checkpoint."),
    startSeconds: z.number().min(0).optional(), endSeconds: z.number().positive().optional(), count: z.number().int().min(4).max(24).default(12).describe("Frames in the overview."), region: region.optional(),
  }), {}, async a => {
    let s = await findClip(c, a.clip);
    const { start, end } = await range(c, s, a.startSeconds, a.endSeconds), sheet = path.join(folder(s, randomUUID()), "overview.jpg");
    s = await c.store.update(s.id, v => ({ ...v, reviewSheet: sheet, ...(a.request ? { request: a.request } : {}), ...(a.profile ? { profile: a.profile } : {}), ...(a.requirements ? { requirements: a.requirements } : {}) }));
    const checkpoints = sessionCheckpoints(s), times = await overview(c, s, start, end, a.count, sheet, a.region);
    const { metrics, summary } = await measureMotion(c, s, start, end, a.region), scanned = await scanClip(c, s, { start, end, region: a.region });
    s = await c.store.update(s.id, v => { const found = scanFindings(checkpoints, v.findings, scanned.issues); return { ...v, qualityMetrics: metrics, findings: [...(v.findings ?? []), ...found, ...autoFindings(checkpoints, [...(v.findings ?? []), ...found], metrics, v.fps || 30)] }; });
    return [text(checklistText(s.request, checkpoints, s.profile ?? "character")), text({ clip: s.id, times, measured: summary, autoGraded: (s.findings ?? []).filter(f => f.note.startsWith("auto:")).map(f => `${f.checkpoint}: ${f.grade}/4`), progress: progress(s) }), await image(sheet), ...await describeScan(c, s, scanned, 2)];
  });

  tool(c, "record_findings", "Grade checkpoints", "Record grades for one or more checkpoints of the review. A time (and region) saves a picture as evidence. Grading a checkpoint again replaces the earlier grade.", z.object({
    clip, findings: z.array(z.object({
      checkpoint: z.string().min(3).max(60).describe("Id from the checklist, for example mesh.twisting or req.1."), grade: z.number().int().min(0).max(4).optional().describe("0 broken, 1 poor, 2 acceptable, 3 good, 4 excellent. Leave out only when you could not tell."),
      note: z.string().min(3).max(2000).describe("What you saw."), severity: z.enum(["blocker", "major", "minor"]).optional(), atSeconds: z.number().min(0).optional(), view: z.string().max(120).optional().describe("Orbit view label."), region: region.optional(),
    })).min(1).max(40),
  }), {}, async a => {
    const s = await findClip(c, a.clip), valid = sessionCheckpoints(s).map(p => p.id), { duration } = await c.media.probe(s.videoPath);
    for (const f of a.findings) {
      if (!valid.includes(f.checkpoint)) throw new Error(`No checkpoint "${f.checkpoint}" in the ${s.profile ?? "character"} checklist, so nothing was recorded. Valid: ${valid.join(", ")}.`);
      if (f.atSeconds !== undefined && f.atSeconds >= duration) throw new Error(`${f.checkpoint}: atSeconds must be inside the clip. Nothing was recorded.`);
    }
    const recorded: QaFinding[] = [];
    for (const f of a.findings) {
      const status = f.grade === undefined ? "unclear" : f.grade >= 2 ? "pass" : "fail", evidencePath = f.atSeconds === undefined ? undefined : folder(s, path.join("evidence", `${f.checkpoint}-${randomUUID()}.jpg`));
      if (evidencePath && f.region) await c.media.zoomFrame(s.videoPath, f.atSeconds!, f.region, evidencePath, 640, true);
      else if (evidencePath) await c.media.extractFrame(s.videoPath, f.atSeconds!, evidencePath, 640);
      recorded.push({ checkpoint: f.checkpoint, status, note: f.note, ...(f.grade !== undefined ? { grade: f.grade } : {}), ...(status === "fail" ? { severity: f.severity ?? "major" } : f.severity ? { severity: f.severity } : {}), ...(f.atSeconds !== undefined ? { timestampSeconds: f.atSeconds } : {}), ...(f.view ? { view: f.view } : {}), ...(f.region ? { region: f.region } : {}), ...(evidencePath ? { evidencePath } : {}), recordedAt: new Date().toISOString() });
    }
    return [text({ recorded: recorded.length, progress: progress(await c.store.update(s.id, v => ({ ...v, findings: [...(v.findings ?? []), ...recorded] }))) })];
  });

  const panel = (r: RoundtableRecord) => ({ state: r.state, ...(r.agreement !== undefined ? { agreement: r.agreement } : {}), reviewers: r.reviewers.map(v => ({ name: v.name, ok: v.ok, ...(v.tokens ? { tokens: v.tokens.input + v.tokens.output } : {}), ...(v.error ? { error: v.error.slice(0, 160) } : {}) })), challenges: r.challenges, ...(r.note ? { note: r.note } : {}) });
  tool(c, "qa_report", "Finish a review", "Score the review and write an HTML report: PASS, NEEDS WORK, FAIL or INCOMPLETE. When every checkpoint is graded, small local models (Claude or Codex command line, if installed) check the grades for mistakes. Call it again to get their answer if it was still running.", z.object({
    clip, secondOpinion: z.boolean().default(true).describe("Ask the small models."), waitSeconds: z.number().min(0).max(300).default(90).describe("How long to wait for them."),
  }), {}, async a => {
    const s = await findClip(c, a.clip), directory = folder(s, `report-${randomUUID()}`), found = s.scan?.issues ?? [];
    const issuesHtml = s.scan ? `<h2>Scan: ${found.length ? `${found.length} issue(s)` : "nothing wrong found"}</h2><ul>${found.map(i => `<li><b>${escapeXml(i.title)}</b> at ${i.startSeconds} s (${i.severity})</li>`).join("")}</ul>` : "";
    const report = await writeQaReport(s, directory, issuesHtml);
    if (!a.secondOpinion || c.roundtable.config.mode !== "auto") return [text(report)];
    // A blocker gives the report a FAIL verdict even with unfinished checkpoints.
    if (report.unchecked.length) return [text({ ...report, secondOpinion: { note: "Runs once every checkpoint is graded." } })];
    const work = path.join(c.store.sessionDir(s.id), "roundtable"), packet = await buildPacket(s, report, work);
    const task = c.roundtable.review(s, packet, path.join(work, "work"), async record => { await c.store.update(s.id, v => ({ ...v, roundtable: record })); })
      .then(async record => { if (record.state !== "running") await writeQaReport(await c.store.read(s.id), directory, issuesHtml + panelHtml(record, escapeXml)); return record; });
    task.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const record = await Promise.race([task, new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), a.waitSeconds * 1000); })]).finally(() => clearTimeout(timer));
    return [text({ ...report, secondOpinion: record ? panel(record) : { note: "Still running. Call qa_report again to get it." } })];
  });

  tool(c, "orbit", "See every side", "Check a 3D subject from all sides. step plan: returns a camera script to run in Roblox Studio or Blender while recording. step sheet: after stop_recording, returns labelled pictures of every view. Use the same settings for both. ClipQA never moves the camera itself.", z.object({
    step: z.enum(["plan", "sheet"]), engine: z.enum(["roblox", "blender", "generic"]).default("roblox"), target: z.string().min(1).max(300).default("selection").describe("Roblox path such as workspace.Rig, a Blender object name, or \"selection\"."),
    clip, startSeconds: z.number().min(0).optional().describe("sheet: where the orbit starts, if it is not found."), cutThreshold: z.number().min(.01).max(.5).default(.06), region: region.optional(), ...orbitShape,
  }), { readOnly: true }, async a => {
    const views = orbitViews(a);
    if (a.step === "plan") {
      const seconds = Number((a.leadSeconds + views.length * a.holdSeconds).toFixed(1)), script = a.engine === "roblox" ? robloxOrbitScript(a.target, views, a) : a.engine === "blender" ? blenderOrbitScript(a.target, views, a) : undefined;
      return [text({ views: views.length, seconds, steps: [
        `start_recording the window${a.engine === "roblox" ? ", with logs: [{path: \"%LOCALAPPDATA%\\\\Roblox\\\\logs\", pattern: \"CLIPQA_ORBIT\"}]" : ""}.`, "mark_event with label \"orbit:start\".",
        script ? `Run the script below (${a.engine === "roblox" ? "Studio command bar or execute_luau" : "Blender Python"}). It returns at once, runs in the background and puts the camera back.` : "Move the camera through the views in order, holding each for holdSeconds and cutting straight to the next.",
        `Wait ${Math.ceil(seconds + 1)} seconds, then stop_recording with scan: false.`, "orbit with step: \"sheet\" and the same settings.",
      ], ...(script ? {} : { viewList: views }) }), ...(script ? [text(script)] : [])];
    }
    const s = await findClip(c, a.clip), mark = [...s.events].reverse().find(e => /orbit/i.test(e.label)), from = a.startSeconds ?? (mark ? Math.max(0, mark.timestampMs / 1000 - 1) : 0);
    const { end, last } = await range(c, s, from, from + a.leadSeconds + views.length * a.holdSeconds + 10), series = await motionSeries(c.config.ffmpegPath, s.videoPath, from, end, 30, a.region);
    const located = locateViews(series.scores, series.fps, from, views.length, a, from, a.cutThreshold), times = located.timestamps.map(t => Math.min(t, last)), cut = located.timestamps.filter(t => t > last).length, sheets: string[] = [];
    for (let i = 0; i < views.length; i += 16) {
      const file = path.join(c.store.sessionDir(s.id), "orbits", `${randomUUID()}`, `sheet-${sheets.length + 1}.jpg`), part = views.slice(i, i + 16);
      await c.media.createContactSheet(s.videoPath, file, times.slice(i, i + 16), { titles: part.map(v => `#${v.index + 1} ${v.label}`), labels: part.map((_, k) => `${times[i + k]!.toFixed(2)}s`), columns: 4, ...(a.region ? { crop: a.region } : {}) });
      sheets.push(file);
    }
    return [text({ clip: s.id, anchorSeconds: located.anchor, matchedCuts: located.matchedCuts, warnings: [...located.warnings, ...(cut ? [`${cut} views are past the end of the clip: the recording stopped too early.`] : [])], views: views.map((v, i) => ({ view: v.index + 1, label: v.label, timestamp: times[i] })) }), ...await Promise.all(sheets.map(image))];
  });
}
