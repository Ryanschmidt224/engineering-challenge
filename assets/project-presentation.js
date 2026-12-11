// Screen wording only; persisted record types and item fields stay unchanged.
export const recordLabels=Object.freeze({test:"Tests / Measurements",problem:"Failures",note:"Notes",change_note:"Change notes"});
export const containerName=item=>item.short_name||item.name;
export const partNumberSeparator=" - ";
export const partLabel=(item,name=containerName(item))=>[item.part_number,name].filter(Boolean).join(partNumberSeparator);

// Translate only generated CAD-file event headings; persisted evidence is unchanged.
export const cadFileLabel=value=>typeof value==="string"?value.replace(/^Engineering files?\b/,match=>match.endsWith("files")?"CAD files":"CAD file"):value;

export function revisionLetter(level) {
 if (!Number.isSafeInteger(level) || level < 1) return "";
 let label = "";
 for (; level > 0; level = Math.floor((level - 1) / 26))
  label = String.fromCharCode(65 + (level - 1) % 26) + label;
 return label;
}

export function revisionEventTitle(event) {
 const title = event.display_title || event.title;
 if (event.type !== "revision") return title;
 const savedLevel = /^Revision ([1-9]\d*)$/i.exec(title || "");
 const label = revisionLetter(event.payload?.level) || revisionLetter(Number(savedLevel?.[1]));
 return label ? "Revision " + label : title;
}

export function revisionSearchLevel(query) {
 const letters = /^revision ([a-z]+)$/i.exec(query)?.[1];
 if (!letters) return null;
 let level = 0;
 for (const letter of letters.toUpperCase())
  level = level * 26 + letter.charCodeAt(0) - 64;
 return Number.isSafeInteger(level) ? level : null;
}
