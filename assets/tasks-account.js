import { node } from "./workshop-ui.js";
import { beginActivity } from "./activity-feedback.js";

const { button } = window.BSUI;

async function accountRequest(path, body) {
  const response = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    method: body ? "POST" : "DELETE",
    ...(body && {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path === "/api/accounts")
      throw Error("Email or password not recognized.");
    throw Error(result.error || "Account service unavailable. Try again.");
  }
  return result;
}

// Personal work stays focused. The department selector opens the shared company views.
export function teamHeader(name = "") {
  const header = document.querySelector("[data-site-header]");
  const inner = node("div", "", "ui-site-header__inner ui-page tasks-header");
  const brand = node("span", "BUILDING ", "ui-site-brand");
  brand.append(node("span", "SCHMIDT"));
  inner.append(brand);
  if (name) {
    const signOut = button("Sign out", async () => {
      signOut.disabled = true;
      const finish = beginActivity(header, "Signing out…");
      try {
        await accountRequest("/api/accounts");
        location.replace("/tasks.html");
      } catch {
        document.querySelector("#error").textContent =
          "Could not confirm sign-out. Refresh and try again.";
      } finally {
        finish();
        signOut.disabled = false;
      }
    });
    const home = node("a", "Departments", "ui-button");
    home.href = "/departments.html";
    inner.append(node("strong", name), home, signOut);
  }
  header.replaceChildren(inner);
}

function accountInput(form, label, type, autocomplete) {
  const holder = node("label", label);
  const input = node("input", "", "ui-control");
  input.type = type;
  input.id = "task-" + label.toLowerCase().replaceAll(" ", "-");
  input.autocomplete = autocomplete;
  input.required = true;
  if (type === "password") {
    input.minLength = 12;
    input.maxLength = 256;
  }
  holder.append(input);
  form.append(holder);
  return input;
}

export function signIn({ token = "", email = "", notice = "" } = {}) {
  teamHeader();
  const main = document.querySelector("main");
  const form = node("form", "", "tasks-account");
  form.method = "post";
  form.append(node("h1", token ? "Activate your account" : "My tasks"));
  form.append(
    node(
      "p",
      notice ||
        (token
          ? "Choose a password with at least 12 characters. Activation signs you in to the invited account."
          : "Sign in to see your assigned work."),
    ),
  );
  let address, confirm;
  if (!token) {
    address = accountInput(form, "Email", "email", "username");
    address.value = email;
  }
  const secret = accountInput(
    form,
    "Password",
    "password",
    token ? "new-password" : "current-password",
  );
  if (token)
    confirm = accountInput(
      form,
      "Confirm password",
      "password",
      "new-password",
    );
  const error = node("p", "", "tasks-error");
  error.setAttribute("role", "alert");
  const submit = button(token ? "Activate account" : "Sign in", null, {
    variant: "primary",
  });
  submit.type = "submit";
  form.append(error, submit);
  if (token) {
    form.append(
      button("Already activated? Sign in", () => signIn(), {
        variant: "quiet",
      }),
    );
  }
  main.replaceChildren(form);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    if (confirm && secret.value !== confirm.value) {
      error.textContent = "Passwords do not match.";
      confirm.focus();
      return;
    }
    error.textContent = "";
    const password = secret.value;
    let activated = false;
    const finish = beginActivity(
      form,
      token ? "Activating account…" : "Signing in…",
    );
    for (const control of form.elements) control.disabled = true;
    try {
      if (token) {
        const result = await accountRequest("/api/team/activate", {
          token,
          password,
        });
        if (!result.ok || !result.email)
          throw Error("Could not confirm activation. Try signing in.");
        activated = true;
        email = result.email;
        token = "";
      } else {
        email = address.value.trim();
      }
      await accountRequest("/api/accounts", {
        action: "login",
        email,
        password,
      });
      location.reload();
    } catch (cause) {
      if (activated) {
        signIn({
          email,
          notice: "Your account is active. Sign in with your new password.",
        });
      } else {
        error.textContent =
          cause.message || "Could not reach the account service. Try again.";
      }
    } finally {
      secret.value = "";
      if (confirm) confirm.value = "";
      for (const control of form.elements) control.disabled = false;
      finish();
    }
  };
}
