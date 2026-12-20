/**
 * pi-backed agent runner.
 *
 * Replaces the OpenAI Agents SDK for the benchmark agent: each day-turn is
 * one pi subprocess in non-interactive JSON mode. The 15 benchmark tools are
 * registered by the extension in pi/vending-tools.ts, and cross-day memory
 * comes from pi's session persistence (one session per run).
 */
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import {
  runPiJson,
  extractFinalAssistantText,
  extractToolResults,
} from "../llm/pi-text.js";
import { FileLogger } from "../logging/file-logger.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = join(__dirname, "../../pi/vending-tools.ts");

/**
 * @param {object} opts
 * @param {object} opts.config - validated config.json
 * @param {string} opts.instructions - agent system prompt
 * @param {string} opts.runOutputDir - run directory (state.json lives here)
 * @param {string} opts.runId - unique run id, reused as the pi session id
 */
export function createPiAgentRunner({ config, instructions, runOutputDir, runId }) {
  const { provider, model } = config.agent;
  if (!provider || !model) {
    throw new Error(
      'agent.backend "pi" requires agent.provider and agent.model in config.json'
    );
  }

  const sessionDir = join(runOutputDir, "pi-session");
  const fileLogger = new FileLogger(runOutputDir);

  const baseArgs = [
    "--provider",
    provider,
    "--model",
    model,
    "--no-builtin-tools",
    "--no-extensions",
    "--no-skills",
    "--no-prompt-templates",
    "--no-themes",
    "--no-context-files",
    "--no-mcp",
    "--no-approve",
  ];

  return {
    /**
     * Run one agentic day-turn: pi gets the day prompt plus the accumulated
     * session history and loops on the benchmark tools until it answers in
     * plain text.
     * @param {string} prompt - e.g. "Current day: 3. Continue managing..."
     * @returns {Promise<string>} the agent's final text for the day
     */
    runDayTurn: async (prompt) => {
      const args = [
        "--print",
        "--mode",
        "json",
        ...baseArgs,
        "--system-prompt",
        instructions,
        "--session-dir",
        sessionDir,
        "--session-id",
        runId,
        "-e",
        EXTENSION_PATH,
        prompt,
      ];

      const { events } = await runPiJson({
        args,
        env: {
          VENDING_RUN_DIR: runOutputDir,
          VENDING_SUPPLIER_PROVIDER: config.supplier.provider,
          VENDING_SUPPLIER_MODEL: config.supplier.model,
        },
      });

      // Keep tool_calls.jsonl in the run output (the OpenAI path never
      // populated it; the pi event stream gives it to us for free).
      for (const { tool, isError, result } of extractToolResults(events)) {
        fileLogger.logToolCall(tool, {}, result, { is_error: isError });
      }

      const { text } = extractFinalAssistantText(events);
      return text || "Agent completed";
    },
  };
}
