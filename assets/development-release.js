// Create standalone definitions first, then place them under a new parent.
// The server-issued draft versions double as stable operation IDs. A network
// retry replays the same receipts instead of creating duplicate parts.
export async function publishDesign(space, library, request) {
  const [assembly, ...items] = space.items;

  const previous = space.releases.flatMap((r) => r.parts);
  function reference(x) {
    const id = x.ref || previous.find((a) => a.version === x.version)?.partId;
    if (!id) return null;
    const row = library.find((v) => v.partId === id && !v.archived);
    if (!row)
      throw Error(x.name + " is no longer available. Review the design first.");
    return row;
  }
  const resolved = space.items.map(reference);
  if (resolved[0]) return resolved;
  async function create(x) {
    const specs = [];
    if (x.material)
      specs.push({
        field_id: "material",
        label: "Material",
        value: x.material,
      });
    if (x.notes)
      specs.push({
        field_id: "prototype_notes",
        label: "Development instructions",
        value: x.notes,
      });
    return request("/library", {
      operationId: x.version,
      expectedRevision: null,
      assignNumber: !x.details,
      ...(x.details && { developmentRelease: true }),
      ...(x.workshop && { workshop: x.workshop }),
      confirmDuplicateName: true,
      details: {
        name: x.name,
        kind: "part",
        source: "custom",
        ...x.details,
        fields: {
          ...(x.details?.fields ?? { supply: "made" }),
          ...(specs.length ? { specs } : {}),
        },
      },
    });
  }
  for (let i = 1; i < resolved.length; i++)
    resolved[i] ??= await create(space.items[i]);
  const parent = await create(assembly);
  resolved[0] = parent;
  let expectedRevision = parent.revision;
  for (const [index, x] of items.entries()) {
    const child = resolved[index + 1];
    // A distinct, reproducible command for each component in this exact revision.
    const operationId =
      assembly.version.slice(0, -5) +
      "ad" +
      index.toString(16).padStart(3, "0");
    const result = await request(
      "/projects/" + parent.projectId + "/library-items",
      {
        expectedRevision,
        operationId,
        sourceProjectId: child.projectId,
        sourceItemId: child.itemId,
        sourceOccurrenceId: child.occurrenceId,
        parentId: parent.occurrenceId,
        autoAssembly: true,
        build: { quantity: x.qty, unit: "pcs" },
      },
    );
    expectedRevision = result.revision;
  }
  const result = await request("/library");
  return resolved.map((x) => {
    const part = result.items.find(
      (y) => y.projectId === x.projectId && y.itemId === x.itemId,
    );
    if (!part?.partId)
      throw Error("Refresh the library to verify this release.");
    return part;
  });
}
