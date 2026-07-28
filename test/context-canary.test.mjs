import assert from "node:assert/strict";
import test from "node:test";

import { ContextCanaryPlugin } from "../dist/index.js";

const createPlugin = async () => {
  const logs = [];
  const toasts = [];
  const hooks = await ContextCanaryPlugin({
    client: {
      app: {
        log: async ({ body }) => {
          logs.push(body.message);
        },
      },
      tui: {
        showToast: async ({ body }) => {
          toasts.push(body);
        },
      },
    },
  });

  return { hooks, logs, toasts };
};

test("injects, detects, and removes the context marker", async () => {
  const { hooks, logs } = await createPlugin();
  const system = { system: [] };
  const response = { text: "The answer.\n<context-canary:ok>" };

  await hooks["experimental.chat.system.transform"]({ sessionID: "session" }, system);
  await hooks["experimental.text.complete"]({ sessionID: "session" }, response);

  assert.match(system.system.join("\n"), /<context-canary:ok>/);
  assert.equal(response.text, "The answer.");
  assert.deepEqual(logs, [
    "Context Canary active",
    "Context Canary marker detected and removed from completed response",
  ]);
});

test("warns once when a completed response omits the marker", async () => {
  const { hooks, logs, toasts } = await createPlugin();
  const response = { text: "The answer." };

  await hooks["experimental.text.complete"]({ sessionID: "session" }, response);
  await hooks.event({
    event: { type: "session.idle", properties: { sessionID: "session" } },
  });
  await hooks.event({
    event: { type: "session.idle", properties: { sessionID: "session" } },
  });

  assert.equal(response.text, "The answer.");
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, "Context Canary");
  assert.equal(logs.at(-1), "Context Canary marker missing from completed response");
});
