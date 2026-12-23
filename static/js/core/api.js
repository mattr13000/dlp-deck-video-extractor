// Calls to the local server. GET without body, POST with a JSON body. Errors carry the server's data.
import { lang } from "../i18n/i18n.js";

export async function api(path, body) {
  const opts = { headers: { "X-Lang": lang } };
  if (body !== undefined) Object.assign(opts, { method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-Lang": lang } });
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Error ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}
