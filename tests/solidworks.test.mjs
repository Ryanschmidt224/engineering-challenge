import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cadJob } from "../assets/solidworks.js";

const part = {
  details: { part_number: "RI100" },
  name: "Plate / ½",
  devRevision: 2,
};
const assembly = {
  details: { part_number: "RI001", is_assembly: true },
  name: "Rotary indexer",
};
test("CAD handoff includes only selected named definitions and their stable filenames", () => {
  const job = cadJob([
    assembly,
    part,
    { ...part, ref: "linked" },
    { ...part, reserved: true },
    { ...part, published: true },
    { ...part, name: "   " },
  ]);
  assert.deepEqual(job, {
    format: "BuildingSchmidt-CAD-1",
    documents: [
      {
        number: "RI001",
        name: "Rotary indexer",
        file: "RI001 - Rotary indexer.SLDASM",
        revision: "X1",
        type: "assembly",
      },
      {
        number: "RI100",
        name: "Plate / ½",
        file: "RI100 - Plate _ ½.SLDPRT",
        revision: "X2",
        type: "part",
      },
    ],
  });
  const explicit = cadJob([
    {
      ...part,
      assembly: true,
      name: "  Guide..  ",
      template: "ignored",
      destination: "ignored",
      command: "ignored",
    },
  ]).documents[0];
  assert.equal(explicit.file, "RI100 - Guide.SLDASM");
  assert.equal(Object.keys(explicit).length, 5);
});
test("CAD jobs reject ambiguous identifiers, unsafe labels and malformed revisions", () => {
  assert.throws(() => cadJob([{ ...part, ref: "linked" }]), /named/);
  for (const part_number of [
    "../",
    "RI101-Dev",
    "ri100",
    "C:\\a",
    "",
    undefined,
  ]) {
    assert.throws(() => cadJob([{ ...part, details: { part_number } }]));
  }
  for (const name of ["...", "invalid\nname", "bad\u202ename", "A".repeat(101)])
    assert.throws(() => cadJob([{ ...part, name }]));
  for (const devRevision of [0, -1, 1.25, "X1"])
    assert.throws(() => cadJob([{ ...part, devRevision }]));
  assert.throws(
    () => cadJob([assembly, { ...assembly, details: { part_number: "RI1" } }]),
    /Duplicate/,
  );
  assert.throws(
    () =>
      cadJob(
        Array.from({ length: 501 }, (_, i) => ({
          ...part,
          details: { part_number: "T" + i },
        })),
      ),
    /500/,
  );
});

const pwsh = [
  "pwsh",
  ...(process.platform === "win32" ? ["powershell.exe"] : []),
].find(
  (executable) =>
    spawnSync(
      executable,
      ["-NoProfile", "-NonInteractive", "-Command", "exit 0"],
      { timeout: 10000 },
    ).status === 0,
);
test(
  "PowerShell validates jobs offline before accessing COM or a destination",
  { skip: pwsh ? false : "PowerShell unavailable" },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "building-cad-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const script = fileURLToPath(
      new URL("../assets/BuildingSchmidt-CAD.ps1", import.meta.url),
    );
    const path = join(dir, "fixture.bscad");
    function validate(job, valid) {
      writeFileSync(path, JSON.stringify(job));
      const { error, status, stderr } = spawnSync(
        pwsh,
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-File",
          script,
          "-JobPath",
          path,
          "-ValidateOnly",
        ],
        { encoding: "utf8", timeout: 15000 },
      );
      if (error) throw error;
      assert.equal(status === 0, valid, stderr);
    }
    const job = cadJob([assembly, part]);
    validate(job, true);
    validate(cadJob([assembly]), true);
    validate({ ...job, template: "untrusted" }, false);
    const first = job.documents[0];
    for (const patch of [
      { file: "../output.SLDASM" },
      { number: "C:\\tmp" },
      { type: "part" },
      { revision: "X0" },
      { command: "untrusted" },
      { file: "RI001 - Rotary indexer.SLDPRT" },
    ])
      validate({ ...job, documents: [{ ...first, ...patch }] }, false);
    validate(
      {
        ...job,
        documents: [
          first,
          { ...first, number: "RI1", file: "RI1 - Rotary indexer.SLDASM" },
        ],
      },
      false,
    );
  },
);
