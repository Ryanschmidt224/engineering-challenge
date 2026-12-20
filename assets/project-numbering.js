// The previous "minimum digits" setting only padded numbers. An explicit
// format choice distinguishes an extended series from a padded legacy series.
export function usesExtendedNumbers(project) {
  if (project.digits !== 4) return false;
  if (project.extended === true) return true;
  const overview =
    typeof project.overview === "string"
      ? JSON.parse(project.overview || "{}")
      : project.overview;
  return overview?.extendedNumbering === true;
}

export function customPrefixError(prefix, projects, exceptId = null) {
  const value = String(prefix ?? "")
    .trim()
    .toUpperCase();
  if (!value || value.length > 10 || /[\x00-\x1f\x7f]/.test(value))
    return "Enter a prefix of 1 to 10 characters.";
  if (/^(IT|P\d+)-?$/.test(value))
    return "That prefix is reserved for general items or automatic project numbers.";
  if (
    projects.some(
      (p) => p.id !== exceptId && p.prefix.trim().toUpperCase() === value,
    )
  )
    return "That prefix is already used by another project.";
  return "";
}

// A free-form CAD number is fine. Numeric suffixes belonging to this
// project's series still need to respect its assembly range.
export function checkManualNumber(project, item, parentId) {
  const prefix = project.prefix.toUpperCase();
  const number = item.part_number.toUpperCase();
  if (!prefix || !number.startsWith(prefix)) return;
  const suffix = number.slice(prefix.length);
  if (!/^\d+$/.test(suffix)) return;
  const firstPart = usesExtendedNumbers(project) ? 1000 : 100;
  if (!item.is_assembly && Number(suffix) < firstPart)
    throw Error(
      "This number is reserved for assemblies. Parts start at " +
        firstPart +
        ".",
    );
  if (item.is_assembly && Number(suffix) >= firstPart)
    throw Error("Assembly numbers must be below " + firstPart + ".");
  if (parentId && Number(suffix) === 0)
    throw Error("The main assembly number is reserved for the project root.");
}
