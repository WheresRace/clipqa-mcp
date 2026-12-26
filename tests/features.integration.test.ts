import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveConfig } from "../src/config.js";
import { NodeCommandRunner } from "../src/process-runner.js";
import { MediaProcessor } from "../src/media.js";
import { indexVideo, compareVideos } from "../src/visual.js";
import { segmentArgs, pruneSegments, segmentFiles, finalizeReplay } from "../src/replay.js";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../src/server.js";

describe("real video feature integration", () => {
  const config = resolveConfig(), runner = new NodeCommandRunner(), media = new MediaProcessor(config.ffmpegPath, config.ffprobePath, runner);
  let dir: string, clean: string, defect: string;
  async function generate(output: string, filter: string) {
    const r = await runner.run(config.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", filter, "-c:v", "libx264", "-pix_fmt", "yuv420p", output]);
    if (r.code) throw new Error(r.stderr);
  }
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "clipqa-features-")); clean = path.join(dir, "clean.mp4"); defect = path.join(dir, "defect.mp4");
    await generate(clean, "color=c=gray:s=320x180:d=2:r=30");
    await generate(defect, "color=c=gray:s=320x180:d=2:r=30,drawbox=x=20:y=20:w=16:h=16:color=white:t=fill:enable='between(t,0.8,1.0)'");
  });
  afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  it("indexes a subtle short defect missed by scene-cut detection", async () => {
    expect(await media.detectVisualChanges(defect)).toEqual([]);
    const index = await indexVideo(config.ffmpegPath, defect, 0, 1.9, 30);
    expect(index.changes.some(c => c.timestamp >= .79 && c.timestamp <= 1.05)).toBe(true);
    expect(index.decodedFrames).toBeGreaterThan(50);
    expect(await indexVideo(config.ffmpegPath, defect, 0, 1.9, 30)).toEqual(index);
  });
  it("reports static footage without inventing a defect", async () => {
    const index = await indexVideo(config.ffmpegPath, clean, 0, 1.9);
    expect(index.changes).toEqual([]); expect(index.warnings.join()).toContain("static");
  });
  it("compares real clips, produces standalone reports, and respects ignore masks", async () => {
    const options = { beforeStart: 0, afterStart: 0, seconds: 1.8, samples: 6, threshold: .08, ignore: [] };
    const same = await compareVideos(media, clean, clean, path.join(dir, "same"), options);
    expect(same.changedSamples).toBe(0);
    const changed = await compareVideos(media, clean, defect, path.join(dir, "changed"), options);
    expect(changed.changedSamples).toBe(1);
    expect(await fs.readFile(changed.reportPath, "utf8")).toContain("data:image/png;base64");
    expect(JSON.parse(await fs.readFile(changed.jsonPath, "utf8")).rows).toHaveLength(6);
    const masked = await compareVideos(media, clean, defect, path.join(dir, "masked"), { ...options, ignore: [{ x: .025, y: .04, width: .15, height: .25 }] });
    expect(masked.changedSamples).toBe(0);
  }, 30000);
  it("bounds disk segments and saves only the final N seconds", async () => {
    const ring = path.join(dir, "ring"); await fs.mkdir(ring);
    const result = await runner.run(config.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:r=15:d=14", "-c:v", "libx264", "-preset", "ultrafast", ...segmentArgs(ring, 15)]);
    expect(result.code).toBe(0); expect((await segmentFiles(ring)).length).toBeGreaterThan(5);
    await pruneSegments(ring, 5); expect((await segmentFiles(ring)).length).toBe(5);
    const output = path.join(ring, "recording.mp4");
    const replay = await finalizeReplay(ring, output, 5, config.ffmpegPath, config.ffprobePath, runner);
    expect(await media.duration(output)).toBeCloseTo(5, 1); expect(replay.offset).toBeCloseTo(9, 1);
    expect(await segmentFiles(ring)).toEqual([]);
  }, 15000);
  it("fails clearly on a nonexistent frame instead of returning a stale image", async () => {
    await expect(media.extractFrame(clean, 20, path.join(dir, "missing.jpg"))).rejects.toThrow("No frame");
  });
  it("opens files, marks, views, compares, reviews and deletes through MCP", async () => {
    const server = await createServer({ ...config, dataDir: path.join(dir, "mcp") });
    const client = new Client({ name: "feature-test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      return result as { content: Array<{ type: string; text?: string; data?: string }> };
    };
    try {
      const id = async (file: string) => JSON.parse((await call("view_clip", { clip: file, count: 4 })).content[0]!.text!).clip as string;
      const first = await id(clean), second = await id(defect);
      expect(await id(defect)).toBe(second); // the same file is not copied twice
      await call("mark_event", { clip: second, label: "assertion", atSeconds: .9 });
      const overview = await call("view_clip", { clip: second, count: 4 });
      expect(overview.content.some(c => c.type === "image")).toBe(true);
      expect(JSON.parse(overview.content[0]!.text!).times).toHaveLength(4);
      expect((await call("view_clip", { clip: second, mode: "frames", times: [.9] })).content.some(c => c.type === "image")).toBe(true);
      const comparison = JSON.parse((await call("compare_clips", { before: first, after: second, seconds: 1.8, samples: 6, evenly: true })).content[0]!.text!);
      expect(comparison.changedSamples).toBe(1); expect(comparison.issues.fixed).toEqual([]);
      const focused = JSON.parse((await call("compare_clips", { before: first, after: second, seconds: 1.8, samples: 6, scan: false })).content[0]!.text!);
      expect(focused.rows.some((r: { afterSeconds: number }) => r.afterSeconds >= .8 && r.afterSeconds <= 1)).toBe(true);
      expect((await call("view_clip", { clip: second, mode: "zoom", times: [.9] })).content.some(c => c.type === "image")).toBe(true);
      expect(JSON.parse((await call("view_clip", { clip: second, mode: "zoom", times: [.9], cell: "A1", maxWidth: 640 })).content[0]!.text!).magnification).toBeGreaterThan(5);
      for (const mode of ["strip", "onion", "changes"]) expect((await call("view_clip", { clip: second, mode, startSeconds: .5, endSeconds: 1.5 })).content.some(c => c.type === "image"), mode).toBe(true);
      const review = await call("qa_review", { clip: second, request: "white square flashes", count: 4 });
      expect(review.content[0]!.text).toContain("mesh.twisting");
      await call("record_findings", { clip: second, findings: [{ checkpoint: "pose.request", grade: 0, severity: "blocker", note: "square appears in the wrong corner", atSeconds: .9, region: { x: 0, y: 0, width: .25, height: .25 } }, { checkpoint: "pose.contact", grade: 3, note: "nothing touches" }] });
      const report = JSON.parse((await call("qa_report", { clip: second })).content[0]!.text!);
      expect(report.verdict).toBe("FAIL"); expect(await fs.readFile(report.reportPath, "utf8")).toContain("data:image/jpeg;base64");
      for (const [name, args, message] of [
        ["mark_event", { clip: second, label: "late", atSeconds: 100 }, "inside the clip"], ["record_findings", { clip: second, findings: [{ checkpoint: "nope", grade: 3, note: "abc" }] }, "nothing was recorded"],
        ["view_clip", { clip: "no-such-clip" }, "No clip"], ["stop_recording", {}, "Nothing is being recorded"], ["delete_clips", { clips: ["x"], confirm: true }, "Nothing was deleted"],
      ] as const) {
        const bad = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ text: string }> };
        expect(bad.isError, name).toBe(true); expect(bad.content[0]!.text).toContain(message);
      }
      const video = JSON.parse((await call("list_clips", {})).content[0]!.text!).find((c: { clip: string }) => c.clip === first).video;
      expect(JSON.parse((await call("delete_clips", { clips: [first] })).content[0]!.text!).wouldDelete).toHaveLength(1);
      await fs.stat(video);
      await call("delete_clips", { clips: [first], confirm: true });
      await expect(fs.stat(video)).rejects.toThrow();
    } finally { await client.close(); await server.close(); }
  }, 90000);
});
