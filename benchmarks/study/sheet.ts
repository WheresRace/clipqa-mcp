// Saves example clips as an image, to check the drawings by eye. Run: npx tsx benchmarks/study/sheet.ts out.png [signature part]
import sharp from "sharp";
import { signatures } from "../../src/scan/catalog.js";
import { drawClip, H, W } from "./scenes.js";
const all = signatures().filter(s => s.id.includes(process.argv[3] ?? "")), rows = 8, tiles: Array<{ input: Buffer; raw: { width: number; height: number; channels: 3 }; left: number; top: number }> = [];
for (let k = 0; k < rows; k++) {
  const s = all[Math.floor((k + .5) / rows * all.length)]!, c = drawClip(77000 + k, s), at = Math.min(58, c.truth!.on);
  console.log(k, s.id, c.background, `frames ${c.truth!.on}-${c.truth!.off}`);
  [at - 1, at, at + 1, Math.min(59, c.truth!.off)].forEach((t, i) => tiles.push({ input: Buffer.from(c.frames[Math.max(0, t)]!), raw: { width: W, height: H, channels: 3 }, left: i * (W + 4), top: k * (H + 4) }));
}
await sharp({ create: { width: 4 * (W + 4), height: rows * (H + 4), channels: 3, background: "#333" } }).composite(tiles).png().toFile(process.argv[2]!);
