import { workInstructions as workspace } from "./instructions/workspace.js?v=instruction-dated-history-20261129";
import { instructionRepository } from "./instructions/repository.js?v=instruction-dated-history-20261129";
export function workInstructions(ctx, item) {
  return workspace(ctx, item, instructionRepository(ctx, item));
}
