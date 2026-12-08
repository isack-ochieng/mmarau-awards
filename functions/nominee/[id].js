import {
  openDatabase, settingsFromEnv, currentPhase, currentCategories,
  findApprovedNominee, profileImageBuffer, textResponse
} from "../_lib/shared.js";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return textResponse("Method not allowed", 405);
  }
  const id = String(params.id || "");
  if (!/^([a-f0-9]{24}|[a-f0-9-]{36})$/i.test(id)) return textResponse("Nominee not found", 404);

  let client;
  try {
    const { db, client: connectedClient } = await openDatabase(env);
    client = connectedClient;
    const settings = settingsFromEnv(env);
    const phase = await currentPhase(db, settings);
    if (!["voting", "closed"].includes(phase)) return textResponse("Nominee not found", 404);

    const nominee = await findApprovedNominee(db, settings, id);
    if (!nominee) return textResponse("Nominee not found", 404);

    const categories = await currentCategories(db, settings);
    const category = categories.find((item) => item.id === nominee.category);
    const origin = settings.publicBaseUrl || new URL(request.url).origin;
    const profileUrl = origin + "/nominee/" + encodeURIComponent(id);
    const hasProfileImage = Boolean(profileImageBuffer(nominee.profileImage));
    const imageUrl = hasProfileImage
      ? origin + "/media/nominees/" + encodeURIComponent(id)
      : origin + "/mmarau-logo.png";
    const title = nominee.name + " — " + (category?.title || "MMU Awards");
    const description = (nominee.affiliation || "Maasai Mara University") + ". " +
      String(nominee.reason || "Recognised in the MMU Awards.").slice(0, 180);

    const templateResponse = await context.next(new Request(new URL("/nominee.html", request.url)));
    if (!templateResponse.ok) return textResponse("Nominee page template unavailable", 500);
    let html = await templateResponse.text();
    const replacements = {
      "{{PAGE_TITLE}}": escapeHtml(title + " | MMU Awards"),
      "{{OG_TITLE}}": escapeHtml(title),
      "{{OG_DESCRIPTION}}": escapeHtml(description),
      "{{CANONICAL_URL}}": escapeHtml(profileUrl),
      "{{OG_IMAGE}}": escapeHtml(imageUrl),
      "{{NOMINEE_IMAGE}}": escapeHtml(hasProfileImage ? "/media/nominees/" + id : "/mmarau-logo.png"),
      "{{NOMINEE_ALT}}": escapeHtml(hasProfileImage ? "Portrait of " + nominee.name : "Maasai Mara University emblem"),
      "{{NOMINEE_NAME}}": escapeHtml(nominee.name),
      "{{NOMINEE_AFFILIATION}}": escapeHtml(nominee.affiliation || ""),
      "{{CATEGORY_TITLE}}": escapeHtml(category?.title || "MMU Awards"),
      "{{NOMINEE_SUMMARY}}": escapeHtml(String(nominee.reason || "").slice(0, 260)),
      "{{VOTE_LINK}}": "/?nominee=" + encodeURIComponent(id) + "#vote",
      "{{SHARE_TEXT}}": escapeHtml("Vote for " + nominee.name + " in " + (category?.title || "MMU Awards") + " at Maasai Mara University."),
      "{{WHATSAPP_URL}}": escapeHtml("https://wa.me/?text=" + encodeURIComponent("Vote for " + nominee.name + " in " + (category?.title || "MMU Awards") + " at Maasai Mara University. " + profileUrl)),
      "{{FACEBOOK_URL}}": escapeHtml("https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(profileUrl)),
      "{{X_URL}}": escapeHtml("https://twitter.com/intent/tweet?text=" + encodeURIComponent("Vote for " + nominee.name + " in " + (category?.title || "MMU Awards") + " at Maasai Mara University.") + "&url=" + encodeURIComponent(profileUrl)),
      "{{LINKEDIN_URL}}": escapeHtml("https://www.linkedin.com/sharing/share-offsite/?url=" + encodeURIComponent(profileUrl))
    };
    for (const [key, value] of Object.entries(replacements)) html = html.split(key).join(value);

    if (request.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "public, max-age=60, stale-while-revalidate=300",
          "x-content-type-options": "nosniff"
        }
      });
    }
    return new Response(html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=60, stale-while-revalidate=300",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
        "x-frame-options": "DENY"
      }
    });
  } catch {
    return textResponse("Something went wrong. Please try again.", 503);
  } finally {
    if (client) await client.close().catch(() => {});
  }
}
