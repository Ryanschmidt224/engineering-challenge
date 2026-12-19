// Filter the same in-memory snapshot used by Workshop. No writes or network calls.
export function workshopCatalog(
  snapshot,
  { category = "", family = "", q = "", product = "", libraryItems = [] } = {},
) {
  const categories = snapshot.categories.filter((row) => !row.archived),
    scope = new Set(category ? [category] : []);
  for (let size = -1; size !== scope.size;) {
    size = scope.size;
    for (const row of categories)
      if (scope.has(row.parent_id)) scope.add(row.id);
  }
  // Match by both source IDs. Project copies and restores can have the same
  // item ID. Names and manufacturer codes are not unique.
  const originals = new Map(
    libraryItems
      .filter(
        (item) =>
          item.kind === "part" &&
          !item.is_assembly &&
          !item.archived &&
          item.occurrenceId,
      )
      .map((item) => [item.projectId + "/" + item.itemId, item]),
  );
  const query = q.trim().toLowerCase(),
    activeProducts = snapshot.products
      .filter(
        (row) => !row.archived && row.listed !== 0 && row.listed !== false,
      )
      .map((row) => {
        if (!row.library_project_id || !row.library_item_id) return row;
        const original = originals.get(
          row.library_project_id + "/" + row.library_item_id,
        );
        return { ...row, original };
      });
  const matches = (row, f) =>
    [
      f.name,
      f.description,
      row.name,
      row.original?.part_number,
      row.original?.name,
      row.manufacturer,
      row.mpn,
      ...Object.values(row.field_values || {}),
    ]
      .join(" ")
      .toLowerCase()
      .includes(query);
  const families = snapshot.families
    .filter(
      (f) =>
        !f.archived &&
        (!family || family === f.id) &&
        (!category || scope.has(f.category_id)),
    )
    .filter(
      (f) =>
        !query ||
        [f.name, f.description].join(" ").toLowerCase().includes(query) ||
        activeProducts.some((row) => row.family_id === f.id && matches(row, f)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const byId = new Map(families.map((f) => [f.id, f]));
  return {
    categories,
    families,
    products: activeProducts
      .filter(
        (row) =>
          byId.has(row.family_id) &&
          (!product || row.id === product) &&
          matches(row, byId.get(row.family_id)),
      )
      .sort((a, b) => a.name.localeCompare(b.name)),
    fields: family
      ? snapshot.fields.filter((row) => row.family_id === family)
      : [],
    more: false,
  };
}
