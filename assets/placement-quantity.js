// Add the decimal values the user entered. BOM quantities can have finer
// precision than inventory, so do not assume a fixed number of decimal places.
function decimal(value) {
  const [mantissa, exponent] = value.toExponential().split("e");
  const digits = mantissa.replace(".", "");
  return {
    digits: BigInt(digits),
    scale: Number(exponent) - digits.length + 1,
  };
}

export function increasedQuantity(current, increaseBy) {
  if (
    !Number.isFinite(current) ||
    current < 0 ||
    !Number.isFinite(increaseBy) ||
    increaseBy <= 0
  )
    throw Error("Enter a quantity to add greater than zero.");
  const a = decimal(current),
    b = decimal(increaseBy);
  const scale = Math.min(a.scale, b.scale);
  const aligned = (value) => value.digits * 10n ** BigInt(value.scale - scale);
  const sum = aligned(a) + aligned(b);
  const result = Number(sum + "e" + scale);
  if (
    !Number.isFinite(result) ||
    result <= current ||
    aligned(decimal(result)) !== sum
  )
    throw Error("The new quantity is too large or too precise to save.");
  return result;
}
