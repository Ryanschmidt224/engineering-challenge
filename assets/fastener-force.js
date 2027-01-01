// Inches, lbf and ksi. The nut factor includes thread geometry and both friction interfaces.
export function clampForce(torque, diameter, k) {
  if (![torque, diameter, k].every(Number.isFinite) || torque < 0 || diameter <= 0 || k <= 0)
    throw Error("Use nonnegative torque and a positive diameter and nut factor.");
  const load = torque / (diameter * k);
  if (!Number.isFinite(load)) throw Error("Check torque and nut factor.");
  return load;
}

// Lamé plane stress, solid pin and free circular hub. Use the unloaded bore as the common diameter.
// https://www.roymech.co.uk/Useful_Tables/Mechanics/Cylinders.html
export function dowelFit({ pin, bore, od, length, mu, ep, eh, vp, vh, yp, yh, gall }) {
  if (![pin, bore, od, length, ep, eh, yp, yh].every(x => Number.isFinite(x) && x > 0))
    throw Error("Enter positive dimensions, elastic moduli and yield strengths.");
  if (od <= bore) throw Error("Hub OD must be larger than the bore.");
  if (![vp, vh].every(x => x >= 0 && x < 0.5) || !Number.isFinite(mu) || mu < 0)
    throw Error("Use Poisson ratios from 0 to below 0.5 and nonnegative friction.");
  if (gall != null && !(Number.isFinite(gall) && gall > 0))
    throw Error("Enter a positive test pressure or leave it blank.");
  const fit = pin - bore, ratio = (bore / od) ** 2;
  const hoop = (1 + ratio) / (1 - ratio);
  // Diametral compliance in in/ksi. Moduli are entered in Msi.
  const shaft = bore * (1 - vp) / (1000 * ep), hub = bore * (hoop + vh) / (1000 * eh);
  const compliance = shaft + hub, p = Math.max(0, fit) / compliance;
  // Bore principal stresses are hoop*p, -p and 0. In the pin they are -p, -p and 0.
  const vm = Math.sqrt(hoop ** 2 + hoop + 1), limit = Math.min(yp, yh / vm);
  const yielded = p >= limit * (1 - 1e-12), area = Math.PI * bore * length;
  if (!(compliance > 0) || ![p, area, limit, compliance, mu * p * area * 1000, (gall ?? 0) * compliance].every(Number.isFinite))
    throw Error("Check the input magnitudes.");
  return { fit, p, limit, yielded, first: limit === yp ? "Pin" : "Hub",
    yieldFit: limit * compliance, stress: vm * p, area,
    compression: p * shaft, expansion: p * hub, pull: yielded ? null : mu * p * area * 1000,
    gallFit: gall && gall < limit ? gall * compliance : null };
}

// Eklind short series, long leg in hand. Dimensions vary by key series and brand.
// https://www.eklindtool.com/assets/2019eklindcatalog.pdf#page=17
// Standard socket head cap screw drives: https://www.wihatools.com/pages/hex-info
const keys = new Map([
  [.112, ["3/32", 2]], [.138, ["7/64", 2.12]], [.164, ["9/64", 2.38]],
  [.19, ["5/32", 2.5]], [.216, ["5/32", 2.5]], [.25, ["3/16", 2.75]],
  [.3125, ["1/4", 3.25]], [.375, ["5/16", 3.75]], [.4375, ["3/8", 4.25]], [.5, ["3/8", 4.25]],
]);

export function hexKey(diameter) {
  const [tip, length] = keys.get(diameter);
  // The effective moment arm ends at the center of the grip, usually inside the tip.
  return { tip, length, grip: Number((length * .8).toFixed(3)) };
}

export function handTorque(grip, force) {
  if (![grip, force, grip * force].every(x => Number.isFinite(x) && x > 0)) return null;
  return Number((grip * force).toPrecision(12));
}
