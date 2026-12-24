import { open } from "node:fs/promises";
import { deserialize } from "node:v8";
import type { Drawn } from "./worker.js";

export const CACHE = "benchmarks/study/.cache/train.bin", HELD = "benchmarks/study/.cache/held.bin";
/** Drawn training clips, one at a time, so the whole file is never in memory. */
export async function* readClips(from = CACHE): AsyncGenerator<Drawn> {
  const file = await open(from, "r").catch(() => undefined);
  if (!file) return;
  try {
    const head = Buffer.alloc(4);
    for (let at = 0; ;) {
      if ((await file.read(head, 0, 4, at)).bytesRead < 4) return;
      const body = Buffer.alloc(head.readUInt32LE()); if ((await file.read(body, 0, body.length, at + 4)).bytesRead < body.length) return;
      yield deserialize(body) as Drawn; at += 4 + body.length;
    }
  } finally { await file.close(); }
}
