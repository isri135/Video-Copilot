let client;
let token;

export async function request(path, data, file) {
  if (client) {
    const { data: session } = await client.auth.getSession();
    token = session.session?.access_token;
  }
  const headers = token ? { Authorization: "Bearer " + token } : {};
  let options = { headers };
  if (file) {
    options = { method: "POST", headers: { ...headers, "Content-Type": "application/octet-stream" }, body: file };
  } else if (data) {
    options = { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(data) };
  }
  const response = await fetch("/api/" + path, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}

export async function setupAccount(onUser) {
  const byId = id => document.getElementById(id);
  const form = byId("auth-form");
  const message = byId("auth-status");
  const connection = await request("config");
  if (!connection) {
    message.textContent = "Connect a Supabase project to enable sign-in. See the setup instructions in README.md.";
    return;
  }
  client = globalThis.supabase.createClient(connection.url, connection.key, { auth: { flowType: "pkce" } });
  const { data, error } = await client.auth.getSession();
  if (error) message.textContent = error.message;
  form.hidden = false;
  await onUser(data.session?.user || null);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const credentials = { email: byId("email").value.trim(), password: byId("password").value };
    const create = event.submitter?.id === "signup";
    message.textContent = create ? "Creating account…" : "Signing in…";
    for (const button of form.querySelectorAll("button")) button.disabled = true;
    try {
      const result = create
        ? await client.auth.signUp({ ...credentials, options: { emailRedirectTo: location.origin + "/" } })
        : await client.auth.signInWithPassword(credentials);
      if (result.error) throw result.error;
      byId("password").value = "";
      message.textContent = result.data.session ? "" : "Check your email to confirm your account, then return here.";
      if (result.data.session) await onUser(result.data.session.user);
    } catch (error) {
      message.textContent = error.message;
    } finally {
      for (const button of form.querySelectorAll("button")) button.disabled = false;
    }
  });
  byId("signout").addEventListener("click", async () => {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) byId("account-status").textContent = error.message;
  });
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") setTimeout(() => onUser(null), 0);
    if (event === "SIGNED_IN" && session?.user.id !== data.session?.user.id && form.hidden === false &&
        !form.querySelector("button:disabled")) {
      setTimeout(() => onUser(session.user), 0);
    }
  });
}
