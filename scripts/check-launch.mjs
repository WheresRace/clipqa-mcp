import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import ffmpeg from "ffmpeg-static";

// Exercise the built entry point, its generated client settings, and the packaged worker.
const entry = resolve(process.argv[2] ?? "build/index.js");
const config = JSON.parse(execFileSync(process.execPath, [entry, "--print-config"], { encoding: "utf8" })).mcpServers.clipqa;
assert.equal(resolve(config.command), process.execPath);
assert.equal(resolve(config.args[0]), entry);
assert.doesNotMatch(config.command + config.args[0], /[\r\n\t]/);
const dir = await mkdtemp(join(tmpdir(), "clipqa launch "));
const client = new Client({ name: "launch-check", version: "1" });
try {
  const video = join(dir, "flash test.mp4");
  execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "color=gray:size=320x180:rate=30:duration=2", "-vf", "drawbox=color=white:t=fill:enable='eq(n,30)'", "-c:v", "libx264", video]);
  await client.connect(new StdioClientTransport({ ...config, cwd: dir, env: { CLIPQA_DATA_DIR: join(dir, "sessions"), CLIPQA_ROUNDTABLE: "off" } }));
  const { tools } = await client.listTools();
  assert.equal(tools.length, 16);
  const result = await client.callTool({ name: "scan_clip", arguments: { clip: video, pictures: 0 } });
  const report = result.content[0].text;
  assert.ok(!result.isError, report);
  const data = JSON.parse(report);
  assert.ok(data.issues.some(issue => issue.startSeconds === 1), report);
  console.log("Generated settings launched ClipQA, listed 16 tools and found the flash at 1.000 s.");
} finally {
  await client.close();
  await rm(dir, { recursive: true, force: true });
}
