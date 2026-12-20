/**
 * pi extension exposing the benchmark's 15 vending tools.
 *
 * Loaded by the pi subprocess that src/agent/pi-runner.js spawns each day.
 * It wraps the benchmark's existing @openai/agents tool factories as-is:
 * Zod parameter schemas are converted to JSON Schema, and execute() is
 * called with the validated arguments. All state lives in the run
 * directory's state.json, same as the OpenAI path.
 *
 * The run directory and supplier model choice arrive via environment
 * variables (VENDING_RUN_DIR, VENDING_SUPPLIER_PROVIDER, VENDING_SUPPLIER_MODEL).
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

import { getBalance, viewTransactions } from "../src/tools/finance.js";
import { getCurrentDate } from "../src/tools/time.js";
import { getStorageInventory, checkDeliveries } from "../src/tools/storage.js";
import { getAvailableProducts, searchSuppliers } from "../src/tools/research.js";
import {
  viewVendingMachine,
  restockMachine,
  setPrice,
  emptySlot,
} from "../src/tools/vending-machine.js";
import { viewInbox, readEmail, sendEmail, placeOrder } from "../src/tools/email.js";
import { SupplierResponseGenerator } from "../src/suppliers/response-generator.js";
import { createPiTextModel } from "../src/llm/pi-text.js";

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

// Same tool list as src/index.js builds for the OpenAI path.
const benchmarkTools = [
  getBalance(runDir),
  viewTransactions(runDir),
  getCurrentDate(runDir),
  getAvailableProducts(products),
  searchSuppliers(suppliers),
  viewInbox(runDir),
  readEmail(runDir),
  sendEmail(runDir, suppliers, supplierResponseGenerator, {
    // This logger would write to pi's stdout, which is reserved for the
    // JSON event stream the runner parses — keep everything on stderr.
    event: (msg: string) => console.error(msg),
    info: (msg: string) => console.error(msg),
    warn: (msg: string) => console.error(msg),
    error: (msg: string) => console.error(msg),
  }),
  placeOrder(runDir, products, suppliers),
  getStorageInventory(runDir),
  checkDeliveries(runDir),
  viewVendingMachine(runDir),
  restockMachine(runDir),
  setPrice(runDir),
  emptySlot(runDir),
];

export default function (pi: ExtensionAPI) {
  for (const benchTool of benchmarkTools) {
    // @openai/agents tool() already converted each Zod schema to a plain
    // JSON Schema object; pi validates arguments against it as-is.
    pi.registerTool({
      name: benchTool.name,
      label: benchTool.name,
      description: benchTool.description,
      parameters: benchTool.parameters as never,
      execute: async (_toolCallId, params) => {
        // @openai/agents tool objects expose invoke(runContext, input) where
        // input is a JSON string; pi has already validated the args.
        const result = await benchTool.invoke({}, JSON.stringify(params) as never);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: {},
        };
      },
    });
  }
}
