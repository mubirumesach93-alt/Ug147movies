const MAX_OBJECT_BYTES = 300 * 1024 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.APP_ORIGIN || "https://ug147movies.vercel.app",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(data, status, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors(env), "Content-Type": "application/json; charset=utf-8" }
  });
}
async function requireAdmin(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const headers = { apikey: env.SUPABASE_ANON_KEY, Authorization: auth };
  const userRes = await fetch(env.SUPABASE_URL + "/auth/v1/user", { headers });
  if (!userRes.ok) return null;
  const user = await userRes.json();
  const profileUrl = new URL(env.SUPABASE_URL + "/rest/v1/profiles");
  profileUrl.searchParams.set("id", "eq." + user.id);
  profileUrl.searchParams.set("select", "role");
  const profileRes = await fetch(profileUrl, { headers });
  if (!profileRes.ok) return null;
  const profiles = await profileRes.json();
  return profiles?.[0]?.role === "admin" ? user : null;
}
function cleanName(name) {
  return String(name || "movie").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) || "movie";
}
function decodeKey(path) {
  try { return path.split("/").map(decodeURIComponent).join("/"); }
  catch { return ""; }
}

export default {
  async fetch(request, env) {
    const corsHeaders = cors(env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    const url = new URL(request.url);

    if (url.pathname.startsWith("/media/") && (request.method === "GET" || request.method === "HEAD")) {
      const key = decodeKey(url.pathname.slice(7));
      if (!key || key.includes("..")) return new Response("Not found", { status: 404, headers: corsHeaders });
      const object = await env.MOVIE_BUCKET.get(key, { range: request.headers });
      if (!object) return new Response("Not found", { status: 404, headers: corsHeaders });
      const headers = new Headers(corsHeaders);
      object.writeHttpMetadata(headers);
      headers.set("ETag", object.httpEtag);
      headers.set("Accept-Ranges", "bytes");
      if (object.range) {
        const start = object.range.offset;
        const end = start + object.range.length - 1;
        headers.set("Content-Range", `bytes ${start}-${end}/${object.size}`);
        headers.set("Content-Length", String(object.range.length));
      } else {
        headers.set("Content-Length", String(object.size));
      }
      return new Response(request.method === "HEAD" ? null : object.body, {
        status: object.range ? 206 : 200, headers
      });
    }

    if (!["POST"].includes(request.method)) return json({ error: "Method not allowed" }, 405, env);
    const user = await requireAdmin(request, env);
    if (!user) return json({ error: "Admin sign-in required" }, 401, env);

    try {
      if (url.pathname === "/multipart/create") {
        const body = await request.json();
        const size = Number(body.size);
        const type = String(body.type || "");
        if (!Number.isSafeInteger(size) || size < 1 || size > MAX_OBJECT_BYTES)
          return json({ error: "File size is outside the supported range (up to 300 GB)." }, 400, env);
        if (!ALLOWED_TYPES.has(type)) return json({ error: "Use MP4, WebM or MOV video." }, 400, env);
        const key = user.id + "/" + crypto.randomUUID() + "-" + cleanName(body.name);
        const upload = await env.MOVIE_BUCKET.createMultipartUpload(key, {
          httpMetadata: { contentType: type, cacheControl: "public, max-age=3600" }
        });
        return json({ key, uploadId: upload.uploadId, partSize: 32 * 1024 * 1024 }, 200, env);
      }

      if (url.pathname === "/multipart/part") {
        const key = url.searchParams.get("key") || "";
        const uploadId = url.searchParams.get("uploadId") || "";
        const partNumber = Number(url.searchParams.get("partNumber"));
        if (!key.startsWith(user.id + "/") || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000)
          return json({ error: "Invalid multipart upload details." }, 400, env);
        if (!request.body) return json({ error: "Upload part is empty." }, 400, env);
        const upload = env.MOVIE_BUCKET.resumeMultipartUpload(key, uploadId);
        const result = await upload.uploadPart(partNumber, request.body);
        return json({ partNumber, etag: result.etag }, 200, env);
      }

      if (url.pathname === "/multipart/complete") {
        const body = await request.json();
        const key = String(body.key || "");
        const uploadId = String(body.uploadId || "");
        const parts = Array.isArray(body.parts) ? body.parts : [];
        if (!key.startsWith(user.id + "/") || !uploadId || !parts.length)
          return json({ error: "Invalid completion details." }, 400, env);
        const upload = env.MOVIE_BUCKET.resumeMultipartUpload(key, uploadId);
        const result = await upload.complete(parts.map(p => ({
          partNumber: Number(p.partNumber), etag: String(p.etag)
        })));
        return json({ key, etag: result.httpEtag || result.etag || null }, 200, env);
      }

      if (url.pathname === "/multipart/abort") {
        const body = await request.json();
        const key = String(body.key || "");
        const uploadId = String(body.uploadId || "");
        if (!key.startsWith(user.id + "/") || !uploadId)
          return json({ error: "Invalid abort details." }, 400, env);
        await env.MOVIE_BUCKET.resumeMultipartUpload(key, uploadId).abort();
        return json({ aborted: true }, 200, env);
      }
      return json({ error: "Not found" }, 404, env);
    } catch (error) {
      return json({ error: error?.message || "Upload service error" }, 500, env);
    }
  }
};