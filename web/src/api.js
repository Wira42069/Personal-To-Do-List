// Thin fetch wrapper. Every request names this browser tab so live updates can skip its own echoes.
export function createApi(clientId) {
  async function request(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", "X-Keel-Client": clientId },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const isJson = (res.headers.get("content-type") || "").includes("json");
    const data = isJson ? await res.json() : await res.text();
    if (!res.ok) {
      const err = new Error((isJson && data?.error) || `Keel answered ${res.status}.`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  return {
    get: (p) => request("GET", p),
    post: (p, b = {}) => request("POST", p, b),
    put: (p, b = {}) => request("PUT", p, b),
    patch: (p, b = {}) => request("PATCH", p, b),
    del: (p) => request("DELETE", p),
  };
}
