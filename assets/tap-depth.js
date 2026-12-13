export const threadPercent = { plastic: 75, aluminum: 60, stainless: 55 };

export function pilotEstimate(row, forming, material) {
  if (forming && material === "plastic") return null;
  return (
    row.diameter -
    (forming ? 0.0068 : 0.01299) * threadPercent[material] * row.pitch
  );
}

export function roundDepth(row, value) {
  const places = row.unit === "in" ? 4 : 3;
  const scale = 10 ** places;
  return Number.isFinite(value * scale)
    ? (Math.ceil(value * scale - 1e-8) / scale).toFixed(places)
    : "—";
}

export function blindDepths({
  fullThread,
  majorDiameter,
  pitch,
  lead,
  forming,
  pointAngle,
  pilots,
}) {
  const excess = majorDiameter + lead;
  const fullDiameter = fullThread + excess;
  const tapTravel = fullThread + lead + (forming ? 1.5 : 1) * pitch;
  const tipDepths =
    pointAngle >= 1 && pointAngle <= 180
      ? pilots.map(
          (pilot) =>
            fullDiameter +
            (pointAngle === 180
              ? 0
              : pilot / (2 * Math.tan((pointAngle * Math.PI) / 360))),
        )
      : [];
  return { fullThread, fullDiameter, tapTravel, excess, tipDepths };
}
export const tapLeadPitches = { nrt: 2.5, pot: 4, sft: 2.5 };
