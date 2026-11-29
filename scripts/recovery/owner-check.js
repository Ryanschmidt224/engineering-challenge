// Disposable recovery operator screen. Never mounted in the production app.
import app from "../../worker.js";
import { accountUser } from "../../functions/api/accounts.js";
const receiptKey = "__recovery-owner-verified.json";
const headers = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const json = (data, status = 200) => Response.json(data, { status, headers });
const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Restored account check — Building Schmidt</title><h1>Restored account check</h1><p>This temporary copy uses the account records from your nightly backup. It does not change the live website. Use your existing Building Schmidt email and password.</p><form><p><label>Email <input name="email" type="email" autocomplete="email" required></label></p><p><label>Password <input name="password" type="password" autocomplete="current-password" minlength="12" maxlength="256" required></label></p><button type="submit">Sign in and verify restored projects</button></form><p role="status" id="status"></p><ul id="projects"></ul><script src="/owner-check.js"></script></html>`;
const script = `const form=document.querySelector('form'),status=document.querySelector('#status');
form.addEventListener('submit',async event=>{event.preventDefault();const button=form.querySelector('button');button.disabled=true;status.textContent='Checking restored account…';try{let response=await fetch('/api/accounts',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'login',email:form.elements.email.value,password:form.elements.password.value})});form.elements.password.value='';let result=await response.json();if(!response.ok)throw Error(result.error||'Sign-in failed');response=await fetch('/owner-check/verify',{method:'POST'});result=await response.json();if(!response.ok)throw Error(result.error||'Restored project verification failed');status.textContent='Verified: your existing account opened '+result.projectStates+' restored projects and '+result.projectFiles+' files. The temporary copy will now be removed.';for(const name of result.projectNames){const li=document.createElement('li');li.textContent=name;document.querySelector('#projects').append(li);}form.hidden=true;}catch(error){status.textContent=error.message;button.disabled=false;}});`;
export async function ownerReceipt(env) {
  const record = await env.PHOTOS.get(receiptKey);
  return record ? JSON.parse(await record.text()) : { passed: false };
}
export async function ownerCheck(request, env) {
  const path = new URL(request.url).pathname;
  if (
    ![
      "/owner-check",
      "/owner-check.js",
      "/owner-check/verify",
      "/api/accounts",
    ].includes(path)
  )
    return null;
  const deadline = Number(env.OWNER_CHECK_UNTIL);
  if (
    env.SOURCE_READONLY ||
    !Number.isFinite(deadline) ||
    deadline <= Date.now() ||
    deadline > Date.now() + 11 * 60 * 1000
  )
    return new Response("Not found", { status: 404, headers });
  try {
    if (path === "/owner-check" && request.method === "GET")
      return new Response(page, {
        headers: { ...headers, "content-type": "text/html; charset=utf-8" },
      });
    if (path === "/owner-check.js" && request.method === "GET")
      return new Response(script, {
        headers: {
          ...headers,
          "content-type": "text/javascript; charset=utf-8",
        },
      });
    if (
      path === "/api/accounts" &&
      ["GET", "POST", "DELETE"].includes(request.method)
    )
      return app.fetch(request, env, {});
    if (path !== "/owner-check/verify" || request.method !== "POST")
      return json({ error: "Method not allowed" }, 405);
    const origin = new URL(request.url).origin;
    if (request.headers.get("origin") !== origin)
      return json({ error: "Invalid request origin" }, 403);
    const owner = await accountUser(request, env);
    if (owner?.role !== "admin")
      return json({ error: "Owner sign-in required" }, 401);
    const projects = (
      await env.WORKSHOP_DB.prepare(
        "SELECT id,name FROM engine_projects WHERE owner_id=? AND restore_job_id IS NULL",
      )
        .bind(owner.id)
        .all()
    ).results;
    if (!projects.length)
      return json(
        { error: "This account does not own restored projects" },
        403,
      );
    let files = 0;
    const authorized = (url) =>
      new Request(url, { headers: { cookie: request.headers.get("cookie") } });
    for (const project of projects) {
      const base = origin + "/api/project-engine/projects/" + project.id;
      const state = await app.fetch(authorized(base + "/state"), env, {});
      if (state.status !== 200) throw Error("State read failed");
      await state.arrayBuffer();
      for (const file of (
        await env.WORKSHOP_DB.prepare(
          "SELECT id FROM engine_files WHERE project_id=? AND state='ready'",
        )
          .bind(project.id)
          .all()
      ).results) {
        const response = await app.fetch(
          authorized(base + "/files/" + file.id),
          env,
          {},
        );
        if (response.status !== 200) throw Error("File read failed");
        await response.arrayBuffer();
        files++;
      }
    }
    const result = {
      passed: true,
      originalOwnerPasswordTested: true,
      projectStates: projects.length,
      projectFiles: files,
    };
    await env.PHOTOS.put(receiptKey, JSON.stringify(result));
    return json({ ...result, projectNames: projects.map((p) => p.name) });
  } catch {
    return json(
      { error: "Recovery verification failed; private details suppressed" },
      500,
    );
  }
}
