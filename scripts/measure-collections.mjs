// Repeatable synthetic baseline; these measurements are not Cloudflare latency.
import { performance } from "node:perf_hooks";
import { gzipSync } from "node:zlib";
import { TestD1 } from "../tests/helpers/d1.mjs";
import {
  initializeWorkshop,
  workshopSnapshot,
} from "../functions/api/workshop-db.js";
import { lessonsSnapshot } from "../functions/api/lessons-learned.js";
import { filterBits, titleIndex } from "../assets/lessons-model.js";
import { fixture } from "../tests/helpers/project-workspace.mjs";
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const p95 = (values) =>
  [...values].sort((a, b) => a - b)[
    Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)
  ];
const round = (n) => Math.round(n * 100) / 100;
const samples = async (fn, n = 15) => {
  const ms = [];
  let result;
  for (let i = 0; i < n; i++) {
    const before = performance.now();
    result = await fn();
    ms.push(performance.now() - before);
  }
  return { result, medianMs: round(median(ms)), p95Ms: round(p95(ms)) };
};
const report = {
  format: "building-schmidt-collection-baseline",
  runtime: process.version,
  storage: "in-process SQLite D1 test adapter; no network",
  collections: [],
};
for (const count of [100, 1000, 5000]) {
  const db = new TestD1();
  try {
    await initializeWorkshop(db);
    db.sqlite.exec("BEGIN");
    const now = "2026-11-28T12:00:00.000Z";
    db.sqlite
      .prepare("INSERT INTO workshop_categories(id,name) VALUES(?,?)")
      .run("bench-category", "Synthetic benchmark");
    const insertFamily = db.sqlite.prepare(
      "INSERT INTO workshop_families(id,category_id,name) VALUES(?,?,?)",
    );
    const families = Math.ceil(count / 20);
    for (let i = 0; i < families; i++)
      insertFamily.run("bench-family-" + i, "bench-category", "Family " + i);
    const product = db.sqlite.prepare(
      "INSERT INTO workshop_products(id,family_id,name,field_values,supplier_links,notes) VALUES(?,?,?,?,?,?)",
    );
    const lesson = db.sqlite.prepare(
      "INSERT INTO lessons(id,happened,steps,resolution,quality,search_text,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
    );
    const photo = db.sqlite.prepare(
      "INSERT INTO lesson_photos(id,bit_id,title,r2_key,media_type,size,sha256,created_at) VALUES(?,?,?,?,?,?,?,?)",
    );
    for (let i = 0; i < count; i++) {
      product.run(
        "bench-product-" + i,
        "bench-family-" + Math.floor(i / 20),
        "Component " + i,
        JSON.stringify({
          voltage: "24 V",
          current: "2 A",
          length: "30 mm",
          notes: "Reference data ".repeat(15),
        }),
        JSON.stringify([
          { url: "https://example.test/item/" + i, name: "Synthetic vendor" },
        ]),
        "Catalog notes ".repeat(12),
      );
      const steps = Array.from({ length: 4 }, (_, j) => ({
        id: crypto.randomUUID(),
        question: "What happened?",
        hypothesis: "Synthetic measurement",
        result: "Measurement and interpretation. ".repeat(12),
        photos:
          j === 0 ? ["bench-photo-" + i + "-0", "bench-photo-" + i + "-1"] : [],
      }));
      lesson.run(
        "bench-lesson-" + i,
        "Lesson " + i,
        JSON.stringify(steps),
        "Recorded conclusion",
        "yes",
        "lesson " + i + " measurement",
        now,
        now,
      );
      for (let j = 0; j < 2; j++)
        photo.run(
          "bench-photo-" + i + "-" + j,
          "bench-lesson-" + i,
          "Synthetic photo",
          "bench/" + i + "/" + j + ".jpg",
          "image/jpeg",
          2000000,
          "0".repeat(64),
          now,
        );
    }
    db.sqlite.exec("COMMIT");
    for (const [name, fn] of [
      ["Workshop", () => workshopSnapshot(db)],
      ["Lessons Learned", () => lessonsSnapshot(db)],
    ]) {
      const firstStart = performance.now(),
        first = await fn(),
        firstReadMs = performance.now() - firstStart;
      const read = await samples(fn);
      const encode = await samples(() => JSON.stringify(read.result));
      const json = encode.result;
      const parse = await samples(() => JSON.parse(json));
      let search = null;
      if (name === "Lessons Learned") {
        const result = await samples(() => ({
          index: titleIndex(parse.result.bits),
          filtered: filterBits(parse.result.bits, {
            search: "measurement",
            quality: "",
          }),
        }));
        search = { medianMs: result.medianMs, p95Ms: result.p95Ms };
      }
      report.collections.push({
        name,
        items: count,
        photosMetadata: name === "Lessons Learned" ? count * 2 : 0,
        firstReadMs: round(firstReadMs),
        repeatRead: { medianMs: read.medianMs, p95Ms: read.p95Ms },
        encode: { medianMs: encode.medianMs, p95Ms: encode.p95Ms },
        parse: { medianMs: parse.medianMs, p95Ms: parse.p95Ms },
        jsonBytes: Buffer.byteLength(json),
        gzipBytes: gzipSync(json).length,
        searchAndTitleIndex: search,
      });
    }
  } finally {
    db.close();
  }
}
const f = await fixture();
try {
  let start = performance.now();
  let result = await f.call("/items/" + f.itemId + "/steps", "POST", {
    title: "First",
  });
  const first = result.result.stepId;
  result = await f.call("/items/" + f.itemId + "/steps", "POST", {
    title: "Second",
  });
  const second = result.result.stepId;
  const reorder = await samples(async () => {
    const state = await f.call("/state");
    const current = state.result.steps
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((x) => x.id);
    const reply = await f.call(
      "/items/" + f.itemId + "/steps/reorder",
      "POST",
      { ids: current[0] === first ? [second, first] : [first, second] },
    );
    if (reply.status !== 200) throw Error("Reorder failed");
    return f.call("/state");
  }, 30);
  report.reorderAndRefresh = {
    medianMs: reorder.medianMs,
    p95Ms: reorder.p95Ms,
    networkIncluded: false,
    iterations: 30,
  };
} finally {
  f.db.close();
}
console.log(JSON.stringify(report, null, 2));
