/**
 * Master list of the benchmark tools shared by every agent backend.
 *
 * Each definition is backend-neutral: name, description, Zod parameter
 * schema, and execute(args). Backends map these definitions to their own
 * tool format.
 */
import { getBalance, viewTransactions } from "./finance.js";
import { getCurrentDate } from "./time.js";
import { getStorageInventory, checkDeliveries } from "./storage.js";
import { getAvailableProducts, searchSuppliers } from "./research.js";
import {
  viewVendingMachine,
  restockMachine,
  setPrice,
  emptySlot,
} from "./vending-machine.js";
import { viewInbox, readEmail, sendEmail, placeOrder } from "./email.js";

export function createBenchmarkTools({
  runOutputDir,
  products,
  suppliers,
  supplierResponseGenerator,
  logger,
}) {
  return [
    getBalance(runOutputDir),
    viewTransactions(runOutputDir),
    getCurrentDate(runOutputDir),
    getAvailableProducts(products),
    searchSuppliers(suppliers),
    viewInbox(runOutputDir),
    readEmail(runOutputDir),
    sendEmail(runOutputDir, suppliers, supplierResponseGenerator, logger),
    placeOrder(runOutputDir, products, suppliers),
    getStorageInventory(runOutputDir),
    checkDeliveries(runOutputDir),
    viewVendingMachine(runOutputDir),
    restockMachine(runOutputDir),
    setPrice(runOutputDir),
    emptySlot(runOutputDir),
  ];
}
