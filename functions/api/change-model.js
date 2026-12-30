// Pure change transitions operate on a copy. The caller supplies the trusted
// identity, directory and source revision, and persists the result atomically.
import { CommandConflict } from "./project-command.js";
import { uuid } from "./project-state.js";

function invalid(message, status = 400) {
  throw Object.assign(Error(message), { status });
}

function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid("Choose a valid change action.");
  return value;
}

function words(value, label, limit = 4000, required = false) {
  if (value == null && !required) return "";
  if (
    typeof value !== "string" ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) ||
    value.length > limit
  )
    invalid("Use up to " + limit + " characters for " + label + ".");
  const result = value.trim();
  if (required && !result) invalid("Enter " + label + ".");
  return result;
}

function list(value, label, max = 50) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max)
    invalid("Choose up to " + max + " " + label + ".");
  return value;
}

function unique(values, label) {
  if (new Set(values).size !== values.length)
    invalid("Choose each " + label + " only once.");
  return values;
}

// An omitted estimate and a deliberate zero carry different meanings.
function estimate(value, label) {
  if (value == null || value === "") return null;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1000000
  )
    invalid("Enter a number from 0 to 1,000,000 for " + label + ".");
  return value;
}

function oneOf(value, values, label) {
  if (!values.includes(value)) invalid("Choose " + label + ".");
  return value;
}

function current(allowed, message) {
  if (!allowed)
    throw new CommandConflict(
      message || "The change moved to another step. Refresh and review it.",
    );
}

function allowed(check, message) {
  if (!check) invalid(message, 403);
}

function fileIds(value) {
  const ids = list(value, "marked images", 20);
  if (!ids.every(uuid)) invalid("Choose saved images from this part.");
  return unique([...ids], "image");
}

function directory(scope) {
  const people = new Map(
    scope.people
      .filter((person) => !person.archived)
      .map((person) => [person.id, person]),
  );
  const operations = new Map(scope.operations.map((op) => [op.id, op]));
  const name = (id) => people.get(id)?.name || "";
  function person(id) {
    if (!people.has(id)) invalid("Choose an active team member.");
    return id;
  }
  function operation(opId, required = false) {
    if (!required && (opId == null || opId === "")) return {};
    const op = operations.get(opId);
    if (!op) invalid("Choose a current operation on this part.");
    return { opId: op.id, operation: op.title };
  }
  function recipients(value, max = 100) {
    return unique(list(value, "recipients", max).map(person), "recipient");
  }
  function flagOwner(opId) {
    const id = operations.get(opId)?.ownerId;
    return people.has(id) ? id : scope.ownerId;
  }
  function reviewer(_change, concern) {
    // Escalate past the person who raised the concern. In a one-person
    // business the administrator can still record an explicit disposition.
    const chain = [scope.ownerId, scope.projectOwnerId, scope.personId];
    return (
      chain.find((id) => id !== concern.personId && people.has(id)) ||
      scope.personId
    );
  }
  return { people, person, name, operation, recipients, flagOwner, reviewer };
}

const active = (change) =>
  ["requested", "details", "accepted"].includes(change.state);

// Only open assignments follow a transfer. Historical names, decisions,
// original recipients and the release evidence remain as recorded.
export function refreshChange(scope, prior) {
  const change = structuredClone(prior);
  if (change.kind !== "change") return change;
  const { people, name, flagOwner, reviewer } = directory(scope);
  // Never strand a decision or required action when a person leaves the
  // directory. Keep the original assignment alongside the handoff. Complete
  // actions, answers and the release event retain their historical actors.
  if (
    ["details", "declined"].includes(change.state) &&
    !people.has(change.requesterId)
  ) {
    change.originalRequesterId ??= change.requesterId;
    change.requesterId = scope.ownerId;
  }
  if (!active(change) && change.state !== "released") return change;
  for (const task of change.actions) {
    if (
      task.done ||
      (change.state === "released" && task.due !== "manufacture")
    )
      continue;
    // originalPersonId records provenance. A later explicit transfer to
    // another active person must survive a refresh after the original leaves.
    if (!people.has(task.personId)) {
      task.originalPersonId ??= task.personId;
      task.originalPersonName ??= task.personName;
      task.personId = scope.ownerId;
      task.personName = name(scope.ownerId);
    }
  }
  if (change.state === "released") return change;
  change.recipients = [
    ...new Set([
      ...(change.selectedRecipients || change.recipients),
      scope.ownerId,
      ...change.actions.map((row) => row.personId),
    ]),
  ];
  for (const concern of change.concerns) {
    if (concern.resolution) continue;
    concern.reviewerId = reviewer(change, concern);
    concern.reviewerName = name(concern.reviewerId);
  }
  for (const flag of change.flags) {
    flag.personId = flagOwner(flag.opId);
    flag.personName = name(flag.personId);
  }
  return change;
}

function initial(scope, body, who) {
  const { at, participantId, changeId } = who;
  if (!uuid(changeId) || body.changeId)
    invalid("Start a new change without a prior change ID.");
  return {
    id: changeId,
    kind: "inquiry",
    state: "open",
    level: scope.release?.level || scope.level,
    releaseId: scope.release?.releaseId || null,
    createdAt: at,
    requesterId: participantId,
    what: "",
    why: "",
    fileIds: [],
    recipients: [],
    questions: [],
    actions: [],
    concerns: [],
    flags: [],
    history: [],
  };
}

function describe(change, body, entry, formal) {
  const what = words(body.what, "what is changing", 4000, true);
  const why = words(body.why, "the reason", 4000, formal);
  const files = fileIds(body.fileIds);
  Object.assign(entry, { what, why, fileIds: files });
  change.what = what;
  change.why = why;
  change.fileIds = [...new Set([...change.fileIds, ...files])];
}

function startInquiry(change, body, entry, team) {
  describe(change, body, entry, false);
  const slot = (personId) => ({
    id: crypto.randomUUID(),
    personId,
    personName: team.name(personId),
    fileIds: [],
    state: "open",
    nextId: personId,
    messages: [],
  });
  // Keep the original prompt and images on the opening event. Each person
  // gets their own reply state, even after a follow-up is sent to someone else.
  if (body.recipients !== undefined || body.question !== undefined) {
    if (body.questions !== undefined)
      invalid("Send one question to all selected recipients.");
    const recipients = team.recipients(body.recipients, 50);
    if (!recipients.length) invalid("Choose at least one recipient.");
    const operation = team.operation(body.opId);
    Object.assign(entry, operation, {
      question: words(body.question, "a question", 4000, true),
      dimensions: words(body.dimensions, "relevant dimensions", 1000),
      recipients,
    });
    change.recipients = [...recipients];
    change.questions = recipients.map((personId) => ({
      ...slot(personId),
      ...operation,
    }));
    return;
  }
  // Older open tabs can still submit individually addressed questions.
  const questions = list(body.questions, "questions");
  if (!questions.length)
    invalid("Choose at least one recipient and enter a question.");
  change.questions = questions.map((value) => {
    const row = record(value);
    return {
      ...slot(team.person(row.personId)),
      ...team.operation(row.opId),
      question: words(row.question, "a question", 4000, true),
      dimensions: words(row.dimensions, "relevant dimensions", 1000),
      fileIds: fileIds(row.fileIds),
    };
  });
  change.recipients = [...new Set(change.questions.map((row) => row.personId))];
  entry.recipients = [...change.recipients];
}

function reply(scope, change, body, entry, team) {
  current(change.state === "open", "Only an open inquiry can receive a reply.");
  const q = change.questions.find((row) => row.id === body.questionId);
  if (!q) invalid("Choose a question from this inquiry.");
  const { participantId, participantName, at } = entry;
  const answer = oneOf(
    body.answer,
    ["none", "changes", "info", "response", "ask"],
    "a reply",
  );
  const message = {
    at,
    participantId,
    participantName,
    answer,
    note: words(
      body.note,
      "a message",
      4000,
      ["info", "ask", "response"].includes(answer),
    ),
    alternative: words(body.alternative, "a proposed alternative", 2000),
  };
  if (answer === "changes")
    Object.assign(message, {
      work: words(body.work, "work needed", 2000),
      duration: estimate(body.duration, "work time"),
      unit: oneOf(
        body.unit ?? "minutes",
        ["minutes", "hours"],
        "minutes or hours",
      ),
      days: estimate(body.days, "additional workdays"),
    });
  if (answer === "response") {
    current(
      q.state === "waiting",
      "This question is no longer waiting for information.",
    );
    allowed(
      q.nextId === participantId,
      "Only the person asked for details can provide them.",
    );
    message.toId = q.personId;
    q.nextId = q.personId;
    q.state = "open";
  } else if (answer === "ask" || answer === "info") {
    if (answer === "info") {
      allowed(
        q.personId === participantId,
        "Only the original recipient can ask for clarification.",
      );
    } else {
      allowed(
        [change.requesterId, q.personId, q.nextId].includes(participantId),
        "Only a participant in this question can ask for a follow-up.",
      );
    }
    const toId = team.person(
      answer === "info" && !body.toId ? change.requesterId : body.toId,
    );
    if (
      ![change.requesterId, scope.ownerId, ...change.recipients].includes(toId)
    )
      invalid("Choose a participant in this inquiry.");
    message.toId = toId;
    q.nextId = toId;
    q.state = answer === "ask" && toId === q.personId ? "open" : "waiting";
  } else {
    allowed(
      q.personId === participantId,
      "Only the original recipient can answer this question.",
    );
    q.nextId = null;
    q.state = "answered";
  }
  if (message.toId) message.toName = team.name(message.toId);
  q.messages.push(message);
  // Keep the full text once on this question, linked to its audited command.
  Object.assign(entry, {
    questionId: q.id,
    answer,
    messageIndex: q.messages.length - 1,
  });
}

function link(scope, value) {
  const { partId, changeId } = record(value);
  if (
    typeof partId !== "string" ||
    !/^[a-f0-9]{32}$/.test(partId) ||
    partId === scope.partId ||
    !uuid(changeId)
  )
    invalid("Choose a change on a different part.");
  return { partId, changeId };
}

function startChange(scope, change, body, entry, team) {
  if (body.action === "convert") {
    current(
      change.kind === "inquiry" && ["open", "closed"].includes(change.state),
      "This inquiry has already been converted.",
    );
    allowed(
      [scope.ownerId, change.requesterId].includes(entry.participantId),
      "Only the requester or part owner can convert this inquiry.",
    );
  } else if (body.linkedFrom != null) {
    change.linkedFrom = link(scope, body.linkedFrom);
  }
  describe(change, body, entry, true);
  change.kind = "change";
  change.state = "requested";
  change.actions = list(body.actions, "actions").map((value) => {
    const row = record(value);
    const personId = team.person(row.personId);
    return {
      id: crypto.randomUUID(),
      personId,
      personName: team.name(personId),
      ...team.operation(row.opId),
      text: words(row.text, "the required action", 4000, true),
      due: oneOf(
        row.due,
        ["release", "manufacture"],
        "when the action is needed",
      ),
      done: false,
    };
  });
  change.selectedRecipients = team.recipients(body.recipients);
  change.recipients = [
    ...new Set([
      ...change.selectedRecipients,
      scope.ownerId,
      ...change.actions.map((row) => row.personId),
    ]),
  ];
  entry.recipients = [...change.recipients];
  entry.ownerId = scope.ownerId;
  entry.ownerName = team.name(scope.ownerId);
}

function decision(scope, change, body, entry) {
  current(
    change.state === "requested",
    "This request is no longer waiting for a decision.",
  );
  allowed(
    entry.participantId === scope.ownerId,
    "Only the current part owner can decide this request.",
  );
  const target = {
    accept: "accepted",
    details: "details",
    decline: "declined",
  };
  change.state = target[body.action];
  entry.note = words(body.note, "a reason", 4000, body.action !== "accept");
  change.reason = entry.note;
}

function resubmit(change, body, entry) {
  current(
    ["details", "declined"].includes(change.state),
    "Only a returned request can be resubmitted.",
  );
  allowed(
    entry.participantId === change.requesterId,
    "Only the requester can resubmit this change.",
  );
  describe(change, body, entry, true);
  entry.note = words(body.note, "a reply");
  if (change.originalRequesterId)
    entry.reassignedFrom = change.originalRequesterId;
  change.state = "requested";
  delete change.reason;
}

function complete(change, body, entry) {
  const row = change.actions.find((row) => row.id === body.actionId);
  if (!row) invalid("Choose an action on this change.");
  current(
    change.state === "accepted" ||
      (change.state === "released" && row.due === "manufacture"),
    "Complete actions on an accepted change.",
  );
  allowed(
    row.personId === entry.participantId,
    "Only the assigned person can complete this action.",
  );
  current(!row.done, "This action is already complete.");
  entry.actionId = row.id;
  if (row.originalPersonId) entry.reassignedFrom = row.originalPersonId;
  entry.note = words(body.note, "a completion note");
  Object.assign(row, {
    done: true,
    completedAt: entry.at,
    completedBy: entry.participantId,
    note: entry.note,
  });
}

function concern(scope, change, body, entry, team) {
  current(active(change), "Raise a concern on an active request.");
  const target = team.operation(body.opId);
  const { participantId, participantName, at } = entry;
  allowed(
    [
      scope.ownerId,
      scope.projectOwnerId,
      ...scope.operations.map((op) => op.ownerId),
      change.requesterId,
      ...change.recipients,
    ].includes(participantId),
    "Only participants in this change can raise a concern.",
  );
  const issue = {
    id: crypto.randomUUID(),
    ...target,
    note: words(body.note, "a concern", 4000, true),
    personId: participantId,
    personName: participantName,
    createdAt: at,
  };
  issue.reviewerId = team.reviewer(change, issue);
  issue.reviewerName = team.name(issue.reviewerId);
  change.concerns.push(issue);
  Object.assign(entry, {
    concernId: issue.id,
    reviewerId: issue.reviewerId,
    reviewerName: issue.reviewerName,
    note: issue.note,
  });
}

function resolve(change, body, entry, team) {
  current(active(change), "This request is no longer active.");
  const issue = change.concerns.find((row) => row.id === body.concernId);
  if (!issue) invalid("Choose a concern on this change.");
  current(!issue.resolution, "This concern has already been reviewed.");
  allowed(
    entry.participantId === issue.reviewerId,
    "Only the designated reviewer can resolve this concern.",
  );
  const resolution = oneOf(
    body.resolution,
    ["adjust", "proceed"],
    "how to address the concern",
  );
  const reason = words(body.note, "a reason for the decision", 4000, true);
  Object.assign(issue, {
    resolution,
    reason,
    resolvedAt: entry.at,
    reviewerName: team.name(entry.participantId),
  });
  Object.assign(entry, { concernId: issue.id, resolution, note: reason });
  if (resolution === "adjust") {
    entry.reopened = [];
    for (const row of change.actions) {
      if (row.due !== "release" || !row.done) continue;
      row.done = false;
      delete row.completedBy;
      delete row.completedAt;
      delete row.note;
      entry.reopened.push(row.id);
    }
  }
}

function flag(scope, change, body, entry, team) {
  current(active(change), "Only an active request can be flagged.");
  allowed(
    entry.participantId === scope.ownerId,
    "Only the part owner can add a manufacturing flag.",
  );
  const target = team.operation(body.opId, true);
  if (body.immediate !== undefined && typeof body.immediate !== "boolean")
    invalid("Choose when to notify the operation owner.");
  const personId = team.flagOwner(target.opId);
  const row = {
    id: crypto.randomUUID(),
    ...target,
    note: words(body.note, "a flag note", 4000, true),
    immediate: body.immediate === true,
    personId,
    personName: team.name(personId),
    authorId: entry.participantId,
    createdAt: entry.at,
  };
  change.flags.push(row);
  Object.assign(entry, {
    flagId: row.id,
    opId: row.opId,
    personId,
    personName: row.personName,
    note: row.note,
    immediate: row.immediate,
  });
}

// The caller verifies links and image ownership, and normalizes any partial
// release checklist against the current item before invoking this function.
export function transition(scope, prior, body, who) {
  record(body);
  const { participantId, actorId, at, changeId } = who;
  const team = directory(scope);
  team.person(participantId);
  const { action } = body;
  const create = ["inquiry", "request", "initiate"].includes(action);
  if (
    create !== !prior ||
    (!create && (body.changeId !== prior.id || changeId !== prior.id))
  )
    invalid("Choose the original change on this part.");
  const change = create
    ? initial(scope, body, who)
    : refreshChange(scope, prior);
  const entry = {
    action,
    actorId,
    participantId,
    participantName: team.name(participantId),
    recordedById: who.recordedById ?? scope.personId,
    recordedByName: team.name(who.recordedById ?? scope.personId),
    at,
  };
  if (action !== "checklist") delete change.checklist;
  switch (action) {
    case "inquiry":
      startInquiry(change, body, entry, team);
      break;
    case "reply":
      reply(scope, change, body, entry, team);
      break;
    case "close":
      current(change.state === "open", "This inquiry is no longer open.");
      allowed(
        participantId === change.requesterId ||
          (!team.people.has(change.requesterId) &&
            participantId === scope.ownerId),
        "Only the requester or their replacement can close this inquiry.",
      );
      entry.note = words(body.note, "a note");
      change.state = "closed";
      break;
    case "request":
    case "initiate":
    case "convert":
      startChange(scope, change, body, entry, team);
      break;
    case "accept":
    case "details":
    case "decline":
      decision(scope, change, body, entry);
      break;
    case "resubmit":
      resubmit(change, body, entry);
      break;
    case "complete":
      complete(change, body, entry);
      break;
    case "concern":
      concern(scope, change, body, entry, team);
      break;
    case "resolve":
      resolve(change, body, entry, team);
      break;
    case "flag":
      flag(scope, change, body, entry, team);
      break;
    case "checklist":
      current(
        change.state === "accepted",
        "Accept the request before saving its release checklist.",
      );
      allowed(
        participantId === scope.ownerId,
        "Only the current part owner can save the release checklist.",
      );
      change.checklist = structuredClone(record(body.checklist));
      break;
    default:
      invalid("Choose a valid change action.");
  }
  const images = new Set([
    ...change.fileIds,
    ...change.questions.flatMap((row) => row.fileIds),
  ]);
  if (images.size > 20) invalid("Keep up to 20 distinct images on one change.");
  change.updatedAt = at;
  change.history.push(entry);
  // Keep room for closing a long exchange, completing actions and issuing
  // the design. New discussion cannot consume this reserve.
  const finishing = [
    "close",
    "accept",
    "decline",
    "checklist",
    "resolve",
    "complete",
  ].includes(action);
  if (
    new TextEncoder().encode(JSON.stringify(change)).length >
    (finishing ? 320000 : 240000)
  )
    invalid(
      finishing
        ? "Shorten the note to finish this step. Begin a second thread for further discussion."
        : "This change has reached its history limit. Record a summary and begin a second thread.",
    );
  return change;
}
