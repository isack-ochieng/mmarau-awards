import { Buffer } from "node:buffer";
import { openDatabase, settingsFromEnv, findApprovedNominee, profileImageBuffer, textResponse } from "../../../_lib/shared.js";

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method !== "GET" && request.method !== "HEAD") return textResponse("Method not allowed", 405);
  const id = String(params.id || "");
  if (!/^([a-f0-9]{24}|[a-f0-9-]{36})$/i.test(id)) return textResponse("Not found", 404);

  let client;
  try {
    const connection = await openDatabase(env);
    client = connection.client;
    const settings = settingsFromEnv(env);
    const nominee = await findApprovedNominee(connection.db, settings, id);
    const image = profileImageBuffer(nominee?.profileImage);
    if (!image) return textResponse("Not found", 404);

    return new Response(request.method === "HEAD" ? null : image, {
      status: 200,
      headers: {
        "content-type": nominee.profileImage.contentType || "application/octet-stream",
        "content-length": String(image.byteLength),
        "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin"
      }
    });
  } catch {
    return textResponse("Image unavailable", 503);
  } finally {
    if (client) await client.close().catch(() => {});
  }
}
