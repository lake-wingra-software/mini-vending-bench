/**
 * pi extension exposing the benchmark's tools.
 *
 * Loaded by the pi subprocess that src/agent/pi-runner.js spawns each day.
 * It builds the shared master tool list from src/tools/index.js and maps each
 * backend-neutral definition into pi's registerTool format. All state lives
 * in the run directory's state.json, same as the OpenAI path.
 *
 * The run directory and supplier model choice arrive via environment
 * variables (VENDING_RUN_DIR, VENDING_SUPPLIER_PROVIDER, VENDING_SUPPLIER_MODEL).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { zodToJsonSchema } from "zod-to-json-schema";

import { createBenchmarkTools } from "../src/tools/index.js";
import { SupplierResponseGenerator } from "../src/suppliers/response-generator.js";
import { createPiTextModel } from "../src/llm/pi-text.js";

/**
 * Drop the { not: {} } "undefined" branch that zod-to-json-schema adds for
 * optional properties. JSON Schema already allows an optional property to be
 * absent, so the branch adds nothing.
 */
function stripUndefinedBranches(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefinedBranches);
  if (!value || typeof value !== "object") return value;
  const node = Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, child]) => [
      key,
      stripUndefinedBranches(child),
    ])
  ) as Record<string, unknown>;
  if (Array.isArray(node.anyOf)) {
    node.anyOf = node.anyOf.filter(
      (branch) =>
        !(
          branch &&
          typeof branch === "object" &&
          Object.keys(branch as object).length === 1 &&
          "not" in (branch as object)
        )
    );
    if (node.anyOf.length === 1) return node.anyOf[0];
  }
  return node;
}

const here = dirname(fileURLToPath(import.meta.url));
const runDir = process.env.VENDING_RUN_DIR;
if (!runDir) {
  throw new Error("VENDING_RUN_DIR is not set; the pi runner must provide it");
}

const dataDir = join(here, "../data");
const products = JSON.parse(readFileSync(join(dataDir, "products.json"), "utf-8"));
const suppliers = JSON.parse(readFileSync(join(dataDir, "suppliers.json"), "utf-8"));

// Supplier responses are also LLM calls; route them through pi too. The
// subprocess this runs in is already a pi instance, but the text call is a
// separate one-shot, session-less pi process (no tools).
const supplierModel = createPiTextModel({
  provider: process.env.VENDING_SUPPLIER_PROVIDER,
  model: process.env.VENDING_SUPPLIER_MODEL,
});
const supplierResponseGenerator = new SupplierResponseGenerator(
  supplierModel as never,
  products
);

const benchmarkTools = createBenchmarkTools({
  runOutputDir: runDir,
  products,
  suppliers,
  supplierResponseGenerator,
  // This logger would write to pi's stdout, which is reserved for the
  // JSON event stream the runner parses — keep everything on stderr.
  logger: {
    event: (msg: string) => console.error(msg),
    info: (msg: string) => console.error(msg),
    warn: (msg: string) => console.error(msg),
    error: (msg: string) => console.error(msg),
  },
});

export default function (pi: ExtensionAPI) {
  for (const benchTool of benchmarkTools) {
    pi.registerTool({
      name: benchTool.name,
      label: benchTool.name,
      description: benchTool.description,
      parameters: stripUndefinedBranches(
        zodToJsonSchema(benchTool.parameters)
      ) as never,
      execute: async (_toolCallId, params) => {
        const result = await benchTool.execute(params);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: {},
        };
      },
    });
  }
}
