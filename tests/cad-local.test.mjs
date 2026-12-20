import {
  normalizeCodeDetails,
  codeSourceFileIds,
} from "../assets/project-code-model.js";
import { test } from "node:test";
import { diffCustomItems } from "../assets/project-item-model.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeCadLinks,
  cadLinkSummary,
  localCadDetails,
} from "../assets/cad-link-model.js";
import {
  cadRequest,
  localCadPath,
  softwareRequest,
  softwareLocalMode,
} from "../assets/cad-local.js";

const local = {
  name: "Support",
  id: crypto.randomUUID(),
  kind: "file",
  url: "",
  localPath: "Drive/Plate #7 + Ø.SLDPRT",
};
test("Local paths and web fallbacks are independently validated", () => {
  const shared = {
    ...local,
    url: "https://www.dropbox.com/scl/fi/demo/Support.sldprt?dl=0",
  };
  assert.deepEqual(normalizeCadLinks([shared]), [shared]);
  assert.equal(
    normalizeCadLinks([{ ...local, localPath: "Drive\\A.mcam" }])[0].localPath,
    "Drive/A.mcam",
  );
  assert.match(cadLinkSummary([shared]), /Plate #7/);
  assert.equal(localCadDetails(local).fileType, "SLDPRT");
  assert.throws(() =>
    normalizeCadLinks([{ ...local, url: "file:///C:/test.stp" }]),
  );
  assert.throws(() =>
    normalizeCadLinks([
      { ...local, url: "https://example.org/scl/fi/abc/a.step" },
    ]),
  );
  assert.throws(() => normalizeCadLinks([{ ...local, localPath: undefined }]));
  for (const localPath of [
    "C:\\Dropbox\\A.step",
    "//server/share/a.step",
    "../a.dxf",
    "a/../b.stp",
    "x/. /b.stp",
    "x//b.stp",
    "CON.SLDPRT",
    "LPT1/file.pdf",
    "a.bat",
    "a.stp.exe",
    "a.sldprt:ads",
    "a.stp.",
    "copy.lnk",
    "a/\u202eabc.stp",
    "a\u0000.dwg",
    "X/\ud800.step",
    "x".repeat(256) + ".igs",
  ])
    assert.throws(
      () => normalizeCadLinks([{ ...shared, localPath }]),
      localPath,
    );
});
test("Helper requests round-trip the exact relative path without the web URL", () => {
  for (const [link, show, action] of [
    [local, false, "open"],
    [local, true, "show"],
    [
      { ...local, kind: "folder", localPath: "Drive/Fixtures" },
      false,
      "folder",
    ],
  ]) {
    const request = cadRequest(link, show);
    assert.equal(
      request,
      "buildingschmidt://" +
        action +
        "/" +
        Buffer.from(link.localPath).toString("base64url"),
    );
  }
  const source = readFileSync(
    new URL("../windows/CadHelper/Paths.cs", import.meta.url),
    "utf8",
  );
  for (const ext of source.match(/string Formats = "([^"]+)"/)[1].split(" "))
    assert.equal(localCadPath("Part." + ext, "file"), "Part." + ext);
});

test("Software history distinguishes file and folder shortcuts at the same path", () => {
  const item = (kind) => ({
    name: "Controller",
    part_number: "SW1",
    kind: "code",
    fields: {
      code: {
        sources: [
          { name: "Motor", role: "Source", localPath: "Software/Motor", kind },
        ],
      },
    },
  });
  const changes = diffCustomItems(item("file"), item("folder"));
  assert.equal(changes.length, 1);
  assert.equal(
    changes[0].before.value,
    "Motor · Source · File · Software/Motor",
  );
  assert.equal(
    changes[0].after.value,
    "Motor · Source · Folder · Software/Motor",
  );
});

test("Software shortcuts reuse the relative path format, preserve optional web links and never become uploads", () => {
  const sources = [
    {
      name: "Firmware",
      role: "Source",
      kind: "file",
      localPath: "Software\\Project.sln",
      url: "https://example.com/project",
    },
    {
      name: "Source folder",
      role: "Source",
      kind: "folder",
      localPath: "Software/Project",
    },
    {
      name: "Installer",
      role: "Build output",
      kind: "file",
      localPath: "Software/setup.exe",
    },
  ];
  const result = normalizeCodeDetails({ sources });
  assert.equal(result.sources[0].localPath, "Software/Project.sln");
  assert.equal(result.sources[0].url, sources[0].url);
  assert.deepEqual(codeSourceFileIds(result), []);
  assert.equal(
    softwareRequest(result.sources[0]),
    "buildingschmidt://software-open/" +
      Buffer.from("Software/Project.sln").toString("base64url"),
  );
  assert.equal(
    softwareRequest(result.sources[0], true),
    "buildingschmidt://software-show/" +
      Buffer.from("Software/Project.sln").toString("base64url"),
  );
  assert.match(
    softwareRequest(result.sources[1]),
    /^buildingschmidt:\/\/folder\//,
  );
  assert.match(
    softwareRequest(result.sources[2]),
    /^buildingschmidt:\/\/software-show\//,
  );
  for (const path of [
    "C:\\Dropbox\\part.cpp",
    "../part.cpp",
    "/part.cpp",
    "x/../part.cpp",
    "NUL.cpp",
    "x.cpp:stream",
    "x/‮abc.cpp",
    "x.cpp.",
  ])
    assert.throws(
      () =>
        normalizeCodeDetails({ sources: [{ ...sources[0], localPath: path }] }),
      path,
    );
  assert.throws(() =>
    normalizeCodeDetails({
      sources: [{ ...sources[0], fileId: crypto.randomUUID() }],
    }),
  );
  assert.throws(() =>
    normalizeCodeDetails({
      sources: [{ ...sources[0], url: "file:///C:/bad" }],
    }),
  );
  assert.throws(() => localCadPath("Software/main.cpp", "file"));
  const cs = readFileSync(
    new URL("../windows/CadHelper/Paths.cs", import.meta.url),
    "utf8",
  );
  for (const [constant, mode] of [
    ["SoftwareProjects", "open"],
    ["SoftwareText", "edit"],
  ])
    for (const ext of cs
      .match(new RegExp("string " + constant + ' = "([^"]+)"'))[1]
      .split(" "))
      assert.equal(softwareLocalMode("code." + ext), mode);
  for (const name of [
    "app.exe",
    "start.msi",
    "test.lnk",
    "start.url",
    "sln",
    "file.js.exe",
  ])
    assert.equal(softwareLocalMode(name), "show");
  for (const name of [
    "start.bat",
    "code.py",
    "script.ps1",
    "main.cpp",
    "Makefile",
  ])
    assert.match(
      softwareRequest({ kind: "file", localPath: name }),
      /^buildingschmidt:\/\/software-edit\//,
    );
});
