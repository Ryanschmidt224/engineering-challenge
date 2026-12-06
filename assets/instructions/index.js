import { workInstructions as workspace } from "./workspace.js";
import { instructionRepository } from "./repository.js";
export function workInstructions(ctx, item, revealSource) {
  return workspace(ctx, item, instructionRepository(ctx, item), revealSource);
}
