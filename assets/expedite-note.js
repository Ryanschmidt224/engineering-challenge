// Compare the whole delivery path. Buying speed on a shorter parallel
// operation does not necessarily move the customer's ready date.
export function rushWarning(standard, option) {
  if (
    !standard ||
    !option ||
    !["p1", "p2"].includes(option.priority) ||
    option.unpriced ||
    standard.unpriced ||
    !option.date ||
    !standard.date ||
    option.date < standard.date ||
    option.fees <= standard.fees
  )
    return "";
  const extra = (option.fees - standard.fees).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
  return extra + " extra cost · No time saved over Standard";
}
