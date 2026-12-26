#!/usr/bin/env node
import { resolveConfig } from "./config.js";
import { serve } from "./server.js";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.argv.includes("--print-config")) {
  // Forward slashes survive clients that interpret backslash escapes twice.
  const portable = (value: string) => process.platform === "win32" ? value.replaceAll("\\", "/") : value;
  const clipqa = { command: portable(process.execPath), args: [portable(fileURLToPath(import.meta.url))] };
  console.log(JSON.stringify({ mcpServers: { clipqa } }, null, 2));
} else if (process.argv.includes("--setup-wgc")) {
  if (process.platform !== "win32") { console.error("Windows Graphics Capture setup is Windows-only."); process.exitCode = 1; }
  else {
    const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", fileURLToPath(new URL("../scripts/install-wgc.ps1", import.meta.url))], { windowsHide: true, stdio: "inherit" });
    child.on("error", error => { console.error(error.message); process.exitCode = 1; });
    child.on("close", code => { process.exitCode = code ?? 1; });
  }
} else if (process.argv.includes("--help")) {
  console.log("ClipQA MCP — start without arguments for STDIO MCP.\n--print-config  Print MCP JSON for this installation.\n--setup-wgc  Install WGC-capable FFmpeg on Windows (downloads a verified build).\n--help       Show this help.");
} else serve(resolveConfig()).catch((error: unknown) => {
  console.error("clipqa-mcp failed to start:", error);
  process.exitCode = 1;
});
