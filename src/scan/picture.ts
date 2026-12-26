// One picture per issue: the frame before, the wrong frame and the frame after, with the place marked and enlarged.
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import type { MediaProcessor } from "../media.js";
import type { FoundIssue } from "./scan.js";

const PANEL = 440, HEAD = 26, GAP = 6;

export async function issuePicture(media: MediaProcessor, video: string, issue: FoundIssue, scan: { startSeconds: number; fps: number }, directory: string): Promise<string> {
  const length = Math.max(1, issue.measured.frames), at = (frame: number) => scan.startSeconds + Math.max(0, frame) / scan.fps, { lastFrame } = await media.probe(video);
  // The first wrong frame shows most glitches best; a long one is past its start-up by the middle.
  const wrong = issue.occurrences > 1 || length <= 3 ? issue.frame : issue.frame + Math.floor(length / 2);
  const panels = [{ name: "before", time: at(issue.frame - 1) }, { name: "WRONG", time: at(wrong) }, { name: "after", time: at(issue.frame + length) }]
    .filter((p, i) => i === 1 || (p.time <= lastFrame && (i === 2 || issue.frame > 0)))
    .map((p, i) => ({ ...p, outputPath: path.join(directory, `${i}.png`), timestamp: p.time }));
  await media.extractFrames(video, panels, 3840);
  const { width: W = 16, height: H = 9 } = await sharp(panels[0]!.outputPath).metadata(), r = issue.region, height = Math.round(PANEL * H / W);
  const small = r.width * r.height < .12, size = Math.min(1, Math.max(r.width, r.height) * 1.8, Math.max(.12, Math.max(r.width, r.height) * 1.8));
  // The enlarged part keeps the shape of the frame.
  const cw = Math.max(16, Math.round(W * size)), ch = Math.max(9, Math.round(H * size));
  const crop = { left: Math.round(Math.min(W - cw, Math.max(0, (r.x + r.width / 2) * W - cw / 2))), top: Math.round(Math.min(H - ch, Math.max(0, (r.y + r.height / 2) * H - ch / 2))), width: Math.min(cw, W), height: Math.min(ch, H) };
  const box = Buffer.from(`<svg width="${PANEL}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect x="${r.x * PANEL - 2}" y="${r.y * height - 2}" width="${r.width * PANEL + 4}" height="${r.height * height + 4}" fill="none" stroke="#ff2d55" stroke-width="2"/></svg>`);
  const parts: OverlayOptions[] = [];
  await Promise.all(panels.map(async (p, i) => {
    const left = i * (PANEL + GAP), bad = p.name === "WRONG";
    parts.push({ input: Buffer.from(`<svg width="${PANEL}" height="${HEAD}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="${bad ? "#ff2d55" : "#1f2937"}"/><text x="8" y="18" font-family="Arial" font-size="14" font-weight="bold" fill="#fff">${p.name}  ${p.time.toFixed(3)} s</text></svg>`), left, top: 0 });
    const frame = sharp(p.outputPath).resize(PANEL, height, { fit: "fill" });
    parts.push({ input: await (issue.measured.areaPercent < 60 ? frame.composite([{ input: box }]) : frame).png().toBuffer(), left, top: HEAD });
    if (small) parts.push({ input: await sharp(p.outputPath).extract(crop).resize(PANEL, height, { fit: "fill", kernel: crop.width < PANEL ? "nearest" : "lanczos3" }).png().toBuffer(), left, top: HEAD + height + GAP });
  }));
  const file = path.join(directory, `issue-${issue.id}.jpg`);
  await sharp({ create: { width: panels.length * (PANEL + GAP) - GAP, height: HEAD + height + (small ? height + GAP : 0), channels: 3, background: "#0b1020" } }).composite(parts).jpeg({ quality: 82 }).toFile(file);
  return file;
}
