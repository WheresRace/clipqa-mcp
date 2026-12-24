// Compiles kernel.ts to WebAssembly and stores it as text, so the package needs no extra file at run time.
import asc from "assemblyscript/asc";
import fs from "node:fs/promises";
const { error, stderr, binary } = await asc.compileString({ "kernel.ts": await fs.readFile(new URL("./kernel.ts", import.meta.url), "utf8") }, { optimizeLevel: 3, shrinkLevel: 0, converge: true, runtime: "stub", noAssert: true, enable: ["simd", "bulk-memory"], use: ["abort="] });
if (error) { console.error(stderr.toString()); throw error; }
await fs.writeFile(new URL("../src/scan/kernel.ts", import.meta.url), `// Generated from kernel/kernel.ts by \`npm run build:kernel\`. Do not edit.\nexport const KERNEL = "${Buffer.from(binary).toString("base64")}";\n`);
console.log(`kernel: ${binary.length} bytes`);
