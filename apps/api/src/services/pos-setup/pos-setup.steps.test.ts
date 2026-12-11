import test from "node:test";
import assert from "node:assert/strict";
import {
  parseIntegrationInput,
  preparationSatisfied,
  localFixturePaymentAllowed,
} from "./pos-setup.steps";

const valid = {
  posApiUrl: "http://localhost:7080/",
  merchantTin: "51200503203",
  posNo: "00123456",
  merchantName: "Store",
};
const services = {
  ebarimt: true,
  cardProvider: null,
  qr: false,
  printer: false,
  kitchen: false,
} as const;
const counts = {
  productCount: 1,
  menuItemCount: 1,
  tableCount: 1,
  cashierCount: 1,
  kitchenItemCount: 0,
  chefCount: 0,
};

test("integration configuration preserves exact POS/TIN and permits only loopback origins", () => {
  assert.deepEqual(parseIntegrationInput(valid, true), {
    posApiUrl: "http://localhost:7080",
    merchantTin: "51200503203",
    posNo: "00123456",
    merchantName: "Store",
  });
  for (const posApiUrl of [
    "http://192.168.1.2:7080",
    "https://localhost:7080",
    "http://user:secret@localhost:7080",
    "http://localhost:7080/rest/info",
    "http://localhost:7080/?url=x",
  ])
    assert.throws(() => parseIntegrationInput({ ...valid, posApiUrl }, true));
  for (const merchantTin of ["6740677", "operator123", ""])
    assert.throws(() => parseIntegrationInput({ ...valid, merchantTin }, true));
  assert.throws(() =>
    parseIntegrationInput({ ...valid, posNo: "1000 abc" }, true),
  );
});
test("disabled eBarimt permits blank merchant data without approving any identity", () => {
  assert.equal(parseIntegrationInput({}, false).merchantTin, null);
  assert.equal(parseIntegrationInput({}, false).posNo, null);
});
test("restaurant requires live menu, cashier and table or explicit takeaway, with optional kitchen gates", () => {
  assert.equal(preparationSatisfied("RETAIL", counts, services, false), true);
  assert.equal(
    preparationSatisfied(
      "RETAIL",
      { ...counts, productCount: 0 },
      services,
      false,
    ),
    false,
  );
  assert.equal(
    preparationSatisfied("RESTAURANT", counts, services, false),
    true,
  );
  assert.equal(
    preparationSatisfied(
      "RESTAURANT",
      { ...counts, tableCount: 0 },
      services,
      false,
    ),
    false,
  );
  assert.equal(
    preparationSatisfied(
      "RESTAURANT",
      { ...counts, tableCount: 0 },
      services,
      true,
    ),
    true,
  );
  assert.equal(
    preparationSatisfied(
      "RESTAURANT",
      { ...counts, cashierCount: 0 },
      services,
      true,
    ),
    false,
  );
  assert.equal(
    preparationSatisfied(
      "RESTAURANT",
      { ...counts, menuItemCount: 0 },
      services,
      true,
    ),
    false,
  );
  assert.equal(
    preparationSatisfied(
      "RESTAURANT",
      counts,
      { ...services, kitchen: true },
      true,
    ),
    false,
  );
  assert.equal(
    preparationSatisfied(
      "RESTAURANT",
      { ...counts, chefCount: 1, kitchenItemCount: 1 },
      { ...services, kitchen: true },
      true,
    ),
    true,
  );
});

test("simulated setup payment validation cannot be enabled for real registers or production databases", () => {
  const env = {
    MGL_LOCAL_DEV: "true",
    POS_ALLOW_SIMULATION: "true",
    APP_ENV: "development",
    DATABASE_URL: "postgresql://user:pass@127.0.0.1:5432/test",
  };
  assert.equal(localFixturePaymentAllowed("local-test-register", env), true);
  assert.equal(localFixturePaymentAllowed("real-register", env), false);
  assert.equal(
    localFixturePaymentAllowed("local-test-register", {
      ...env,
      APP_ENV: "production",
    }),
    false,
  );
  assert.equal(
    localFixturePaymentAllowed("local-test-register", {
      ...env,
      MGL_LOCAL_DEV: "false",
    }),
    false,
  );
  assert.equal(
    localFixturePaymentAllowed("local-test-register", {
      ...env,
      POS_ALLOW_SIMULATION: "false",
    }),
    false,
  );
  assert.equal(
    localFixturePaymentAllowed("local-test-register", {
      ...env,
      DATABASE_URL: "postgresql://user:pass@db.example.com/test",
    }),
    false,
  );
});
