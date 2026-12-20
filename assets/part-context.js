// Older imports may contain a definition without any placement. A neutral
// edit context keeps the existing editor usable without inventing a BOM row.
export function unplacedContext(itemId) {
  return {
    id: null,
    item_id: itemId,
    removed_at: null,
    parent_id: null,
    quantity: 0,
    unit: "pcs",
    build_status: "not_started",
    attention: false,
    attention_note: "",
    hidden: false,
  };
}
