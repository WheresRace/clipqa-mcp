import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveConfig } from "../src/config.js";
import { MediaProcessor } from "../src/media.js";
import { NodeCommandRunner } from "../src/process-runner.js";
import { closest, FAMILIES, search, signatureCount, signatures } from "../src/scan/catalog.js";
import { classify, type FamilyModel } from "../src/scan/model.js";
import { additionalIssues, decide, type Issue } from "../src/scan/decide.js";
import { Extractor } from "../src/scan/extract.js";
import { Memory } from "../src/scan/memory.js";
import { scan, type FoundIssue, type ScanInput } from "../src/scan/scan.js";
import { createServer } from "../src/server.js";
import { compareIssues } from "../src/tools/compare.js";
import { appOf } from "../src/tools/shared.js";
import type { RecordingSession } from "../src/types.js";

describe("oddity database", () => {
  it("has close to ten thousand signatures, each listed once", () => {
    const ids = signatures().map(s => s.id);
    expect(ids.length).toBe(signatureCount()); expect(new Set(ids).size).toBe(ids.length); expect(ids.length).toBeGreaterThan(9900);
  });
  it("explains every kind and maps each signature to itself", () => {
    for (const f of FAMILIES) { expect(f.causes.length, f.id).toBeGreaterThan(0); expect(f.check && f.looksLike, f.id).toBeTruthy(); }
    for (const s of signatures().filter((_, i) => i % 37 === 0)) expect(closest(s).id).toBe(s.id);
  });
  it("is searchable in plain words", () => {
    expect(search("tearing").matches[0]!.family).toBe("tear");
    expect(search("white flash").matches[0]).toMatchObject({ family: "flash", signatures: 36 });
    expect(search("xylophone").total).toBe(0);
  });
});

const issue = (family: string, startSeconds: number, x = 0): FoundIssue => ({ id: 1, family, title: family, signature: "", severity: "major", frame: 0, startSeconds, endSeconds: startSeconds + .1, region: { x, y: 0, width: .2, height: .2 }, occurrences: 1, confidence: .9, measured: { frames: 6, areaPercent: 4, strength: 50 }, pass: 1 });
it("sorts issues of two clips into fixed, remaining and new", () => {
  const r = compareIssues([issue("blink", 2), issue("tear", 3)], [issue("blink", 1), issue("blink", 1, .7)], 1);
  expect([r.fixed, r.remaining, r.new].map(v => v.map(i => `${i.family}@${i.region.x}`))).toEqual([["tear@0"], ["blink@0"], ["blink@0.7"]]);
});
it("recognises the same app between recordings", () => {
  const named = (title: string) => appOf({ target: { title } } as RecordingSession);
  expect(named("Baseplate 3 * - Roblox Studio")).toBe(named("Baseplate 12 - Roblox Studio")); expect(named("run-01.mp4")).toBe(named("run-02.mp4"));
});

describe("scanning real video files", () => {
  const config = resolveConfig(), runner = new NodeCommandRunner(), media = new MediaProcessor(config.ffmpegPath, config.ffprobePath, runner);
  let dir: string, clean: string, broken: string;
  // A still scene with one thing sliding through it: ordinary movement that must not be reported.
  const scene = "gradients=s=640x360:r=60:d=2.5:c0=0x305080:c1=0x90a060:x0=0:y0=0:x1=640:y1=360:speed=0.00001,drawbox=x=60:y=60:w=120:h=70:color=0xd0d8e0:t=fill,drawbox=x=420:y=230:w=150:h=60:color=0x382850:t=fill[bg];color=c=0xf0a030:s=40x40:r=60:d=2.5[box];[bg][box]overlay=x='30+t*200':y=170:shortest=1";
  const make = async (file: string, extra = "") => {
    const r = await runner.run(config.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-filter_complex", `${scene}${extra},format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", file]);
    if (r.code) throw new Error(r.stderr);
  };
  const input = async (video: string): Promise<ScanInput> => { const i = await media.probe(video); return { ffmpeg: config.ffmpegPath, video, start: 0, end: i.duration, fps: i.exactFps, width: i.width, height: i.height }; };
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "clipqa-scan-")); clean = path.join(dir, "clean.mp4"); broken = path.join(dir, "broken.mp4");
    // Frame 45: the whole picture is white for one frame. Frames 90-91: a dark patch pops up.
    await Promise.all([make(clean), make(broken, ",drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(n,45,45)',drawbox=x=250:y=40:w=90:h=60:color=0x101010:t=fill:enable='between(n,90,91)'")]);
  }, 60000);
  afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  it("reads size, length and exact frame rate in one go", async () => {
    expect(await media.probe(clean)).toMatchObject({ width: 640, height: 360, exactFps: 60, steady: true });
  });
  it("stays quiet on ordinary movement", async () => {
    const r = await scan(await input(clean));
    expect(r.issues.map(i => i.signature)).toEqual([]); expect(r.coverage).toMatchObject({ frames: 150, pixelsRead: 150 * 640 * 360 });
  });
  it("finds a one-frame flash and a two-frame pop at the exact frames", async () => {
    const { issues, coverage } = await scan(await input(broken));
    expect(issues.map(i => [i.frame, i.measured.frames]).sort((a, b) => a[0]! - b[0]!)).toEqual([[45, 1], [90, 2]]);
    expect(issues.find(i => i.frame === 45)!.family).toBe("flash");
    const { region: r } = issues.find(i => i.frame === 90)!;
    expect(r.x).toBeCloseTo(250 / 640, 1); expect(r.y).toBeCloseTo(40 / 360, 1); expect(r.width).toBeCloseTo(90 / 640, 1);
    // The loop ends on a pass that added nothing.
    expect(coverage.passes).toBeGreaterThan(1); expect(coverage.foundPerPass.at(-1)).toBe(0);
  });
  it("finds the same places when only part of the picture is scanned", async () => {
    const crop = { x: .25, y: 0, width: .5, height: .5 }, r = await scan({ ...await input(broken), crop, width: 320, height: 180 });
    expect(r.issues.find(i => i.frame === 90)!.region.x).toBeCloseTo(250 / 640, 1);
  });
  it("asks for the exact frame, not the one after it", async () => {
    // Frame 45 starts at 0.75 s; frame 91 at 1.51667 s, which rounds up to 1.517.
    const shot = path.join(dir, "shot.png"); await media.extractFrame(broken, 1.517, shot);
    const { default: sharp } = await import("sharp");
    const { data, info } = await sharp(shot).raw().toBuffer({ resolveWithObject: true });
    expect(data[(60 * info.width + 290) * info.channels]).toBeLessThan(40);
  });

  it("runs the whole loop through MCP: scan, teach, scan again, compare", async () => {
    const server = await createServer({ ...config, dataDir: path.join(dir, "data") }), client = new Client({ name: "scan-test", version: "1" }), [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ type: string; text: string }> };
      expect(r.isError, r.content[0]?.text).not.toBe(true);
      return { json: JSON.parse(r.content[0]!.text), pictures: r.content.filter(c => c.type === "image").length };
    };
    try {
      const first = await call("scan_clip", { clip: broken });
      expect(first.json.issues).toHaveLength(2); expect(first.pictures).toBe(2);
      expect(first.json.issues[0]).toMatchObject({ severity: "blocker", where: "whole picture", startSeconds: .75 }); expect(first.json.issues[0].check).toBeTruthy();
      const pop = first.json.issues[1];
      const sensitive = await call("scan_clip", { highSensitivity: true, pictures: 0 });
      expect(sensitive.json.issues).toEqual(first.json.issues);
      const strict = await call("scan_clip", { minConfidence: 1 });
      expect(strict.json.filtered).toBe(2);
      expect(strict.json.issues).toEqual([]);
      expect(strict.pictures).toBe(0);
      expect(strict.json.result).toContain("confidence filter");
      const { json: lesson } = await call("judge_issue", { verdict: "intended", issue: pop.id, note: "tooltip" });
      const taught = await call("scan_clip", { pictures: 0 });
      expect(taught.json.issues).toHaveLength(1); expect(taught.json.ignored).toContain("1"); expect(taught.pictures).toBe(0);
      expect((await call("judge_issue", { verdict: "list" })).json).toHaveLength(1);
      await call("judge_issue", { verdict: "forget", lesson: lesson.lesson });
      expect((await call("scan_clip", { pictures: 0 })).json.issues).toHaveLength(2);
      const reminder = await call("judge_issue", { verdict: "missed", startSeconds: .2, region: { x: .8, y: .1, width: .1, height: .1 }, note: "logo is misspelled" });
      expect(reminder.json.learned).toBe(false); expect((await call("scan_clip", { pictures: 0 })).json.checkByEye).toEqual(["logo is misspelled"]);
      const compared = (await call("compare_clips", { before: broken, after: clean, align: "none", samples: 4 })).json;
      expect(compared.issues.fixed).toHaveLength(2); expect(compared.issues.new).toEqual([]);
      expect((await call("search_oddities", { query: "flicker" })).json.signatures).toBeGreaterThan(100);
    } finally { await client.close(); await server.close(); }
  }, 90000);
});

describe("lessons", () => {
  it("only silences the same kind of issue, in the same place, in the same app", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "clipqa-memory-")), file = path.join(dir, "learned.json");
    try {
      const memory = new Memory(file), seen = { ...issue("blink", 1), on: 60, off: 66 };
      await memory.add({ app: "game", verdict: "intended", note: "muzzle flash", region: seen.region, family: "blink", seconds: .1 });
      const again = await new Memory(file).load();
      expect(again.ignores("game", seen, 60)).toBe(true);
      expect(again.ignores("other", seen, 60)).toBe(false); expect(again.ignores("game", { ...seen, family: "tear" }, 60)).toBe(false);
      expect(again.ignores("game", { ...seen, region: { ...seen.region, x: .7 } }, 60)).toBe(false); expect(again.ignores("game", { ...seen, measured: { ...seen.measured, frames: 120 } }, 60)).toBe(false);
      await fs.writeFile(file, "{oops"); await expect(new Memory(file).load()).rejects.toThrow("damaged");
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
});

it("distinguishes recurring capture repeats from an isolated hitch or a longer freeze", () => {
  const reader = new Extractor(320, 180, 60);
  const frame = new Uint8Array(reader.bytes).fill(128);
  for (let i = 0; i < 120; i++) reader.push(frame);
  const evidence = reader.finish();
  const activity = evidence.series.activity.fill(1);
  for (const t of [5, 10, 16, 22, 28, 34, 39, 100]) activity[t] = 0;
  activity.fill(0, 44, 49);
  const hitches = decide(evidence).issues.filter(issue => issue.family === "hitch");
  expect(hitches.map(issue => [issue.on, issue.off])).toEqual([[44, 49], [100, 101]]);
});

it("requires a strict majority to replace the visual rule with a learned family", () => {
  const model: FamilyModel = { names: ["resize", "dropout"], trees: [
    [[0, 1, 1, 2], [-1, 0], [-1, 1]],
    [[-1, 0]],
  ] };
  expect(classify(model, [1])).toBe("resize");
  expect(classify(model, [2])).toBeUndefined();
  model.trees.push([[-1, 1]]);
  expect(classify(model, [2])).toBe("dropout");
});

it("reuses tree scores without reusing the previous cutoff or a different model", () => {
  const reader = new Extractor(320, 180, 30);
  const frame = new Uint8Array(reader.bytes).fill(128);
  for (let t = 0; t < 30; t++) {
    const pixels = frame.slice();
    if (t === 14) for (let y = 20; y < 60; y++) pixels.fill(210, y * 320 + 40, y * 320 + 100);
    reader.push(pixels);
  }
  const evidence = reader.finish(), scores = new WeakMap();
  expect(evidence.transients.length).toBeGreaterThan(0);
  // Isolate the local classifier. The same rectangle also changes whole-frame contrast.
  for (const series of Object.values(evidence.series)) series.fill(series[0]!);
  const model = { bias: 1, cut: .5, trees: [] };
  const visible = decide(evidence, { model, scores });
  expect(visible.issues.length).toBeGreaterThan(0);
  for (const other of [{ ...model, cut: .99 }, { ...model, bias: -10 }]) {
    const result = decide(evidence, { model: other, scores });
    expect(result).toEqual(decide(evidence, { model: other }));
    expect(result.issues).toHaveLength(0);
  }
});

it("keeps distinct second opinions while suppressing overlapping duplicates", () => {
  const a: Issue = { ...issue("blink", 0), on: 0, off: 2 };
  const later = { ...a, on: 2, off: 3 };
  const elsewhere = { ...a, region: { ...a.region, x: .6 } };
  const extra = additionalIssues([a], [{ ...a, family: "resize" }, later, elsewhere]);
  expect(extra).toEqual([{ ...later, secondary: true }, { ...elsewhere, secondary: true }]);
});
