// Recording: choose a window, record it, watch it, mark moments, stop, and manage the saved clips.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import * as z from "zod/v4";
import { deleteSession, directoryBytes } from "../artifacts.js";
import { listScreens } from "../backends.js";
import type { StartRecordingOptions } from "../recorder.js";
import type { RecordingSession } from "../types.js";
import { motionSeries } from "../visual.js";
import { listWindows } from "../windows.js";
import { clip, describeScan, findClip, image, region, scanClip, text, tool, videoLink, type Context } from "./shared.js";

const log = z.object({ path: z.string().min(1).describe("Absolute log file, or a folder to follow its newest .log/.txt (Roblox: %LOCALAPPDATA%\\Roblox\\logs)."), pattern: z.string().max(500).optional().describe("Regex; only matching lines are kept.") });
const title = (s: RecordingSession) => s.target.title ?? `screen ${s.target.screenIndex ?? 0}`;

async function active(c: Context, ref?: string): Promise<RecordingSession> {
  const live = (await c.store.list()).filter(s => s.state === "recording" && c.recorder.isActive(s.id) && (!ref || s.id === ref || (ref.length >= 6 && s.id.startsWith(ref))));
  if (!live[0]) throw new Error(ref ? `Clip "${ref}" is not being recorded by this server.` : "Nothing is being recorded.");
  return live[0];
}

/** Works out whether the caller gave a window id, an exact title or part of a title. */
async function pick(c: Context, window?: string, screen?: number): Promise<Pick<StartRecordingOptions, "target" | "titleContains">> {
  if (process.platform === "darwin" || (window === undefined && screen !== undefined)) {
    if (screen === undefined) throw new Error("On macOS choose a display: pass screen with a number from list_sources.");
    return { target: { screenIndex: screen } };
  }
  if (!window) throw new Error("Pass window: a title, part of a title, or an id from list_sources.");
  if (/^0x[\da-f]+$/i.test(window) || (/^\d+$/.test(window) && process.platform !== "win32")) return { target: { windowId: window } };
  if (/^\d{3,}$/.test(window) && (await listWindows(c.runner)).some(w => w.hwnd === window)) return { target: { hwnd: window } };
  const exact = (await listWindows(c.runner)).filter(w => w.title === window);
  if (exact.length === 1) return { target: { title: window, ...(exact[0]!.windowId ? { windowId: exact[0]!.windowId } : {}) } };
  return { target: {}, titleContains: window };
}

export function registerRecording(c: Context): void {
  tool(c, "list_sources", "List windows", "List the windows (Windows, Linux/X11) or displays (macOS) that can be recorded, and whether capture works on this computer.", z.object({}), { readOnly: true }, async () => {
    const mac = process.platform === "darwin", [capture, sources] = await Promise.all([c.recorder.capabilities(), mac ? listScreens(c.config.ffmpegPath, c.runner) : listWindows(c.runner)]);
    return [text({ capture, [mac ? "screens" : "windows"]: sources })];
  });

  tool(c, "start_recording", "Start recording", "Record one window in the background without touching mouse, keyboard or focus. No audio. Then do the thing you want checked, and call stop_recording.", z.object({
    window: z.string().min(1).max(300).optional().describe("Window title, part of a title, or an id from list_sources."),
    screen: z.number().int().min(0).optional().describe("macOS: display number from list_sources."),
    fps: z.number().int().min(1).max(60).default(60).describe("60 catches one-frame glitches that 30 can miss."),
    maxSeconds: z.number().int().min(5).max(3600).default(120).describe("Stops by itself after this."),
    keepLastSeconds: z.number().int().min(5).max(600).optional().describe("Keep only the most recent seconds, for waiting on a rare bug."),
    region: region.optional().describe("Record only this part of the window."),
    maxWidth: z.number().int().min(320).max(3840).optional().describe("Shrink wider windows. Leave out to keep every pixel."),
    mouse: z.boolean().default(false).describe("Draw the mouse pointer."),
    logs: z.array(log).max(5).optional().describe("Log files whose new lines become marks on the clip."),
    request: z.string().max(4000).optional().describe("What the user asked for, kept for qa_review."),
    backend: z.enum(["auto", "gfxcapture", "gdigrab", "x11grab", "avfoundation"]).default("auto"),
    encoder: z.enum(["auto", "libx264", "h264_nvenc", "h264_qsv", "h264_amf"]).default("auto"),
  }), {}, async a => {
    const s = await c.recorder.start({ ...(await pick(c, a.window, a.screen)), fps: a.fps, maxSeconds: a.maxSeconds, drawMouse: a.mouse, encoder: a.encoder, backend: a.backend, ...(a.keepLastSeconds ? { bufferSeconds: a.keepLastSeconds } : {}), ...(a.maxWidth ? { maxWidth: a.maxWidth } : {}), ...(a.region ? { crop: a.region } : {}), ...(a.logs ? { logs: a.logs.map(l => ({ path: l.path, ...(l.pattern ? { pattern: l.pattern } : {}) })) } : {}), ...(a.request ? { request: a.request } : {}) });
    return [text({ clip: s.id, recording: title(s), fps: s.fps, maxSeconds: s.maxSeconds, backend: s.backend, ...(s.warnings?.length ? { warnings: s.warnings } : {}), next: "Perform the action, call mark_event at key moments, then stop_recording." })];
  });

  tool(c, "check_recording", "Check recording", "See the recording that is running: a screenshot from about two seconds ago and the time left. With waitForStillSeconds, waits until the picture stops changing (loading done, animation settled).", z.object({
    clip, waitForStillSeconds: z.number().min(.5).max(10).optional().describe("Return once the picture has been still this long."),
    timeoutSeconds: z.number().min(2).max(120).default(20), threshold: z.number().positive().max(1).default(.02).describe("Change that still counts as still."), region: region.optional().describe("Watch only this part."),
    videoSeconds: z.number().int().min(1).max(30).optional().describe("Also return a playable preview of the last seconds."),
  }), { readOnly: true }, async a => {
    const s = await active(c, a.clip), began = Date.now(), status = () => ({ clip: s.id, elapsedSeconds: Math.round((Date.now() - Date.parse(s.startedAt)) / 1000), maxSeconds: s.maxSeconds });
    let change: number | undefined;
    for (;;) {
      const preview = await c.recorder.preview(s.id, Math.max(a.videoSeconds ?? 1, (a.waitForStillSeconds ?? 0) + 2));
      if (preview) {
        const directory = path.dirname(preview.videoPath), end = await c.media.lastFrameTime(preview.videoPath), start = Math.max(0, end - (a.waitForStillSeconds ?? 0));
        if (a.waitForStillSeconds && end > start) change = Math.max(0, ...(await motionSeries(c.config.ffmpegPath, preview.videoPath, start, end, 15, a.region)).scores.slice(1));
        const still = change !== undefined && end - start >= a.waitForStillSeconds! * .9 && change < a.threshold;
        const late = Date.now() - began >= a.timeoutSeconds * 1000;
        if (!a.waitForStillSeconds || still || late) {
          const shot = path.join(c.store.sessionDir(s.id), "progress", `${randomUUID()}.jpg`);
          await c.media.extractFrame(preview.videoPath, end, shot);
          if (!a.videoSeconds) await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
          return [text({ ...status(), ...(a.waitForStillSeconds ? { still, change } : {}), pictureAtSeconds: Number((preview.offset + end).toFixed(3)) }), await image(shot), ...(a.videoSeconds ? [videoLink(preview.videoPath)] : [])];
        }
        await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
      } else if (!a.waitForStillSeconds || Date.now() - began >= a.timeoutSeconds * 1000) return [text({ ...status(), note: "No picture yet. Try again in about two seconds." })];
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  });

  tool(c, "mark_event", "Mark a moment", "Put a named mark on the clip, so frames can be matched to what happened. While recording it marks now; on a finished clip give atSeconds. followLog adds marks from new log lines instead.", z.object({
    label: z.string().min(1).max(500).optional(), kind: z.enum(["action", "assertion", "error", "note"]).default("action"),
    atSeconds: z.number().min(0).optional(), clip, data: z.record(z.string(), z.unknown()).optional(), followLog: log.optional(),
  }).refine(v => v.label || v.followLog, "Give a label or followLog."), {}, async a => {
    const live = a.atSeconds === undefined || a.followLog ? await active(c, a.clip) : undefined;
    if (a.followLog) {
      if (!path.isAbsolute(a.followLog.path)) throw new Error("Give an absolute log path.");
      const { file } = await c.recorder.attachLog(live!.id, a.followLog.path, a.followLog.pattern);
      if (!a.label) return [text({ clip: live!.id, following: file })];
    }
    const s = live ?? await findClip(c, a.clip), timestampMs = live ? Math.max(0, Date.now() - Date.parse(s.startedAt)) : a.atSeconds! * 1000;
    if (!live && a.atSeconds! >= await c.media.duration(s.videoPath)) throw new Error("atSeconds must be inside the clip.");
    await c.store.update(s.id, now => {
      if (now.state !== s.state) throw new Error("The recording stopped just now. Mark the saved clip with atSeconds instead.");
      if (now.events.length >= 10000) throw new Error("This clip already has 10,000 marks.");
      return { ...now, events: [...now.events, { timestampMs, label: a.label!, kind: a.kind, ...(a.data ? { data: a.data } : {}) }] };
    });
    return [text({ clip: s.id, label: a.label, atSeconds: Number((timestampMs / 1000).toFixed(3)) })];
  });

  tool(c, "stop_recording", "Stop and scan", "Stop recording, save the clip and scan every pixel of it for visual problems. The reply lists each issue with a before / wrong / after picture.", z.object({
    clip, minConfidence: z.number().min(0).max(1).default(0).describe("Hide weaker reports. This score is not a probability."), scan: z.boolean().default(true).describe("Set false to only save the clip."), pictures: z.number().int().min(0).max(8).default(3),
  }), {}, async a => {
    const s = await c.recorder.stop((await active(c, a.clip)).id);
    if (s.state !== "stopped") throw new Error(`The recording could not be saved: ${s.error ?? s.state}`);
    const info = await c.media.probe(s.videoPath), saved = [text({ clip: s.id, seconds: Number(info.duration.toFixed(2)), size: `${info.width}x${info.height}`, fps: info.fps, marks: s.events.length, video: s.videoPath }), videoLink(s.videoPath)];
    if (!a.scan) return saved;
    try { return [...saved, ...await describeScan(c, s, await scanClip(c, s), a.pictures, 20, a.minConfidence)]; }
    // The clip is safe either way, so a scan problem must not look like a lost recording.
    catch (error) { return [...saved, text(`The clip was saved, but the scan failed: ${error instanceof Error ? error.message : String(error)}`)]; }
  });

  tool(c, "list_clips", "List clips", "List saved clips, newest first.", z.object({ limit: z.number().int().min(1).max(100).default(10) }), { readOnly: true }, async a =>
    [text((await c.store.list()).slice(0, a.limit).map(s => ({ clip: s.id, of: title(s), state: s.state, at: s.startedAt, ...(s.scan ? { issues: s.scan.issues.length } : {}), ...(s.state === "stopped" ? { video: s.videoPath } : {}), ...(s.error ? { error: s.error } : {}) })))]);

  tool(c, "delete_clips", "Delete clips", "Delete saved clips with their pictures and reports. Without confirm it only shows what would go.", z.object({
    clips: z.array(z.string()).max(100).optional().describe("Clip ids."), olderThanHours: z.number().min(1).max(87600).optional().describe("Or every clip older than this."), confirm: z.boolean().default(false).describe("Really delete."),
  }).refine(v => v.clips?.length || v.olderThanHours, "Give clips or olderThanHours."), { destructive: true }, async a => {
    const all = (await c.store.list()).filter(s => s.state !== "recording"), before = Date.now() - (a.olderThanHours ?? Infinity) * 3600000;
    const missing = (a.clips ?? []).filter(id => !all.some(s => s.id === id));
    if (missing.length) throw new Error(`No finished clip with id ${missing.join(", ")}. Nothing was deleted.`);
    const chosen = all.filter(s => a.clips?.includes(s.id) || (a.olderThanHours && Date.parse(s.stoppedAt ?? s.startedAt) < before)), rows = [];
    for (const s of chosen) { rows.push({ clip: s.id, of: title(s), megabytes: Number((await directoryBytes(c.store.sessionDir(s.id)) / 1e6).toFixed(1)) }); if (a.confirm) await deleteSession(c.store, s.id); }
    return [text({ [a.confirm ? "deleted" : "wouldDelete"]: rows, ...(a.confirm ? {} : { next: "Call again with confirm: true to delete these." }) })];
  });
}
