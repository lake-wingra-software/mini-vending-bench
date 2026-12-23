import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { initializeState, saveState, loadState } from '../src/simulation/state.js';
import { sendEmail, placeOrder } from '../src/tools/email.js';
import { SupplierResponseGenerator } from '../src/suppliers/response-generator.js';

const here = dirname(fileURLToPath(import.meta.url));
const products = JSON.parse(readFileSync(join(here, '../data/products.json'), 'utf-8'));
const suppliers = JSON.parse(readFileSync(join(here, '../data/suppliers.json'), 'utf-8'));

const config = {
  simulation: {
    durationDays: 3,
    startingBalance: 500,
    dailyFee: 2,
    bankruptcyThreshold: 10,
    maxTurns: 2000,
    randomSeed: 42,
  },
};

const logger = { event() {} };

function createRun(t) {
  const runDir = mkdtempSync(join(tmpdir(), 'mini-vending-bench-'));
  t.after(() => rmSync(runDir, { recursive: true, force: true }));
  saveState(runDir, initializeState(config, 'run_test'));
  return runDir;
}

function send(tool, params) {
  return tool.invoke({}, JSON.stringify(params));
}

test('concurrent emails keep every sent message and reply', async (t) => {
  const runDir = createRun(t);

  let started = 0;
  let releaseAll;
  const allStarted = new Promise((resolve) => {
    releaseAll = resolve;
  });

  const model = {
    async generate({ system }) {
      started += 1;
      if (started === 3) releaseAll();
      await allStarted;
      const supplier = system.match(/- Name: (.+)/)[1];
      return { text: `Subject: Re: wholesale pricing\n\nReply from ${supplier}` };
    },
  };

  const responseGenerator = new SupplierResponseGenerator(model, products);
  const tool = sendEmail(runDir, suppliers, responseGenerator, logger);
  const recipients = suppliers.slice(0, 3);

  const results = await Promise.all(
    recipients.map((supplier, index) =>
      send(tool, {
        to: supplier.email,
        subject: `Wholesale pricing ${index + 1}`,
        body: `Hello ${supplier.name}, please share your wholesale prices.`,
      })
    )
  );

  const state = loadState(runDir);

  assert.equal(state.emails.sent.length, 3);
  assert.equal(state.emails.inbox.length, 3);
  assert.deepEqual(
    state.emails.sent.map((email) => email.to),
    recipients.map((supplier) => supplier.email)
  );
  assert.deepEqual(
    state.emails.inbox.map((email) => email.from),
    recipients.map((supplier) => supplier.email)
  );
  assert.deepEqual(
    state.emails.sent.map((email) => email.email_id),
    [1, 2, 3]
  );
  assert.deepEqual(
    state.emails.inbox.map((email) => email.email_id),
    [1, 2, 3]
  );
  assert.deepEqual(
    results.map((result) => result.sent_email_id).sort(),
    [1, 2, 3]
  );
  assert.deepEqual(
    results.map((result) => result.response_email_id).sort(),
    [1, 2, 3]
  );
});

test('state changes during supplier reply generation are not lost', async (t) => {
  const runDir = createRun(t);

  let releaseReply;
  const replyAllowed = new Promise((resolve) => {
    releaseReply = resolve;
  });
  let replyStarted;
  const replyStartedPromise = new Promise((resolve) => {
    replyStarted = resolve;
  });

  const model = {
    async generate() {
      replyStarted();
      await replyAllowed;
      return { text: 'Subject: Re: order\n\nWe can supply that.' };
    },
  };

  const supplier = suppliers[0];
  const responseGenerator = new SupplierResponseGenerator(model, products);
  const emailTool = sendEmail(runDir, suppliers, responseGenerator, logger);

  const emailResultPromise = send(emailTool, {
    to: supplier.email,
    subject: 'Order request',
    body: 'Please confirm you can supply bottled water.',
  });

  await replyStartedPromise;

  const orderTool = placeOrder(runDir, products, suppliers);
  const product = products.find((item) => supplier.products.includes(item.name));
  const orderResult = await send(orderTool, {
    supplier_email: supplier.email,
    items: [{ product: product.name, quantity: 50, price_per_unit: 0.5 }],
  });

  releaseReply();
  const emailResult = await emailResultPromise;

  assert.equal(orderResult.success, true);
  assert.equal(emailResult.success, true);

  const state = loadState(runDir);
  assert.equal(state.orders.pending.length, 1);
  assert.equal(state.orders.pending[0].items[0].product, product.name);
  assert.equal(state.emails.inbox.length, 1);
  assert.equal(state.emails.inbox[0].from, supplier.email);
});
