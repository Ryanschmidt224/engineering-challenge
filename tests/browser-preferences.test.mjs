import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearPreference,
  readPreference,
  savePreference,
} from "../assets/browser-preferences.js";

test("directory preferences keep the existing JSON and report storage failures", (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const data = new Map();
  const key = "bs-parts-layout";
  const storage = {
    getItem: (name) => data.get(name) ?? null,
    setItem: (name, value) => data.set(name, value),
    removeItem: (name) => data.delete(name),
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  assert.equal(readPreference(key), null);
  data.set(key, "broken");
  assert.equal(readPreference(key), null);
  const layout = { preview: false, widths: { qty: 200 } };
  assert.equal(savePreference(key, layout), true);
  assert.equal(data.get(key), JSON.stringify(layout));
  assert.deepEqual(readPreference(key), layout);
  assert.equal(savePreference(key, undefined), false);
  storage.setItem = () => {
    throw new Error("quota exceeded");
  };
  assert.equal(savePreference(key, {}), false);
  assert.deepEqual(readPreference(key), layout);
  assert.equal(clearPreference(key), true);
  assert.equal(readPreference(key), null);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("storage disabled");
    },
  });
  assert.equal(readPreference(key), null);
  assert.equal(savePreference(key, layout), false);
  assert.equal(clearPreference(key), false);
});
