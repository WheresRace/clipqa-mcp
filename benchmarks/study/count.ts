// Prints how many signatures each family has. Run: npx tsx benchmarks/study/count.ts
import { FAMILIES, signatureCount, signatures } from "../../src/scan/catalog.js";
for (const f of FAMILIES) console.log(f.id.padEnd(18), f.variants.length * f.extents.length * f.durations.length * f.strengths.length * f.contexts.length);
console.log("total".padEnd(18), signatureCount(), "unique:", new Set(signatures().map(s => s.id)).size);
