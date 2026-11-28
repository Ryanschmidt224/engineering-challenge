// Filter the same in-memory snapshot used by Workshop. No writes or network calls.
export function workshopCatalog(
  snapshot,
  { category = "", family = "", q = "", product = "" } = {},
) {
  const categories = snapshot.categories.filter((row) => !row.archived),
    scope = new Set(category ? [category] : []);
  for (let size = -1; size !== scope.size;) {
    size = scope.size;
    for (const row of categories)
      if (scope.has(row.parent_id)) scope.add(row.id);
  }
  const query = q.trim().toLowerCase(),
    activeProducts = snapshot.products.filter((row) => !row.archived);
  const matches = (row, f) =>
    [
      f.name,
      f.description,
      row.name,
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
