import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP_TOPICS, getHelpTopic } from "./topics.ts";

const offlineScript = readFileSync(new URL("../../scripts/offline-workbench.ts", import.meta.url), "utf8");

describe("help topics", () => {
  it("resolves known ids and falls back to the index", () => {
    expect(getHelpTopic("connection").path).toBe("/help/connection.html");
    expect(getHelpTopic("nope").id).toBe("index");
    expect(getHelpTopic(undefined).id).toBe("index");
    expect(getHelpTopic("constructor").id).toBe("index");
  });

  it("keeps every topic id consistent and under /help/", () => {
    for (const [key, topic] of Object.entries(HELP_TOPICS)) {
      expect(topic.id).toBe(key);
      expect(topic.path.startsWith("/help/")).toBe(true);
    }
  });

  it("ships and precaches every ready topic page", () => {
    for (const topic of Object.values(HELP_TOPICS)) {
      const file = topic.path.slice(1).split("#")[0]!;
      expect(existsSync(new URL(`../../public/${file}`, import.meta.url)), file).toBe(true);
      expect(offlineScript, file).toContain(`"${file}"`);
    }
  });

  it("points planned topics at an interim anchor in the index", () => {
    const index = readFileSync(new URL("../../public/help/index.html", import.meta.url), "utf8");
    for (const topic of Object.values(HELP_TOPICS).filter((t) => !t.ready)) {
      expect(topic.path).toBe(`/help/index.html#planned-${topic.id}`);
      expect(index).toContain(`id="planned-${topic.id}"`);
    }
  });
});
