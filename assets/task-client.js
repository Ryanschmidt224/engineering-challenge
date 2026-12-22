async function request(body) {
  const response = await fetch("/api/tasks", {
    credentials: "same-origin",
    cache: "no-store",
    ...(body && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(
      Error(data.error || "Could not load tasks. Try again."),
      { status: response.status },
    );
  return data;
}
export const getTasks = () => request();
export const isOrder = (task) => task.source === "purchase-order";
export function advanceTask(
  task,
  action = task.action,
  receipt,
  operationId = crypto.randomUUID(),
) {
  if (task.source === "development-test")
    return request({
      source: task.source,
      projectId: task.projectId,
      action,
      operationId,
      expectedRevision: task.revision,
      ...(action === "assign" && {
        department: task.department,
        assigneeId: task.assigneeId,
      }),
    });
  if (action === "assign" || action === "claim")
    return request({
      action,
      opId: task.opId,
      expectedRevision: task.revision,
      operationId,
      ...(task.workOrderId
        ? { workOrderId: task.workOrderId }
        : {
            projectId: task.projectId,
            itemId: task.itemId,
            occurrenceId: task.occurrenceId,
          }),
      ...(action === "assign" && {
        department: task.department,
        assigneeId: task.assigneeId,
      }),
    });
  if (task.workOrderId)
    return request({
      action: "advanceWorkOrder",
      transition: action,
      workOrderId: task.workOrderId,
      opId: task.opId,
      expectedRevision: task.revision,
      operationId,
      ...(receipt?.good !== undefined && { good: receipt.good }),
      ...(receipt?.inputs && { inputs: receipt.inputs }),
      ...(receipt?.trace && { trace: receipt.trace }),
    });
  if (task.batchId)
    return request({
      action,
      batchIds:
        action === "draftBatches" && task.batchIds
          ? task.batchIds
          : [task.batchId],
      expectedRevision: task.revision,
      operationId,
    });
  if (isOrder(task))
    return request({
      orderId: task.opId,
      expectedRevision: task.revision,
      operationId,
      action,
      ...(receipt && { lines: receipt.lines, note: receipt.note }),
    });
  return request({
    projectId: task.projectId,
    itemId: task.itemId,
    occurrenceId: task.occurrenceId,
    opId: task.opId,
    expectedRevision: task.revision,
    operationId,
    action,
  });
}
// Scope read markers to this browser and signed-in user. Never cache names,
// project data or credentials. New handoffs receive new notification IDs.
const seenByUser = new Map();
function readMarkers({ userId }) {
  if (!seenByUser.has(userId)) {
    let markers = new Set();
    try {
      markers = new Set(
        JSON.parse(localStorage.getItem("bs.read-tasks." + userId) || "[]"),
      );
    } catch {}
    seenByUser.set(userId, markers);
  }
  return seenByUser.get(userId);
}
export function isNewTask(data, task) {
  return (
    task.bucket === "ready" &&
    !!task.notificationId &&
    !readMarkers(data).has(task.notificationId)
  );
}
export function markTasksRead(data, tasks) {
  const seen = readMarkers(data);
  const active = new Set(data.tasks.map((task) => task.notificationId));
  for (const id of seen) if (!active.has(id)) seen.delete(id);
  for (const task of tasks)
    if (isNewTask(data, task)) seen.add(task.notificationId);
  try {
    localStorage.setItem(
      "bs.read-tasks." + data.userId,
      JSON.stringify([...seen]),
    );
  } catch {}
}
