// A configurable number identifies a sales recipe. The exact components
// belong to a particular offer, never to a mutable, shared assembly BOM.
export function salesStockIds(lines) {
  return [
    ...new Set(
      lines
        .flatMap((line) =>
          line.kind === "configured"
            ? line.configuration.parts.map((p) => p.stockId)
            : [line.stockId],
        )
        .filter(Boolean),
    ),
  ];
}

export function componentCost(state, configuration) {
  return (
    configuration.parts.reduce((sum, p) => {
      const item = state.items.find((i) => i.id === p.stockId);
      return sum + p.quantity * (item?.unitCents ?? 0);
    }, 0) / 100
  );
}

// Store the revision that was actually estimated. Live quantities and
// receipts can change after acceptance, but a different design needs review.
export function checkedBuild(build, trees) {
  const parts = build.parts.map((part) => {
    const t = trees.get(part.stockId);
    if (!t || t.unit !== part.unit)
      throw Error("Check the configured components and their stock units.");
    return {
      ...part,
      sku: t.sku || part.sku || "",
      name: t.name || part.name,
      partRevision: String(t.partRevision || ""),
      releaseId: t.releaseId || "",
    };
  });
  return { ...build, parts };
}

export function sameComponents(saved, current) {
  return (
    saved.parts.length === current.parts.length &&
    saved.parts.every((part, i) =>
      [
        "stockId",
        "quantity",
        "unit",
        "name",
        "sku",
        "partRevision",
        "releaseId",
      ].every((k) => part[k] === current.parts[i][k]),
    )
  );
}

export function configuredDescription(build) {
  return [
    build.name,
    ...build.parts.map((p) =>
      [
        p.quantity +
          " × " +
          [p.sku, p.name !== p.sku && p.name].filter(Boolean).join(" "),
        p.partRevision && "(Rev " + p.partRevision + ")",
      ]
        .filter(Boolean)
        .join(" "),
    ),
  ].join(" · ");
}

export function salesTree(line, trees) {
  if (line.kind !== "configured") return trees.get(line.stockId);
  const c = checkedBuild(line.configuration, trees);
  // Only actual stock nodes are shared across lines. Two systems sold
  // under one number may use entirely different machines and computers.
  return {
    key: "offer:" + line.lineNo,
    configured: true,
    sku: c.number,
    name: configuredDescription(c),
    unit: "pcs",
    partRevision: String(c.revision),
    configuration: c,
    available: 0,
    assembly: true,
    operations: [finalOperation(c, line.quantity)],
    children: c.parts.map((p) => ({
      item: trees.get(p.stockId),
      per: p.quantity,
    })),
  };
}

export function finalOperation(c, quantity) {
  const batches = Math.ceil(quantity / (c.batch || 1));
  const timing = { p1Fee: 0, p2Fee: 0 };
  for (const k of ["standard", "p1", "p2", "filler"])
    timing[k] = batches * (c.days[k] ?? c.days.standard);
  return {
    index: 1,
    title:
      (c.kind === "Kit" ? "Pack and inspect" : "Integration and test") +
      " · " +
      batches +
      (batches === 1 ? " batch" : " batches"),
    timing,
  };
}
