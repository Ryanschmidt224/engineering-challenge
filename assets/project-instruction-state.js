// Per-project/part presentation state, retained through confirmed refreshes.
const workspaces = new Map();
export function instructionWorkspaceState(projectId, itemId) {
  const key = projectId + ":" + itemId;
  if (!workspaces.has(key))
    workspaces.set(key, {
      open: true,
      selected: null,
      scrollTop: 0,
      listScrollTop: 0,
      pendingStep: null,
    });
  return workspaces.get(key);
}
export function focusCreatedInstruction(projectId, itemId, stepId) {
  const state = instructionWorkspaceState(projectId, itemId);
  state.open = true;
  state.selected = stepId;
  state.pendingStep = stepId;
}
