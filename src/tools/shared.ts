// What every tool needs: finding the clip a call is about, scanning it, and shaping replies.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { ClipQaConfig } from "../config.js";
import type { MediaProcessor } from "../media.js";
import type { CommandRunner } from "../process-runner.js";
import type { Recorder } from "../recorder.js";
import type { Roundtable } from "../roundtable.js";
import { family } from "../scan/catalog.js";
import type { Memory } from "../scan/memory.js";
import { issuePicture } from "../scan/picture.js";
import { MAX_SCAN_SECONDS, scan, type FoundIssue, type ScanInput, type ScanResult } from "../scan/scan.js";
import type { SessionStore } from "../session-store.js";
import type { QaEvent, RecordingSession, Region } from "../types.js";

export interface Context {
  server: McpServer; config: ClipQaConfig; runner: CommandRunner; store: SessionStore; recorder: Recorder;
  media: MediaProcessor; roundtable: Roundtable; memory: Memory;
}
type Content = CallToolResult["content"][number];

export const text = (value: unknown): Content => ({ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) });
export const image = async (file: string): Promise<Content> => ({ type: "image", mimeType: file.endsWith(".png") ? "image/png" : "image/jpeg", data: (await fs.readFile(file)).toString("base64") });
const TYPES: Record<string, string> = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo" };
export const videoLink = (file: string): Content => ({ type: "resource_link", uri: pathToFileURL(file).href, name: path.basename(file), mimeType: TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", description: "Local video file." });

/** Registers a tool whose failures come back as readable errors instead of protocol faults. */
export function tool<S extends z.ZodType>(c: Context, name: string, title: string, description: string, input: S, hints: { readOnly?: boolean; destructive?: boolean }, run: (args: z.output<S>) => Promise<Content[]>): void {
  c.server.registerTool(name, { title, description, inputSchema: input as never, annotations: { title, readOnlyHint: hints.readOnly ?? false, destructiveHint: hints.destructive ?? false, openWorldHint: false } }, (async (args: z.output<S>) => {
    try { return { content: await run(args) }; }
    catch (error) { return { isError: true, content: [text(error instanceof Error ? error.message : String(error))] }; }
  }) as never);
}

export const region = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().positive().max(1), height: z.number().positive().max(1) })
  .refine(r => r.x + r.width <= 1.000001 && r.y + r.height <= 1.000001, "Regions must fit inside the frame.").describe("Part of the picture, as fractions 0-1 from the top left.");
export const clip = z.string().min(1).optional().describe("Clip id, or the absolute path of a video file. Default: the newest clip.");

/** Finds the clip a call is about. Video files are copied in once; interrupted recordings are rebuilt. */
export async function findClip(c: Context, ref?: string): Promise<RecordingSession> {
  if (ref && path.isAbsolute(ref)) return importClip(c, ref);
  const all = await c.store.list();
  const session = ref ? all.find(s => s.id === ref) ?? only(all.filter(s => ref.length >= 6 && s.id.startsWith(ref)), ref) : all.find(s => s.state !== "failed");
  if (!session) throw new Error(ref ? `No clip "${ref}". Use an id from list_clips or an absolute file path.` : "There are no clips yet. Use start_recording, or pass the absolute path of a video as clip.");
  if (session.state === "recording") throw new Error("This clip is still recording. Call stop_recording first.");
  if (session.state === "interrupted") return c.recorder.recover(session.id);
  if (session.state === "failed") throw new Error(`This recording failed: ${session.error ?? "unknown error"}`);
  return session;
}
function only(found: RecordingSession[], ref: string): RecordingSession | undefined {
  if (found.length > 1) throw new Error(`"${ref}" matches ${found.length} clips. Use the full id.`);
  return found[0];
}

async function importClip(c: Context, file: string): Promise<RecordingSession> {
  const stat = await fs.stat(file).catch(() => { throw new Error(`File not found: ${file}`); });
  if (!stat.isFile() || stat.size > 2 * 1024 ** 3) throw new Error("Use a regular video file up to 2 GiB.");
  const source = `${path.resolve(file)}|${stat.mtimeMs}-${stat.size}`, known = (await c.store.list()).find(s => s.source === source && s.state === "stopped");
  if (known) return known;
  const info = await c.media.probe(file);
  if (info.duration <= 0 || info.duration > 3600) throw new Error("Use a clip up to one hour long.");
  const extension = path.extname(file).toLowerCase(), id = randomUUID(), videoPath = path.join(c.store.sessionDir(id), `recording${/^\.[a-z0-9]{1,8}$/.test(extension) ? extension : ".bin"}`), now = new Date().toISOString();
  const session: RecordingSession = { id, state: "stopped", target: { title: path.basename(file) }, startedAt: now, stoppedAt: now, fps: Math.round(info.fps), encoder: "imported", drawMouse: false, maxSeconds: info.duration, videoPath, events: [], source };
  await c.store.create(session);
  try { await fs.copyFile(file, videoPath, constants.COPYFILE_FICLONE); }
  catch (error) { await c.store.update(id, s => ({ ...s, state: "failed", error: String(error) })); throw error; }
  return session;
}

/** Checks a time range against the clip and fills in its ends. */
export async function range(c: Context, session: RecordingSession, startSeconds = 0, endSeconds?: number): Promise<{ start: number; end: number; last: number }> {
  const { lastFrame: last } = await c.media.probe(session.videoPath), end = Math.min(endSeconds ?? last, last);
  if (startSeconds >= end) throw new Error(`startSeconds must be before the end. This clip runs from 0 to ${last} seconds.`);
  return { start: startSeconds, end, last };
}

export function eventsNear(events: QaEvent[], seconds: number, window: number): string {
  return events.filter(e => Math.abs(e.timestampMs / 1000 - seconds) <= window).map(e => `${e.kind === "error" ? "⚠ " : ""}${e.label}`).join(" | ");
}

/** Name that stays the same between recordings of one app, so lessons carry over. */
export const appOf = (s: RecordingSession): string => (s.target.title ?? `screen ${s.target.screenIndex ?? 0}`).toLowerCase().replace(/\.[a-z0-9]{2,4}$/, "").replace(/[\d*●•]+/g, "").replace(/\s+/g, " ").trim() || "unnamed";

export interface ScanOptions { highSensitivity?: boolean; start?: number | undefined; end?: number | undefined; region?: Region | undefined }
export async function scanInput(c: Context, session: RecordingSession, options: ScanOptions = {}): Promise<{ input: ScanInput; version: string; duration: number; steady: boolean }> {
  const info = await c.media.probe(session.videoPath), start = options.start ?? 0, crop = options.region;
  if (start >= info.lastFrame) throw new Error(`startSeconds must be before the end of the clip (${info.lastFrame} s).`);
  const end = Math.min(options.end ?? info.duration, info.duration, start + MAX_SCAN_SECONDS);
  if (end <= start) throw new Error("endSeconds must be after startSeconds.");
  const even = (n: number) => Math.max(2, Math.trunc(n / 2) * 2);
  const width = crop ? even(info.width * crop.width) : even(info.width), height = crop ? even(info.height * crop.height) : even(info.height);
  if (width < 32 || height < 32) throw new Error("That region is too small to scan. Use at least 32 x 32 pixels.");
  return { input: { ffmpeg: c.config.ffmpegPath, video: session.videoPath, start, end, fps: Math.min(120, info.exactFps), width, height, ...(crop ? { crop } : {}) }, version: info.version, duration: info.duration, steady: info.steady };
}

export async function scanClip(c: Context, session: RecordingSession, options: ScanOptions = {}): Promise<ScanResult & { nextStartSeconds?: number }> {
  const { input, version, duration, steady } = await scanInput(c, session, options);
  await c.memory.load();
  const result = await scan(input, { version, highSensitivity: options.highSensitivity ?? false, memory: c.memory, app: appOf(session) });
  if (!steady) result.blindSpots.unshift("This video has an uneven frame rate, so some reported freezes may come from the recorder and not from the app.");
  await c.store.update(session.id, s => ({ ...s, scan: { at: new Date().toISOString(), issues: result.issues, ignored: result.ignored, startSeconds: input.start, endSeconds: result.coverage.endSeconds } }));
  return { ...result, ...(input.end < Math.min(options.end ?? duration, duration) - .05 ? { nextStartSeconds: Number((input.end - 1).toFixed(3)) } : {}) };
}

const sentence = (i: FoundIssue) => {
  const f = family(i.family), at = i.region, where = i.measured.areaPercent >= 60 ? "whole picture" : `${at.y + at.height / 2 < .34 ? "top" : at.y + at.height / 2 > .66 ? "bottom" : "middle"} ${at.x + at.width / 2 < .34 ? "left" : at.x + at.width / 2 > .66 ? "right" : "centre"}`;
  return { id: i.id, ...(i.secondary ? { secondary: true } : {}), issue: f.title, severity: i.severity, startSeconds: i.startSeconds, endSeconds: i.endSeconds, where, ...(where === "whole picture" ? {} : { region: Object.fromEntries(Object.entries(at).map(([k, v]) => [k, Number(v.toFixed(3))])) }), ...(i.occurrences > 1 ? { times: i.occurrences } : {}), confidence: i.confidence, looksLike: f.looksLike, likelyCauses: f.causes, check: f.check, signature: i.signature };
};

/** The scan as an agent reads it: what is wrong, where, why, and what was not covered. */
export async function describeScan(c: Context, session: RecordingSession, result: ScanResult & { nextStartSeconds?: number }, pictures: number, maxIssues = 20, minConfidence = 0): Promise<Content[]> {
  const issues = result.issues.filter(i => i.confidence >= minConfidence);
  const filtered = result.issues.length - issues.length;
  const { coverage: v } = result, eyes = c.memory.list(appOf(session)).filter(l => l.verdict === "missed" && !l.margin).map(l => l.note);
  const out: Content[] = [text({
    clip: session.id,
    result: issues.length ? `${issues.length} possible visual issue${issues.length === 1 ? "" : "s"}` : filtered ? "No issues met the confidence filter" : "No visual issues detected in the scanned range",
    ...(filtered ? { filtered, minConfidence } : {}),
    issues: issues.slice(0, maxIssues).map(sentence),
    ...(issues.length > maxIssues ? { more: `${issues.length - maxIssues} additional issues omitted; raise maxIssues to see them.` } : {}),
    ...(result.ignored ? { ignored: `${result.ignored} marked as intended earlier` } : {}),
    ...(eyes.length ? { checkByEye: eyes } : {}),
    covered: `${v.startSeconds}-${v.endSeconds} s: every pixel of ${v.frames} frames at ${v.width}x${v.height}, ${v.passes} passes, ${v.tookSeconds} s`,
    ...(result.nextStartSeconds !== undefined ? { nextStartSeconds: result.nextStartSeconds } : {}),
    blindSpots: result.blindSpots,
    next: issues.length ? "Look at the pictures. Fix real problems, record again and scan again until nothing is left. For anything intended, call judge_issue so it stays quiet." : filtered ? "Lower minConfidence to inspect the other candidates." : "Use view_clip to check what a scan cannot judge: wrong text, proportions, layout, art.",
  })];
  const shown = issues.slice(0, Math.min(pictures, maxIssues));
  const files = await Promise.all(shown.map(i => issuePicture(c.media, session.videoPath, i, v, path.join(c.store.sessionDir(session.id), "scan", randomUUID()))));
  for (const [k, file] of files.entries()) out.push(text(`Issue ${shown[k]!.id}: ${shown[k]!.title}`), await image(file));
  return out;
}
