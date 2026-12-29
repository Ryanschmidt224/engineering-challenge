import { exampleOrder } from "../functions/api/example-order.js";
import assert from "node:assert/strict";
import { test } from "node:test";
test("three isolated example runs balance at issue, inspection, shipment and payment", () => {
  for (const run of ["standard", "split", "reject"]) {
    const { pricing, days, stages } = exampleOrder(run);
    assert.equal(pricing.costCents, 21750);
    assert.equal(days, 5);
    const end = stages.at(-1);
    assert.equal(end.shipped, 3);
    assert.equal(end.stock[0].onHand, 0);
    assert.equal(
      end.stock[1].onHand,
      run === "split" ? 4 : run === "reject" ? 2 : 3,
    );
    assert.equal(
      end.invoices.reduce((sum, i) => sum + i.totalCents, 0),
      37500,
    );
    assert(end.invoices.every((i) => i.stage === "paid"));
    for (const stage of stages)
      for (const item of stage.stock) {
        assert.equal(item.reserved + item.available, item.onHand);
        assert(item.available >= 0);
      }
  }
});
