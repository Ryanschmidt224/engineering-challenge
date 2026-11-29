import { workInstructions as workspace } from "./instructions/workspace.js?v=instruction-header-polish-20261129";
import { instructionRepository } from "./instructions/repository.js";
export function workInstructions(ctx, item) {
  return workspace(ctx, item, instructionRepository(ctx, item));
}
