import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";

test("SPEED-B stream", () => {
  const llm = readFileSync("src/lib/eva-llm.ts", "utf8");
  const route = readFileSync("src/app/api/gen/chat/route.ts", "utf8");
  const page = readFileSync("src/app/language/page.tsx", "utf8");
  const reader = readFileSync("src/lib/language-stream.ts", "utf8");
  assert.match(llm, /stream: true/);
  assert.match(llm, /include_usage/);
  assert.match(route, /text\/event-stream/);
  assert.match(route, /stream_interrupted/);
  assert.match(route, /no-transform/);
  assert.match(page, /stream: !checkOnly && supportsFetchStream\(\)/);
  assert.match(page, /await Promise\.race\(\[stopped, readChat\(r, writeAssistant, ac\.signal\)/);
  assert.match(reader, /stream: true/);
  assert.match(reader, /getReader/);
});
