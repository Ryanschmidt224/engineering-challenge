// Disconnected design lab only. No project/API writes or record reclassification.
export const entryTypes = ["Action", "Check / measurement", "Note"];
export function samplePart() {
  const entry = (type, title, text, parentId = null) => ({
    id: crypto.randomUUID(),
    type,
    title,
    text,
    parentId,
    photos: [],
  });
  return {
    steps: [
      {
        id: crypto.randomUUID(),
        section: "Assembly",
        title: "Prepare the trigger board",
        text: "Confirm the board matches the selected USB-C supply. Work with power disconnected.",
        photos: [],
        entries: [
          entry(
            "Action",
            "Inspect the board",
            "Check the terminals and remove loose solder or debris.",
          ),
          entry(
            "Note",
            "Keep the USB socket accessible",
            "Orient the socket toward the opening in the enclosure.",
          ),
        ],
      },
      {
        id: crypto.randomUUID(),
        section: "Assembly",
        title: "Fit and solder the connector",
        text: "Support the board while soldering. Keep the connector square to the board.",
        photos: [],
        entries: [
          entry(
            "Action",
            "Fit the header",
            "Seat the header fully before soldering the first joint.",
          ),
          entry(
            "Check / measurement",
            "Inspect the joints",
            "No bridges, loose pins or cold joints.",
          ),
        ],
      },
      {
        id: crypto.randomUUID(),
        section: "Verification",
        title: "Check before applying power",
        text: "Use the checks below before connecting a load.",
        photos: [],
        entries: [
          entry(
            "Check / measurement",
            "Continuity",
            "Confirm the positive and negative output terminals are not shorted.",
          ),
          entry(
            "Check / measurement",
            "Output voltage",
            "Select 12 V. Verify 12 V ±0.2 V before connecting a load.",
          ),
        ],
      },
      ...Array.from({ length: 3 }, (_, i) => ({
        id: crypto.randomUUID(),
        section: "Verification",
        title: [
          "Fit the enclosure",
          "Check the cable routing",
          "Final inspection",
        ][i],
        text: [
          "Keep the USB socket aligned with the opening.",
          "Keep wires clear of mounting screws and sharp edges.",
          "Confirm the enclosure is secure and the output is labeled.",
        ][i],
        photos: [],
        entries: [],
      })),
    ],
    logs: [
      {
        id: crypto.randomUUID(),
        prototype: "Prototype 2",
        title: "Check voltage drift under load",
        trying:
          "Find out whether the selected board maintains a stable output with the intended load.",
        happened:
          "Measured three boards at idle and under load. One board drifted beyond the target.",
        learned:
          "Board variation matters. Check the actual output on each unit before connecting a load.",
        next: "Add an output-voltage acceptance check to the work instructions.",
        createdAt: "2026-11-28T18:20:00.000Z",
        photos: [],
      },
      {
        id: crypto.randomUUID(),
        prototype: "Prototype 1",
        title: "Connector orientation trial",
        trying:
          "Find an orientation that makes the enclosure easy to assemble.",
        happened: "The first header orientation obstructed the USB socket.",
        learned:
          "The straight header leaves more clearance and makes solder joints easier to inspect.",
        next: "Use the straight header in the next build.",
        createdAt: "2026-11-27T19:00:00.000Z",
        photos: [],
      },
    ],
    history: [],
    legacyReviewed: false,
  };
}
export function moveStep(data, source, target, after = false) {
  const from = data.steps.findIndex((s) => s.id === source),
    to = data.steps.findIndex((s) => s.id === target);
  if (from < 0 || to < 0 || source === target) return false;
  const [step] = data.steps.splice(from, 1);
  step.section = data.steps.find((s) => s.id === target).section;
  data.steps.splice(
    data.steps.findIndex((s) => s.id === target) + (after ? 1 : 0),
    0,
    step,
  );
  return true;
}
export function moveEntry(
  data,
  source,
  targetStep,
  targetEntry = null,
  after = false,
) {
  const owner = data.steps.find((s) => s.entries.some((e) => e.id === source)),
    destination = data.steps.find((s) => s.id === targetStep);
  if (!owner || !destination || source === targetEntry) return false;
  const entry = owner.entries.find((e) => e.id === source),
    children = owner.entries.filter((e) => e.parentId === source);
  const target = destination.entries.find((e) => e.id === targetEntry);
  if (
    target &&
    (target.parentId === source ||
      children.some((e) => e.id === target.parentId))
  )
    return false;
  const parentId = target?.parentId || null;
  if (parentId && children.length) return false;
  owner.entries = owner.entries.filter(
    (e) => e.id !== source && !children.some((c) => c.id === e.id),
  );
  entry.parentId = parentId;
  const at = target
    ? destination.entries.findIndex((e) => e.id === target.id) + (after ? 1 : 0)
    : destination.entries.length;
  destination.entries.splice(at, 0, entry, ...children);
  return true;
}
export function setEntryParent(step, id, parentId) {
  const entry = step.entries.find((e) => e.id === id),
    parent = step.entries.find((e) => e.id === parentId);
  if (!entry) return false;
  if (
    parentId &&
    (!parent ||
      parent.parentId ||
      parent.id === id ||
      step.entries.some((e) => e.parentId === id))
  )
    return false;
  entry.parentId = parentId || null;
  return true;
}
export function instructionDraft(log) {
  return {
    title: log.title,
    text: log.learned || log.next || "",
    sourceLogId: log.id,
  };
}
export function loadPart(storage, key, initial) {
  const raw = storage.getItem(key);
  if (raw) {
    const value = JSON.parse(raw);
    if (value.version !== 1)
      throw Error(
        "This lab data version is not supported. Export it before resetting the lab.",
      );
    return value.part;
  }
  return initial;
}
export function savePart(storage, key, part, reason) {
  const previous = storage.getItem(key);
  const history = [
    ...part.history,
    {
      at: new Date().toISOString(),
      reason,
      snapshot: JSON.stringify({ steps: part.steps, logs: part.logs }),
    },
  ];
  const next = { ...part, history };
  try {
    storage.setItem(key, JSON.stringify({ version: 1, part: next }));
  } catch (error) {
    if (previous && storage.getItem(key) !== previous)
      storage.setItem(key, previous);
    throw Error(
      "The browser could not save this lab change. Export the lab data or reduce image sizes; your editor is still open.",
    );
  }
  part.history = history;
}
