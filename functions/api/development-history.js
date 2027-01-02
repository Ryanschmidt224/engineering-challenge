// Dev numbers identify attempts. X numbers follow the physical definition,
// not its quantity on a particular BOM, nor the attempt it was used in.
export function guard(ok, message, status = 400) {
  if (!ok) throw Object.assign(Error(message), { status });
}
export function clean(value = "", limit = 180, required = false) {
  guard(
    typeof value === "string" &&
      value.length <= limit &&
      !value.includes("\0") &&
      (!required || value.trim()),
    "Check the development name and field lengths.",
  );
  return value.trim();
}
export function referenced(w) {
  return [
    ...w.items,
    ...(w.earlier || []),
    ...(w.history || []).flatMap((h) => h.items),
    ...w.jobs.flatMap((j) => [j.item, ...j.components]),
  ];
}
export function remember(w, p) {
  if (
    !p.root &&
    !p.ref &&
    p.details &&
    !w.earlier?.some((x) => x.version === p.version)
  )
    (w.earlier ??= []).push(structuredClone(p));
}
export function nextX(w, p) {
  return (
    Math.max(
      p.devRevision || 1,
      ...referenced(w)
        .filter(
          (x) =>
            x.id === p.id && x.details?.part_number === p.details.part_number,
        )
        .map((x) => x.devRevision || 1),
    ) + 1
  );
}
export function keepNumbers(w) {
  // A number in an abandoned attempt or build can be restored years later.
  // Only the active version is ever eligible to claim it for publication.
  const held = new Set(
    referenced(w)
      .map((p) => p.details?.part_number)
      .filter(Boolean),
  );
  for (const p of w.items) held.delete(p.details?.part_number);
  for (const r of w.releases) for (const p of r.parts) held.delete(p.number);
  w.held = [...held];
}
export function newCollection(data, cmd, people) {
  const ownerId = clean(cmd.ownerId, 64);
  const number = clean(cmd.number, 16).toUpperCase();
  guard(
    !ownerId || people.some((p) => p.id === ownerId),
    "Choose an active owner or leave the collection unassigned.",
  );
  guard(
    !number || /^[A-Z0-9][A-Z0-9._-]*$/.test(number),
    "Enter a valid collection number.",
  );
  guard(
    !number ||
      (!data.spaces.some((space) => space.number === number) &&
        !data.archives?.some((a) => a.space.number === number)),
    "This development collection number is in use.",
    409,
  );
  const name = clean(cmd.name, 100, true);
  const w = {
    id: crypto.randomUUID(),
    collection: true,
    dev: 1,
    name,
    ...(number && { number }),
    ...(ownerId && { ownerId }),
    items: [],
    jobs: [],
    releases: [],
  };
  data.spaces.unshift(w);
  return w;
}
export const validPrefix = (value) =>
  typeof value === "string" && /^(?:[A-Z]{1,6}|Dev[A-Z]{2,3})$/.test(value);
export function reserve(data, w, cmd) {
  const { names, refs = [], cad, assemblyCount = 0 } = cmd;
  guard(
    Array.isArray(names) &&
      Array.isArray(refs) &&
      (cmd.action === "collection" || names.length + refs.length > 0) &&
      w.items.length + names.length + refs.length <= (w.collection ? 500 : 501),
    "Use up to 500 parts and assemblies per design.",
  );
  guard(
    Number.isInteger(assemblyCount) &&
      assemblyCount >= 0 &&
      assemblyCount <= names.length &&
      (cmd.count === undefined || cmd.count === names.length),
    "Check the number of assemblies and parts.",
  );
  guard(
    cad === undefined ||
      (Array.isArray(cad) &&
        cad.length === names.length &&
        cad.every((b) => typeof b === "boolean")),
    "Check the SOLIDWORKS file selections.",
  );
  if (!names.length) {
    guard(
      !cmd.numbers || (Array.isArray(cmd.numbers) && !cmd.numbers.length),
      "Preview the numbers again.",
      409,
    );
    if (validPrefix(cmd.prefix)) w.prefix = cmd.prefix;
  }
  const seen = new Set(w.items.map((p) => p.ref).filter(Boolean));
  for (const ref of refs) {
    guard(
      typeof ref === "string" && /^[a-f0-9]{32}$/.test(ref) && !seen.has(ref),
      "Choose distinct existing parts.",
    );
    seen.add(ref);
  }
  // The rows describe independent definitions. An assembly in a collection
  // never becomes a design root that owns every other member.
  for (const [i, raw] of [...names, ...refs].entries()) {
    const ref = i >= names.length ? raw : "";
    const name = ref ? "" : clean(raw, 100);
    w.items.push({
      id: "D-" + String(++data.number).padStart(4, "0"),
      version: crypto.randomUUID(),
      name,
      qty: 1,
      material: "",
      notes: "",
      ref,
      root: false,
      ...(!ref && {
        reserved: !name,
        assembly: i < assemblyCount,
        cad: Boolean(name && cad?.[i]),
        allocate: true,
      }),
    });
  }
}
export function restart(data, w, cmd) {
  const dev = w.dev || 1;
  const notes = {};
  for (const key of ["reason", "worked", "failed", "test", "links"])
    notes[key] = clean(cmd.notes?.[key], 1200);
  const prior = {
    dev,
    concept: w.concept || "",
    closed: new Date().toISOString(),
    notes,
    items: structuredClone(w.items),
    jobs: [],
    released: w.releases.flatMap((r) => r.parts.map((p) => p.version)),
  };
  for (const j of w.jobs) {
    if ((j.dev || 1) !== dev) continue;
    if (j.status !== "Completed") {
      const decision = cmd.jobs?.[j.id] || "Review";
      guard(
        ["Review", "Continue", "Stop"].includes(decision),
        "Choose a prototype order action.",
      );
      j.disposition = decision;
      if (decision === "Stop") j.status = "On hold";
    }
    prior.jobs.push({
      id: j.id,
      number: j.item.details?.part_number || j.item.id,
      x: j.item.devRevision,
      operation: j.operation,
      qty: j.qty,
      status: j.status,
      result: j.result,
      disposition: j.disposition,
    });
  }
  const sources = new Map(
    [
      ...w.items,
      ...(w.earlier || []),
      ...(w.history || []).flatMap((h) => h.items),
    ]
      .filter((p) => !p.root && (p.details || p.ref))
      .map((p) => [p.version, p]),
  );
  const used = new Set(),
    parts = [];
  guard(
    Array.isArray(cmd.rows) && cmd.rows.length <= 500,
    "Choose up to 500 parts.",
  );
  for (const row of cmd.rows) {
    const p = sources.get(row?.version);
    guard(
      p && !used.has(p.id) && ["reuse", "revise", "copy"].includes(row.action),
      "Choose one saved revision for each part.",
    );
    used.add(p.id);
    guard(
      Number.isSafeInteger(row.qty) && row.qty > 0 && row.qty <= 9999,
      "Enter a whole quantity between 1 and 9999.",
    );
    const next = { ...structuredClone(p), qty: row.qty };
    delete next.pending;
    delete next.published;
    if (row.action === "copy") {
      guard(!p.ref, "Use the original reference or leave it behind.");
      const name = clean(row.name ?? p.name, 100);
      Object.assign(next, {
        name,
        reserved: !name,
        setup: p.details,
        cad: false,
        allocate: true,
        id: "D-" + String(++data.number).padStart(4, "0"),
        version: crypto.randomUUID(),
        copiedFrom: p.details.part_number + "-Dev X" + p.devRevision,
      });
      delete next.details;
      delete next.workshop;
    } else {
      const published = w.releases
        .flatMap((r) => r.parts)
        .find((x) => x.number && x.number === p.details?.part_number);
      guard(
        !published || published.version === p.version,
        "This number has been released. Copy the earlier revision to a new number.",
      );
      guard(
        row.action !== "revise" || (!p.ref && !published),
        "Copy a released part before revising it.",
      );
      if (row.action === "revise") next.pending = true;
    }
    parts.push(next);
  }
  const components = w.items.filter((p) => !p.root);
  const changed =
    parts.length !== components.length ||
    parts.some(
      (p, i) =>
        p.version !== components[i].version || p.qty !== components[i].qty,
    );
  (w.history ??= []).push(prior);
  w.items = [...w.items.filter((p) => p.root), ...parts];
  w.concept = clean(cmd.concept, 180);
  w.dev = dev + 1;
  return changed;
}
