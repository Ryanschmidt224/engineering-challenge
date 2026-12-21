import { locationKey, stockLocations } from "../../assets/stock-locations.js";

const scale = 10000;
const units = (quantity) => Math.round(quantity * scale);

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}

function label(value, item) {
  if (
    typeof value !== "string" ||
    /[\x00-\x1f\x7f]/.test(value) ||
    value.trim().length > 180 ||
    (!locationKey(value) && locationKey(item.location))
  )
    fail("Choose a stock location of up to 180 characters.");
  return value.trim();
}

// Work on a private set of bins. The caller publishes it only after the
// movement history and physical stock still agree, to the last 0.0001 unit.
function bins(item, previous) {
  const rows = new Map();
  const primary = locationKey(item.location);
  if (previous?.locations?.length && locationKey(previous.location) !== primary)
    fail(
      "Move the other bins back to the default location before renaming it.",
      409,
    );
  const before = {
    ...previous,
    onHand: previous?.onHand ?? 0,
    location: item.location,
  };
  let total = units(before.onHand);
  for (const row of stockLocations(before)) {
    const key = locationKey(row.location);
    if (rows.has(key) || row.quantity < 0)
      fail("Review the saved stock locations before changing this item.", 409);
    rows.set(key, row);
  }

  function post(location, delta) {
    const key = locationKey(location);
    const row = rows.get(key) || { location, quantity: 0 };
    const next = units(row.quantity) + units(delta);
    if (next < 0)
      fail(
        "Not enough stock at this location. Choose a different bin or transfer stock first.",
        409,
      );
    row.quantity = next / scale;
    total += units(delta);
    if (next || key === primary) rows.set(key, row);
    else rows.delete(key);
    return row;
  }

  function save() {
    if (total !== units(item.onHand))
      fail("The stock movements do not match the quantity on hand.", 409);
    rows.delete(primary);
    if (rows.size) item.locations = Array.from(rows.values());
    else delete item.locations;
  }
  return { post, save };
}

// A transfer is one audit entry, not a receipt and withdrawal. The stock
// balance, purchase quantities and material commitments all stay unchanged.
export function transferStock(state, command, team, now) {
  const item = state.items.find((row) => row.id === command.itemId);
  if (!item || item.archived) fail("Choose an active stock item.", 409);
  const from = label(command.fromLocation, item);
  const to = label(command.toLocation, item);
  if (locationKey(from) === locationKey(to))
    fail("Choose two different stock locations.");
  const { quantity, reason = "" } = command;
  if (
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > 1e9 ||
    units(quantity) / scale !== quantity
  )
    fail(
      "Enter a positive quantity up to 1,000,000,000 with at most four decimal places.",
    );
  if (
    typeof reason !== "string" ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(reason) ||
    reason.trim().length > 500
  )
    fail("Limit the transfer reason to 500 characters.");
  const by = team.actorName?.trim();
  if (!by || by.length > 240 || /[\x00-\x1f\x7f]/.test(by))
    fail("Choose a valid operator.");
  const ledger = bins(item, item);
  const source = ledger.post(from, -quantity);
  const target = ledger.post(to, quantity);
  ledger.save();
  state.movements.push({
    id: crypto.randomUUID(),
    kind: "transfer",
    itemId: item.id,
    delta: 0,
    balance: item.onHand,
    quantity,
    fromLocation: source.location,
    toLocation: target.location,
    fromBalance: source.quantity,
    toBalance: target.quantity,
    reason: reason.trim() || "Stock transfer",
    at: now,
    by,
    orderId: "",
    orderNumber: "",
  });
  return { itemId: item.id };
}

// Only process new movements. Legacy rows may have no shelf information.
// Ordinary receipts, opening quantities and completed production go to the
// default bin unless the operation supplies a specific putaway location.
export function reconcileLocations(state, command, team, now, snapshot) {
  if (command.action === "transferStock") return;
  const ledgers = new Map();
  function ledgerFor(id) {
    if (ledgers.has(id)) return ledgers.get(id);
    const item = state.items.find((row) => row.id === id);
    if (!item) fail("Stock item unavailable. Refresh and try again.", 409);
    const previous = JSON.parse(snapshot.get("items" + id) || "null");
    const entry = { item, ledger: bins(item, previous) };
    ledgers.set(id, entry);
    return entry;
  }
  if (command.action === "saveItem" && command.item?.id)
    ledgerFor(command.item.id.trim());
  for (const movement of state.movements) {
    if (snapshot.has("movements" + movement.id)) continue;
    const { item, ledger } = ledgerFor(movement.itemId);
    const requested =
      command.action === "adjust" ? command.location : movement.location;
    const place =
      requested === undefined ? item.location || "" : label(requested, item);
    const row = ledger.post(place, movement.delta);
    movement.location = row.location;
    movement.locationBalance = row.quantity;
  }
  for (const { ledger } of ledgers.values()) ledger.save();
}
