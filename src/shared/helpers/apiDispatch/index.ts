import { request } from "undici";
import { PropApiDispatchStructured } from "./apiDispatch.type";

// ? Helper: build query string from params
function toQueryString(params?: Record<string, any>): string {
  if (!params) return "";
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return qs ? `?${qs}` : "";
}

async function toStructured(res: {
  statusCode: number;
  body: { json: () => Promise<unknown> };
}): Promise<PropApiDispatchStructured> {
  const data = await res.body.json().catch(() => null);
  return { status: res.statusCode, data };
}

// ? GET: only params (as query string) and headers allowed
async function get(
  url: string,
  params?: Record<string, any>,
  headers?: Record<string, any>,
) {
  const res = await request(url + toQueryString(params), {
    method: "GET",
    headers,
  });
  return toStructured(res);
}

// ? Body methods: JSON body (stringified) + headers. One implementation, one method.
async function withBody(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body?: any,
  headers?: Record<string, any>,
) {
  const res = await request(url, {
    method,
    headers: { "content-type": "application/json", ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return toStructured(res);
}

const post = (url: string, body?: any, headers?: Record<string, any>) =>
  withBody("POST", url, body, headers);
const put = (url: string, body?: any, headers?: Record<string, any>) =>
  withBody("PUT", url, body, headers);
const patch = (url: string, body?: any, headers?: Record<string, any>) =>
  withBody("PATCH", url, body, headers);
// DELETE with an optional body (some APIs accept one).
const del = (url: string, body?: any, headers?: Record<string, any>) =>
  withBody("DELETE", url, body, headers);

export const apiDispatch = {
  get,
  post,
  put,
  patch,
  delete: del,
};
