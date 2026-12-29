import { serialComponents } from "../../assets/serial-pairing.js";
const key = (x) =>
  typeof x === "string" ? x.trim().normalize("NFKC").toLowerCase() : "";
function reject() {
  throw Object.assign(
    Error(
      "Match each finished serial to the components actually issued. Use each component serial once.",
    ),
    { status: 409 },
  );
}
export function capturePairings(job, serials, pairs) {
  const parts = serialComponents(job);
  if (!serials.length || !parts.length) {
    if (pairs != null && (!Array.isArray(pairs) || pairs.length)) reject();
    return {};
  }
  // A single build with no rejects is the only unambiguous automatic match.
  // Entry order is not evidence of which component went into which assembly.
  if (pairs == null && job.quantity === 1 && serials.length === 1)
    pairs = [{ serial: serials[0], inputs: parts }];
  if (!Array.isArray(pairs) || pairs.length !== serials.length) reject();
  const byOutput = new Map(pairs.map((pair) => [key(pair?.serial), pair]));
  const remaining = parts.map(
    (part) => new Map(part.serials.map((s) => [key(s), s])),
  );
  const pairings = serials.map((serial) => {
    const entries = byOutput.get(key(serial))?.inputs;
    if (!Array.isArray(entries) || entries.length !== parts.length) reject();
    const inputs = parts.map(({ index, per }, i) => {
      const selected = entries.find((x) => x?.index === index)?.serials;
      if (!Array.isArray(selected) || selected.length > per) reject();
      // Mixed lots may have genuinely unlabelled pieces. No more can be
      // assigned than were issued, even if the job also had rejects.
      parts[i].loose -= per - selected.length;
      if (parts[i].loose < 0) reject();
      return {
        stockId: job.assembly.components[index].stockId,
        serials: selected.map((s) => {
          const id = key(s),
            original = remaining[i].get(id);
          if (!original || !remaining[i].delete(id)) reject();
          return original;
        }),
      };
    });
    return { serial, inputs };
  });
  return { pairings };
}
