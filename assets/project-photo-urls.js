// Stored file IDs are the source of truth. Only the displayed image asks for
// a rendition. Downloads, editing and the full-screen viewer use the original.
export const projectPhotoUrl = (projectId, fileId, size = "original") =>
  "/api/project-engine/projects/" +
  projectId +
  "/files/" +
  fileId +
  "?inline=1" +
  (size === "original" ? "" : "&size=" + size);
