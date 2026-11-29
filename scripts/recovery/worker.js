// Never deployed as the production app. Every operation requires a one-run key.
import app from "../../worker.js";
import { ownerCheck, ownerReceipt } from "./owner-check.js";
import { handleProjectWorkspace } from "../../functions/api/project-workspace-api.js";
import { loadSiteBackupState } from "../../functions/api/site-backup-state.js";
import { provisionTestAccount } from "../../tests/helpers/accounts.mjs";
const json = (value) =>
  Response.json(value, {
    headers: {
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex",
    },
  });
const digest = async (bytes) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
export default {
  async fetch(request, env) {
    if (!/^bs-recovery-\d+-\d+$/.test(env.TARGET_NAME || ""))
      return new Response("Not found", { status: 404 });
    const ownerResponse = await ownerCheck(request, env);
    if (ownerResponse) return ownerResponse;
    if (
      !/^bs-recovery-\d+-\d+$/.test(env.TARGET_NAME || "") ||
      request.headers.get("authorization") !== "Bearer " + env.RPC_KEY
    )
      return new Response("Not found", { status: 404 });
    try {
      const path = new URL(request.url).pathname;
      if (path === "/owner-result") return json(await ownerReceipt(env));
      if (path === "/ping")
        return json({
          target: env.TARGET_NAME,
          sourceBound: !!env.SOURCE_READONLY,
        });
      // The production binding has no write call anywhere in this program.
      if (
        path === "/source" &&
        request.method === "GET" &&
        env.SOURCE_READONLY
      ) {
        const index = await loadSiteBackupState(env.SOURCE_READONLY);
        const latest = index.state.snapshots[0];
        if (!latest) throw Error("No verified archive");
        const object = await env.SOURCE_READONLY.get(latest.key);
        if (!object || object.size !== latest.bytes)
          throw Error("Archive unavailable");
        return new Response(object.body, {
          headers: {
            "content-type": "application/octet-stream",
            "cache-control": "no-store",
            "x-archive-created": latest.createdAt,
          },
        });
      }
      if (env.SOURCE_READONLY)
        return new Response(
          "Source binding must be removed before target writes",
          { status: 409 },
        );
      if (path === "/empty" && request.method === "POST") {
        let count = 0;
        for (let page = 0; page < 200; page++) {
          const list = await env.PHOTOS.list({ limit: 500 });
          if (!list.objects.length) return json({ removed: count });
          await env.PHOTOS.delete(list.objects.map((o) => o.key));
          count += list.objects.length;
        }
        throw Error("Cleanup limit exceeded");
      }
      if (path === "/restore" && request.method === "POST") {
        const count = await env.WORKSHOP_DB.prepare(
          "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__cf_*'",
        ).first();
        if (count.n || (await env.PHOTOS.list({ limit: 1 })).objects.length)
          throw Error("Target is not empty");
        const { statements } = await request.json();
        if (!Array.isArray(statements) || statements.length > 5000)
          throw Error("Invalid SQL batch");
        await env.WORKSHOP_DB.batch([
          env.WORKSHOP_DB.prepare("PRAGMA defer_foreign_keys=ON"),
          ...statements.map((sql) => env.WORKSHOP_DB.prepare(sql)),
        ]);
        return json({ restored: true });
      }
      if (path === "/object" && request.method === "POST") {
        const form = await request.formData(),
          meta = JSON.parse(form.get("metadata")),
          file = form.get("bytes");
        if (
          !file ||
          file.size > 16 * 1024 * 1024 ||
          typeof meta.key !== "string"
        )
          throw Error("Invalid object");
        if (await env.PHOTOS.head(meta.key))
          throw Error("Refuse object overwrite");
        const httpMetadata = { ...meta.httpMetadata };
        if (httpMetadata.cacheExpiry)
          httpMetadata.cacheExpiry = new Date(httpMetadata.cacheExpiry);
        await env.PHOTOS.put(meta.key, file.stream(), {
          httpMetadata,
          customMetadata: meta.customMetadata,
        });
        return json({ saved: true });
      }
      if (path === "/audit" && request.method === "POST") {
        const { objects } = await request.json();
        const tables = (
          await env.WORKSHOP_DB.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' AND name NOT GLOB '__cf_*' ORDER BY name",
          ).all()
        ).results;
        const tableDigests = {};
        let rows = 0;
        for (const { name } of tables) {
          if (!/^[a-zA-Z0-9_]+$/.test(name)) throw Error("Invalid table");
          const data = (
            await env.WORKSHOP_DB.prepare('SELECT * FROM "' + name + '"').all()
          ).results;
          rows += data.length;
          const normalized = data
            .map((row) =>
              JSON.stringify(
                Object.fromEntries(
                  Object.entries(row)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([key, v]) => [
                      key,
                      v instanceof ArrayBuffer
                        ? { blob: [...new Uint8Array(v)] }
                        : v,
                    ]),
                ),
              ),
            )
            .sort();
          tableDigests[name] = await digest(
            new TextEncoder().encode(JSON.stringify(normalized)),
          );
        }
        const checked = [];
        for (const expected of objects) {
          const object = await env.PHOTOS.get(expected.key);
          if (!object) throw Error("Missing object");
          checked.push({
            sha256: await digest(await object.arrayBuffer()),
            httpMetadata: object.httpMetadata,
            customMetadata: object.customMetadata,
          });
        }
        return json({
          rows,
          tables: tables.length,
          tableDigests,
          objects: checked,
          foreignKeyErrors: (
            await env.WORKSHOP_DB.prepare("PRAGMA foreign_key_check").all()
          ).results.length,
        });
      }
      if (path === "/application" && request.method === "POST") {
        const origin = new URL(request.url).origin;
        const projects = (
          await env.WORKSHOP_DB.prepare(
            "SELECT id,owner_id FROM engine_projects WHERE restore_job_id IS NULL",
          ).all()
        ).results;
        let states = 0,
          files = 0;
        for (const project of projects) {
          const owner = { id: project.owner_id };
          let r = await handleProjectWorkspace(
            new Request(
              origin + "/api/project-engine/projects/" + project.id + "/state",
            ),
            env,
            owner,
          );
          if (r.status !== 200) throw Error("Project read failed");
          await r.arrayBuffer();
          states++;
          for (const file of (
            await env.WORKSHOP_DB.prepare(
              "SELECT id,r2_key FROM engine_files WHERE project_id=? AND state='ready'",
            )
              .bind(project.id)
              .all()
          ).results) {
            r = await handleProjectWorkspace(
              new Request(
                origin +
                  "/api/project-engine/projects/" +
                  project.id +
                  "/files/" +
                  file.id,
              ),
              env,
              owner,
            );
            const object = await env.PHOTOS.get(file.r2_key);
            if (
              r.status !== 200 ||
              (await digest(await r.arrayBuffer())) !==
                (await digest(await object.arrayBuffer()))
            )
              throw Error("File mismatch");
            files++;
          }
        }
        if (
          (await app.fetch(new Request(origin + "/api/workshop"), env, {}))
            .status !== 401
        )
          throw Error("Authentication fence failed");
        const login = await provisionTestAccount(
          new Request(origin + "/api/accounts", {
            method: "POST",
            headers: { origin },
            body: JSON.stringify({
              action: "register",
              email: crypto.randomUUID() + "@recovery.test",
              password: crypto.randomUUID() + crypto.randomUUID(),
            }),
          }),
          env,
          { role: "admin" },
        );
        const cookie = login.headers.get("set-cookie").split(";")[0];
        const routes = {};
        for (const path of ["/api/workshop", "/api/lessons-learned"]) {
          const r = await app.fetch(
            new Request(origin + path, { headers: { origin, cookie } }),
            env,
            {},
          );
          if (r.status !== 200) throw Error("Authenticated read failed");
          routes[path] = (await r.arrayBuffer()).byteLength;
        }
        const probe = await app.fetch(
          new Request(
            origin + "/api/project-engine/projects/" + crypto.randomUUID(),
            {
              method: "POST",
              headers: { origin, cookie, "content-type": "application/json" },
              body: JSON.stringify({
                name: "Isolated hosted recovery probe",
                expectedRevision: null,
                operationId: crypto.randomUUID(),
              }),
            },
          ),
          env,
          {},
        );
        if (probe.status !== 200) throw Error("Independent write failed");
        return json({
          projectStates: states,
          projectFiles: files,
          authenticatedRoutes: routes,
          independentWrite: true,
          originalOwnerPasswordTested: false,
        });
      }
      return new Response("Not found", { status: 404 });
    } catch {
      return new Response(
        "Recovery validation failed; private details suppressed",
        { status: 500 },
      );
    }
  },
};
