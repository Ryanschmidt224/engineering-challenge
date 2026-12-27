import { expect } from "@playwright/test";

export async function assemblyFixture({ context, baseURL, request }) {
  const { cookie } = await (
    await request.post("/__test__/reset?engine=1")
  ).json();
  const [name, value] = cookie.split("=");
  await context.addCookies([
    { name, value, url: baseURL, httpOnly: true, sameSite: "Strict" },
  ]);
  const project = crypto.randomUUID(),
    base = "/api/project-engine/projects/" + project;
  const state = async () => (await context.request.get(base + "/state")).json();
  async function write(path, data, method = "post") {
    const response = await context.request[method](base + path, {
      headers: { origin: new URL(baseURL).origin },
      data: {
        ...data,
        expectedRevision: path ? (await state()).project.revision : null,
        operationId: crypto.randomUUID(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const post = (path, data) => write(path, data);
  const patch = (path, data) => write(path, data, "patch");
  await post("", { name: "Positioning equipment" });
  const add = (name, part_number, parentId = null, is_assembly = false) =>
    post("/items", {
      details: { name, part_number, is_assembly },
      parentId,
      assignNumber: false,
    });
  const unit = await add("Positioner", "P150", null, true);
  const actuator = await add("Actuator", "A100", unit.occurrenceId, true);
  const rail = await add("Short rail", "R100", actuator.occurrenceId);
  const long = await add("Long rail", "R250", actuator.occurrenceId);
  const housing = await add("Housing", "H100", actuator.occurrenceId);
  const cover = await add("Cover", "C170", actuator.occurrenceId);
  const second = await post("/library-items", {
    parentId: unit.occurrenceId,
    sourceItemId: actuator.itemId,
    sourceProjectId: project,
    sourceOccurrenceId: actuator.occurrenceId,
    build: { quantity: 2 },
  });
  const href = async (item) =>
    "/project.html?partId=" +
    (await state()).libraryItems.find((r) => r.itemId === item.itemId).partId;
  return {
    state,
    post,
    patch,
    add,
    housing,
    cover,
    unit,
    actuator,
    rail,
    long,
    second,
    href,
    project,
  };
}
