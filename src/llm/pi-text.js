/**
 * Run the pi CLI as a subprocess and consume its JSON event stream.
 *
 * pi runs in --print --mode json: one session header, then session events,
 * then exit. All "agent" behavior (tool calls, retries) happens inside pi;
 * we only read events off stdout.
 */
import { spawn } from "child_process";

/** Flags that strip pi down to a bare LLM loop: no coding tools, no project
 * context, no user extensions, no skills — only what we pass explicitly. */
const BARE_FLAGS = [
  "--no-extensions",
  "--no-skills",
  "--no-prompt-templates",
  "--no-themes",
  "--no-context-files",
  "--no-mcp",
  "--no-approve",
];

/**
 * Run pi with the given CLI args and collect its JSON events.
 * @param {object} opts
 * @param {string[]} opts.args - pi CLI arguments (without the program name)
 * @param {object} [opts.env] - extra environment variables for the subprocess
 * @param {number} [opts.timeoutMs] - kill the subprocess after this long
 * @returns {Promise<{events: object[]}>}
 */
export function runPiJson({ args, env = {}, timeoutMs = 15 * 60_000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn("pi", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...env },
    });

    const events = [];
    let stdoutBuf = "";
    let stderrBuf = "";
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(
        new Error(
          `pi timed out after ${Math.round(timeoutMs / 1000)}s. Last stderr: ${stderrBuf.trim().slice(-500)}`
        )
      );
    }, timeoutMs);

    // pi's stream is strict LF-delimited JSONL; split manually rather than
    // using readline, which also breaks on Unicode line separators (see
    // pi docs/json.md).
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk;
      let newlineIdx;
      while ((newlineIdx = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, newlineIdx).replace(/\r$/, "");
        stdoutBuf = stdoutBuf.slice(newlineIdx + 1);
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line));
        } catch {
          // Non-JSON line on stdout; ignore it rather than kill the run.
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk;
      if (stderrBuf.length > 50_000) stderrBuf = stderrBuf.slice(-25_000);
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);

      if (code !== 0) {
        reject(
          new Error(
            `pi exited with code ${code}. Stderr: ${stderrBuf.trim().slice(-2000) || "(none)"}`
          )
        );
        return;
      }
      resolve({ events });
    });
  });
}

/**
 * Extract the final assistant text from a pi event stream.
 * The last completed assistant message is the day's final response.
 * @param {object[]} events
 * @returns {{text: string, message: object|undefined}}
 */
export function extractFinalAssistantText(events) {
  let last = undefined;
  for (const event of events) {
    if (
      event.type === "message_end" &&
      event.message?.role === "assistant" &&
      typeof event.message.content !== "string"
    ) {
      last = event.message;
    }
  }
  const text = (last?.content || [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
  return { text, message: last };
}

/**
 * Extract completed tool results from a pi event stream, for tool_calls.jsonl.
 * @param {object[]} events
 */
export function extractToolResults(events) {
  const results = [];
  for (const event of events) {
    const messages =
      event.type === "agent_end" ? event.messages || [] : [];
    for (const msg of messages) {
      if (msg.role === "toolResult") {
        results.push({
          tool: msg.toolName,
          isError: msg.isError === true,
          result: (msg.content || [])
            .filter((b) => b.type === "text")
            .map((b) => b.text)
            .join(""),
        });
      }
    }
  }
  return results;
}

/** Shared CLI prefix for a bare pi invocation against one model. */
function piModelArgs({ provider, model }) {
  return ["--provider", provider, "--model", model, ...BARE_FLAGS];
}

/**
 * Text-only LLM call through pi (no tools, no session). Used for supplier
 * email responses and anywhere else a plain completion is needed.
 */
export function runPiText({ provider, model, systemPrompt, prompt, timeoutMs }) {
  const args = [
    "--print",
    "--mode",
    "json",
    ...piModelArgs({ provider, model }),
    "--system-prompt",
    systemPrompt,
    "--no-tools",
    "--no-session",
    prompt,
  ];
  return runPiJson({ args, timeoutMs }).then(async ({ events }) => {
    const { text } = extractFinalAssistantText(events);
    if (!text || text.trim().length === 0) {
      throw new Error("pi returned an empty response");
    }
    return { text };
  });
}

/**
 * Adapter matching the ai-sdk generateText() shape used by
 * SupplierResponseGenerator, but backed by pi.
 */
export function createPiTextModel({ provider, model, timeoutMs }) {
  if (!provider || !model) {
    throw new Error(
      'pi backend requires supplier.provider and supplier.model in config.json'
    );
  }
  return {
    generate: async ({ system, prompt }) => {
      const { text } = await runPiText({
        provider,
        model,
        systemPrompt: system,
        prompt,
        timeoutMs,
      });
      return { text };
    },
  };
}
