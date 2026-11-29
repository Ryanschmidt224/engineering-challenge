import assert from "node:assert/strict";
export const ACCOUNT = "7b76f55fb2e5395e57f8320ce4b1fd4a";
export const SOURCE_BUCKET = "building-schmidt-photos";
export function recoveryName(run, attempt) {
  assert.match(String(run), /^\d+$/);
  assert.match(String(attempt), /^\d+$/);
  return "bs-recovery-" + run + "-" + attempt;
}
export function assertTarget(name, expected) {
  assert.match(expected, /^bs-recovery-\d+-\d+$/);
  assert.equal(name, expected);
  assert.notEqual(name, SOURCE_BUCKET);
  assert.notEqual(name, "engineering-challenge");
  return name;
}
export function metadata(name, id, rpc, signing, source = false) {
  assertTarget(name, name);
  assert.match(id, /^[a-f\d-]{36}$/);
  assert.ok(rpc.length >= 40 && signing.length >= 40);
  return {
    main_module: "recovery.js",
    compatibility_date: "2026-11-04",
    bindings: [
      { name: "TARGET_NAME", type: "plain_text", text: name },
      { name: "RPC_KEY", type: "secret_text", text: rpc },
      { name: "admin_password", type: "secret_text", text: signing },
      { name: "WORKSHOP_DB", type: "d1", id },
      { name: "PHOTOS", type: "r2_bucket", bucket_name: name },
      ...(source
        ? [
            {
              name: "SOURCE_READONLY",
              type: "r2_bucket",
              bucket_name: SOURCE_BUCKET,
            },
          ]
        : []),
    ],
    observability: { enabled: false },
    logpush: false,
    limits: { cpu_ms: 30000 },
  };
}
