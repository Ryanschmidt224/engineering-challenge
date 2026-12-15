import { money } from "./cost-model.js";

// Match the server's four-place quantities and round each line once in cents.
// A blank draft price is unknown. A line explicitly priced at zero is free.
export function lineAmount({ quantity, unitCents }) {
  if (!(quantity > 0 && quantity <= 1e9) || !Number.isSafeInteger(unitCents))
    return null;
  const units = BigInt(Math.round(quantity * 10000));
  return Number((units * BigInt(unitCents) + 5000n) / 10000n);
}

export function orderAmount(lines) {
  let total = 0;
  for (const line of lines) {
    const amount = lineAmount(line);
    if (amount === null) return null;
    total += amount;
  }
  return lines.length ? total : null;
}

export function usd(cents) {
  if (cents === null) return "Price needed";
  return Number.isSafeInteger(cents) ? money(cents / 100) : "Amount too large";
}
