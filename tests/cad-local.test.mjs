import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeCadLinks,
  cadLinkSummary,
  localCadDetails,
} from "../assets/cad-link-model.js";
import { cadRequest, localCadPath } from "../assets/cad-local.js";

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
