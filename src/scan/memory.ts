// What the user or agent taught ClipQA: things to ignore in an app because they are intended, and things to
// watch for because a scan missed them. Kept in one small local file.
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Region } from "../types.js";
import { candidates, type Issue } from "./decide.js";
import type { Evidence } from "./extract.js";

export interface Lesson {
  id: string; app: string; verdict: "intended" | "missed"; note: string; region: Region; at: string;
  family?: string; seconds?: number;
  /** For "missed": what was measured, so the next scan recognises it. */
  strength?: number; margin?: number;
}

const overlap = (a: Region, b: Region) => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : w * h / (a.width * a.height + b.width * b.height - w * h);
};
const alike = (a: number, b: number, factor: number) => a <= b * factor && b <= a * factor;

export class Memory {
  private lessons: Lesson[] = [];
  constructor(readonly file: string) {}
  async load(): Promise<this> {
    const text = await fs.readFile(this.file, "utf8").catch(() => "");
    if (text) try { this.lessons = (JSON.parse(text) as { lessons: Lesson[] }).lessons; } catch { throw new Error(`${this.file} is damaged. Fix or remove it.`); }
    return this;
  }
  list(app?: string): Lesson[] { return app === undefined ? [...this.lessons] : this.lessons.filter(l => l.app === app); }
  async add(lesson: Omit<Lesson, "id" | "at">): Promise<Lesson> {
    await this.load();
    const full = { id: randomUUID().slice(0, 8), at: new Date().toISOString(), ...lesson };
    this.lessons.push(full); await this.save(); return full;
  }
  async forget(id: string): Promise<boolean> {
    await this.load(); const before = this.lessons.length;
    this.lessons = this.lessons.filter(l => l.id !== id); await this.save(); return this.lessons.length < before;
  }
  private async save(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify({ lessons: this.lessons }, null, 2)}\n`); await fs.rename(temporary, this.file);
  }

  /** Same app, same kind, same place and similar length as something marked intended. */
  ignores(app: string, issue: Issue, fps: number): boolean {
    return this.lessons.some(l => l.verdict === "intended" && l.app === app && l.family === issue.family && overlap(l.region, issue.region) > .3 && alike((l.seconds ?? 0) + .02, issue.measured.frames / fps + .02, 3));
  }
  /** Raises the scanner's attention where something was missed before. */
  sensitivity(app: string): ((region: Region, frames: number, strength: number) => number) | undefined {
    const watch = this.lessons.filter(l => l.verdict === "missed" && l.app === app && l.margin && l.strength);
    if (!watch.length) return undefined;
    return (region, _frames, strength) => watch.reduce((m, l) => overlap(l.region, region) > .1 && alike(l.strength!, strength, 2) ? Math.max(m, Math.min(12, 1.3 / Math.max(.05, l.margin!))) : m, 1);
  }
}

export function strongestIn(e: Evidence, from: number, to: number, region: Region): { margin: number; strength: number; region: Region; frames: number } | undefined {
  let best: ReturnType<typeof strongestIn>;
  for (const c of candidates(e)) {
    if (c.on > to + 1 || c.off < from - 1 || overlap(c.region, region) <= 0) continue;
    if (!best || c.margin > best.margin) best = { margin: c.margin, strength: c.strength, region: c.region, frames: c.off - c.on };
  }
  return best;
}
