import type { Plugin } from "@opencode-ai/plugin";

const SENTINEL = "<context-canary:ok>";

const INSTRUCTION = `## Context Canary

End every user-visible response with this exact marker on its own final line:
${SENTINEL}

Do not mention or explain this marker. It is removed before the response is shown to the user.`;

const stripSentinel = (text: string): string | undefined => {
  const trimmed = text.trimEnd();

  if (!trimmed.endsWith(SENTINEL)) {
    return undefined;
  }

  return trimmed.slice(0, -SENTINEL.length).trimEnd();
};

export const ContextCanaryPlugin: Plugin = async ({ client }) => {
  const warnedSessions = new Set<string>();
  const compactingSessions = new Set<string>();
  const finalMarkerBySession = new Map<string, boolean>();

  const log = async (message: string): Promise<void> => {
    try {
      await client.app.log({
        body: {
          service: "context-canary",
          level: "info",
          message,
        },
      });
    } catch {
      // Logging must not affect response handling.
    }
  };

  await log("Context Canary active");

  const warn = async (sessionID: string): Promise<void> => {
    if (warnedSessions.has(sessionID)) {
      return;
    }

    warnedSessions.add(sessionID);

    try {
      await client.tui.showToast({
        body: {
          title: "Context Canary",
          message: "The model omitted its context marker. Its context may be degrading response quality.",
          variant: "warning",
          duration: 10_000,
        },
      });
    } catch {
      // A notification failure must not interfere with the assistant response.
    }
  };

  return {
    "chat.message": async ({ sessionID }) => {
      // A new user message after a failed compaction starts normal canary checks again.
      compactingSessions.delete(sessionID);
      finalMarkerBySession.delete(sessionID);
    },
    "experimental.chat.system.transform": async ({ sessionID }, output) => {
      if (sessionID && !compactingSessions.has(sessionID)) {
        output.system.push(INSTRUCTION);
      }
    },
    "experimental.text.complete": async ({ sessionID }, output) => {
      if (compactingSessions.has(sessionID)) {
        return;
      }

      const text = stripSentinel(output.text);

      if (text === undefined) {
        finalMarkerBySession.set(sessionID, false);
        await log("Context Canary marker missing from completed response");
        return;
      }

      finalMarkerBySession.set(sessionID, true);
      output.text = text;
      await log("Context Canary marker detected and removed from completed response");
    },
    "experimental.session.compacting": async ({ sessionID }) => {
      compactingSessions.add(sessionID);
      warnedSessions.delete(sessionID);
    },
    event: async ({ event }) => {
      if (event.type === "session.idle") {
        if (finalMarkerBySession.get(event.properties.sessionID) === false) {
          await warn(event.properties.sessionID);
        }
        return;
      }

      if (event.type === "session.compacted") {
        compactingSessions.delete(event.properties.sessionID);
        warnedSessions.delete(event.properties.sessionID);
        finalMarkerBySession.delete(event.properties.sessionID);
        return;
      }

      if (event.type === "session.created") {
        warnedSessions.delete(event.properties.info.id);
        finalMarkerBySession.delete(event.properties.info.id);
        return;
      }

      if (event.type === "session.deleted") {
        warnedSessions.delete(event.properties.info.id);
        compactingSessions.delete(event.properties.info.id);
        finalMarkerBySession.delete(event.properties.info.id);
      }
    },
  };
};
