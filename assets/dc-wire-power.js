import {
  awgDiameterMm,
  wireMaterials,
  wireProperties,
} from "./wire-resistance.js";

const copper = wireMaterials.find((material) => material.id === "cu");

export function dcWirePower({
  gauge,
  volts,
  amps,
  oneWayM,
  dropPercent,
  ratedAmps = null,
  tempC = 20,
}) {
  if (
    ![volts, amps, oneWayM, dropPercent].every(Number.isFinite) ||
    volts <= 0 ||
    amps < 0 ||
    oneWayM <= 0 ||
    dropPercent <= 0 ||
    dropPercent > 50 ||
    (ratedAmps !== null && (!Number.isFinite(ratedAmps) || ratedAmps <= 0))
  )
    throw new RangeError(
      "Enter positive voltage and length, a nonnegative load, and a drop target greater than 0% and no more than 50%.",
    );
  const { ohmPerM } = wireProperties({
    rho20: copper.rho,
    alpha: copper.alpha,
    tempC,
    diameterMm: awgDiameterMm(gauge),
  });
  const resistance = 2 * oneWayM * ohmPerM,
    dropV = amps * resistance,
    lossW = amps * dropV,
    loadV = volts - dropV,
    dropLimitV = (volts * dropPercent) / 100,
    dropLimitA = dropLimitV / resistance,
    dropLimitW = (volts - dropLimitV) * dropLimitA,
    limitA = ratedAmps === null ? null : Math.min(ratedAmps, dropLimitA),
    limitW = limitA === null ? null : (volts - limitA * resistance) * limitA;
  if (
    resistance <= 0 ||
    ![
      resistance,
      volts * amps,
      dropV,
      lossW,
      dropLimitA,
      dropLimitW,
      limitW ?? 0,
    ].every(Number.isFinite)
  )
    throw new RangeError("These values are outside the calculator’s range.");
  return {
    dropV,
    lossW,
    loadV,
    dropLimitA,
    dropLimitW,
    limitA,
    limitW,
    withinDrop: dropV <= dropLimitV,
    withinRating: ratedAmps === null ? null : amps <= ratedAmps,
  };
}
