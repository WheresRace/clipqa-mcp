import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { resolveConfig } from "../src/config.js";
import { createServer } from "../src/server.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true })),
  );
});

describe("MCP integration", () => {
  it("negotiates with a real client and exposes the complete tool surface", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "clipqa-mcp-client-"));
    temporaryDirectories.push(dataDir);
    const config = { ...resolveConfig(), dataDir };
    const server = await createServer(config);
    const client = new Client({ name: "clipqa-test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual(["check_recording", "compare_clips", "delete_clips", "judge_issue", "list_clips", "list_sources", "mark_event", "orbit", "qa_report", "qa_review", "record_findings", "scan_clip", "search_oddities", "start_recording", "stop_recording", "view_clip"]);
      // Every session pays for this text, so it has a budget (v0.4: 27 tools, 27 kB).
      expect(JSON.stringify(tools).length).toBeLessThan(23000);
      for (const t of tools) expect(t.annotations?.title, t.name).toBeTruthy();
      expect(client.getInstructions()).toContain("Record and scan again");

      const result = await client.callTool({ name: "list_clips", arguments: { limit: 5 } });
      expect(result.isError).not.toBe(true);
      expect(result.content).toEqual([{ type: "text", text: "[]" }]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
