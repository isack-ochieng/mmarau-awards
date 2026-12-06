const $ = (selector, root = document) => root.querySelector(selector);

let staffToken = "";
let activePhase = "draft";
let categoryLabels = new Map();
let queueEntries = [];

const phaseLabels = {
  draft: "Draft",
  nominations: "Nominations",
  voting: "Voting",
  closed: "Closed"
};

const activityLabels = {
  phase_changed: "Election phase updated",
  nomination_approved: "Nomination review",
  nomination_rejected: "Nomination review",
  voter_codes_issued: "A ballot-code batch was issued"
};

const dateFormatter = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi"
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function message(selector, text, kind = "") {
  const node = $(selector);
  if (!node) return;
  node.textContent = text;
  node.className = "admin-message" + (kind ? " " + kind : "");
}

function formatDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : dateFormatter.format(date);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(staffToken ? { authorization: "Bearer " + staffToken } : {}),
      ...(options.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || "The request could not be completed.");
    error.status = response.status;
    if (response.status === 401 && staffToken) handleExpiredAccess();
    throw error;
  }
  return body;
}

function handleExpiredAccess() {
  staffToken = "";
  queueEntries = [];
  $("#admin-workspace").hidden = true;
  $("#login-panel").hidden = false;
  $("#admin-token").value = "";
  $("#nomination-queue").innerHTML = '<p class="queue-empty">Sign in to load the nomination queue.</p>';
  $("#activity-list").innerHTML = '<li class="activity-empty">Sign in to view staff activity.</li>';
  $("#code-output").value = "";
  $("#code-output-panel").hidden = true;
  message("#auth-message", "Your staff session is no longer authorised. Enter the access key again.", "error");
}

async function updateDatabaseStatus() {
  const pill = $("#database-status");
  const copy = $("#database-status-copy");
  try {
    const response = await fetch("/api/health", { cache: "no-store", credentials: "same-origin" });
    const health = await response.json().catch(() => ({}));
    if (response.ok && health.storageMode === "mongodb") {
      pill.className = "status-pill is-good";
      copy.textContent = "MongoDB connected";
    } else if (health.storageMode === "preview") {
      pill.className = "status-pill is-warn";
      copy.textContent = "Preview storage";
    } else {
      pill.className = "status-pill is-bad";
      copy.textContent = "Database unavailable";
    }
  } catch {
    pill.className = "status-pill is-bad";
    copy.textContent = "Database check failed";
  }
}

function renderOverview(data) {
  activePhase = data.phase || "draft";
  $("#stat-phase").textContent = phaseLabels[activePhase] || activePhase;
  $("#stat-pending").textContent = data.summary?.pending ?? "—";
  $("#stat-approved").textContent = data.summary?.approved ?? "—";
  $("#stat-ballots").textContent = data.summary?.ballotsSubmitted ?? "—";
  $("#stat-issued").textContent = data.summary?.tokensIssued ?? "—";
  $("#stat-redeemed").textContent = data.summary?.tokensRedeemed ?? "—";
  $("#stat-rejected").textContent = data.summary?.rejected ?? "—";
  $("#phase-select").value = activePhase;
}

async function refreshOverview() {
  const data = await api("/api/admin/overview");
  renderOverview(data);
}

function renderQueue() {
  const queue = $("#nomination-queue");
  const status = $("#nomination-filter").value;
  const query = $("#queue-search").value.trim().toLocaleLowerCase();
  const visible = queueEntries.filter((item) => {
    const category = categoryLabels.get(item.category) || item.category || "";
    return [item.name, item.affiliation, item.reason, category]
      .some((value) => String(value || "").toLocaleLowerCase().includes(query));
  });

  $("#queue-count").textContent = query
    ? visible.length + " of " + queueEntries.length + " " + status + " submissions"
    : queueEntries.length + " " + status + (queueEntries.length === 1 ? " submission" : " submissions");

  if (!visible.length) {
    queue.innerHTML = '<p class="queue-empty">' +
      (queueEntries.length ? "No submissions match that search." : "There are no " + escapeHtml(status) + " nominations at the moment.") +
      "</p>";
    return;
  }

  queue.innerHTML = visible.map((item) => {
    const date = formatDate(item.submittedAt);
    const category = categoryLabels.get(item.category) || item.category || "MMU Awards";
    const statusContent = status === "pending"
      ? '<div class="submission-actions">' +
        '<button class="review-action approve" data-action="approve" data-id="' + escapeHtml(item.id) + '" data-name="' + escapeHtml(item.name) + '" type="button">Approve nominee</button>' +
        '<button class="review-action reject" data-action="reject" data-id="' + escapeHtml(item.id) + '" data-name="' + escapeHtml(item.name) + '" type="button">Decline</button>' +
        "</div>"
      : '<span class="submission-status">' + escapeHtml(status === "rejected" ? "Declined" : "Approved") + "</span>";

    return '<article class="submission-card">' +
      '<div class="submission-top"><span>' + escapeHtml(category) + '</span><time>' + escapeHtml(date) + "</time></div>" +
      "<h4>" + escapeHtml(item.name) + "</h4>" +
      '<p class="submission-affiliation">' + escapeHtml(item.affiliation) + "</p>" +
      '<p class="submission-reason">' + escapeHtml(item.reason) + "</p>" +
      statusContent +
      "</article>";
  }).join("");
}

async function loadQueue() {
  const status = $("#nomination-filter").value;
  const queue = $("#nomination-queue");
  message("#queue-message", "");
  queue.innerHTML = '<p class="queue-empty">Loading submissions…</p>';
  $("#queue-count").textContent = "Loading " + status + " submissions…";

  try {
    const data = await api("/api/admin/nominations?status=" + encodeURIComponent(status));
    queueEntries = Array.isArray(data.nominations) ? data.nominations : [];
    renderQueue();
  } catch (error) {
    queueEntries = [];
    queue.innerHTML = "";
    $("#queue-count").textContent = "Queue unavailable";
    message("#queue-message", error.message, "error");
  }
}

function describeActivity(event) {
  if (event.type === "phase_changed") {
    return "Election phase changed from " + (phaseLabels[event.from] || event.from || "unknown") +
      " to " + (phaseLabels[event.to] || event.to || "unknown") + ".";
  }
  if (event.type === "voter_codes_issued") {
    return (event.count || 0) + " single-use ballot code" + (event.count === 1 ? "" : "s") + " generated.";
  }
  return activityLabels[event.type] || "Staff operation recorded.";
}

async function loadActivity() {
  const list = $("#activity-list");
  message("#activity-message", "");
  list.innerHTML = '<li class="activity-empty">Loading activity…</li>';
  try {
    const data = await api("/api/admin/events");
    const events = Array.isArray(data.events) ? data.events : [];
    if (!events.length) {
      list.innerHTML = '<li class="activity-empty">No staff activity has been recorded for this election yet.</li>';
      return;
    }
    list.innerHTML = events.map((event) =>
      '<li class="activity-item"><span class="activity-marker" aria-hidden="true"></span>' +
      '<span class="activity-copy"><strong>' + escapeHtml(activityLabels[event.type] || "Staff operation") +
      ".</strong> " + escapeHtml(describeActivity(event)) + "</span>" +
      '<time class="activity-time">' + escapeHtml(formatDate(event.createdAt)) + "</time></li>"
    ).join("");
  } catch (error) {
    list.innerHTML = "";
    message("#activity-message", error.message, "error");
  }
}

async function signIn(token) {
  staffToken = token;
  const [overview, state] = await Promise.all([
    api("/api/admin/overview"),
    api("/api/state")
  ]);

  categoryLabels = new Map((state.categories || []).map((item) => [item.id, item.title]));
  $("#login-panel").hidden = true;
  $("#admin-workspace").hidden = false;
  $("#election-title").textContent = overview.title || "MMU Awards";
  $("#election-id").textContent = "Election reference: " + overview.electionId;
  renderOverview(overview);
  await Promise.all([loadQueue(), loadActivity(), updateDatabaseStatus()]);
}

async function refreshWorkspace() {
  const button = $("#refresh-workspace");
  button.disabled = true;
  try {
    await Promise.all([refreshOverview(), loadQueue(), loadActivity(), updateDatabaseStatus()]);
    message("#queue-message", "Workspace data refreshed.", "success");
  } catch (error) {
    message("#queue-message", error.message, "error");
  } finally {
    button.disabled = false;
  }
}

$("#auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const input = $("#admin-token");
  const value = input.value.trim();
  if (!value) {
    message("#auth-message", "Enter the staff access key to continue.", "error");
    input.focus();
    return;
  }
  button.disabled = true;
  message("#auth-message", "Verifying staff access…");
  try {
    await signIn(value);
    input.value = "";
    input.type = "password";
    $("#toggle-token").textContent = "Show";
    $("#toggle-token").setAttribute("aria-pressed", "false");
    message("#auth-message", "");
  } catch (error) {
    staffToken = "";
    message("#auth-message", error.message, "error");
    input.focus();
  } finally {
    button.disabled = false;
  }
});

$("#toggle-token").addEventListener("click", () => {
  const input = $("#admin-token");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("#toggle-token").textContent = show ? "Hide" : "Show";
  $("#toggle-token").setAttribute("aria-pressed", String(show));
});

$("#logout-button").addEventListener("click", () => {
  staffToken = "";
  queueEntries = [];
  categoryLabels.clear();
  $("#admin-token").value = "";
  $("#admin-token").type = "password";
  $("#toggle-token").textContent = "Show";
  $("#toggle-token").setAttribute("aria-pressed", "false");
  $("#admin-workspace").hidden = true;
  $("#login-panel").hidden = false;
  $("#nomination-queue").innerHTML = '<p class="queue-empty">Sign in to load the nomination queue.</p>';
  $("#activity-list").innerHTML = '<li class="activity-empty">Sign in to view staff activity.</li>';
  $("#code-output").value = "";
  $("#code-output-panel").hidden = true;
  message("#auth-message", "You have signed out.");
  $("#admin-token").focus();
});

$("#refresh-workspace").addEventListener("click", refreshWorkspace);
$("#refresh-queue").addEventListener("click", loadQueue);
$("#refresh-activity").addEventListener("click", loadActivity);
$("#nomination-filter").addEventListener("change", loadQueue);
$("#queue-search").addEventListener("input", renderQueue);

$("#nomination-queue").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action][data-id]");
  if (!button) return;

  const action = button.dataset.action;
  const id = button.dataset.id;
  const name = button.dataset.name || "this nominee";
  const actionLabel = action === "approve" ? "approve" : "decline";
  const consequence = action === "approve"
    ? "The nominee will be included in the approved shortlist when voting opens."
    : "The nomination will be marked as declined in the staff review record.";

  if (!window.confirm("Are you sure you want to " + actionLabel + " " + name + "?\n\n" + consequence)) return;

  button.disabled = true;
  try {
    const result = await api("/api/admin/nominations/" + encodeURIComponent(id) + "/" + action, { method: "POST" });
    message("#queue-message", result.message, "success");
    await Promise.all([refreshOverview(), loadQueue(), loadActivity()]);
  } catch (error) {
    message("#queue-message", error.message, "error");
    button.disabled = false;
  }
});

$("#save-phase").addEventListener("click", async () => {
  const phase = $("#phase-select").value;
  if (phase === activePhase) {
    message("#phase-message", "The election is already in that phase.");
    return;
  }

  const descriptions = {
    draft: "Public nominations and voting will be unavailable.",
    nominations: "The public nomination form will become available.",
    voting: "Approved nominees and the ballot will become available. Confirm the shortlist and ballot-code distribution first.",
    closed: "Voting will stop and published results will become visible."
  };
  const from = phaseLabels[activePhase] || activePhase;
  const to = phaseLabels[phase] || phase;
  if (!window.confirm("Change the election from " + from + " to " + to + "?\n\n" + descriptions[phase] + "\n\nThis updates the live election record in MongoDB.")) return;

  const button = $("#save-phase");
  button.disabled = true;
  message("#phase-message", "Updating the election record…");
  try {
    const result = await api("/api/admin/phase", { method: "POST", body: JSON.stringify({ phase }) });
    message("#phase-message", result.message, "success");
    await Promise.all([refreshOverview(), loadActivity()]);
  } catch (error) {
    message("#phase-message", error.message, "error");
  } finally {
    button.disabled = false;
  }
});

$("#code-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const count = Number(new FormData(form).get("count"));
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    message("#code-message", "Choose a number from 1 to 100.", "error");
    return;
  }

  button.disabled = true;
  $("#code-output").value = "";
  $("#code-output-panel").hidden = true;
  message("#code-message", "Generating secure single-use codes…");
  try {
    const data = await api("/api/admin/voter-tokens", { method: "POST", body: JSON.stringify({ count }) });
    $("#code-output").value = data.tokens.join("\n");
    $("#code-output-panel").hidden = false;
    message("#code-message", data.tokens.length + " codes generated. Copy them now and distribute them securely.", "success");
    await Promise.all([refreshOverview(), loadActivity()]);
    $("#code-output-panel").scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
  } catch (error) {
    message("#code-message", error.message, "error");
  } finally {
    button.disabled = false;
  }
});

$("#copy-codes").addEventListener("click", async () => {
  const value = $("#code-output").value;
  try {
    await navigator.clipboard.writeText(value);
    message("#code-message", "Codes copied. Store and distribute them securely.", "success");
  } catch {
    $("#code-output").focus();
    $("#code-output").select();
    message("#code-message", "Select and copy the codes manually. Clipboard access was unavailable.", "error");
  }
});

$("#clear-codes").addEventListener("click", () => {
  if (!window.confirm("Clear the plaintext codes from this screen? They cannot be retrieved from the database after this.")) return;
  $("#code-output").value = "";
  $("#code-output-panel").hidden = true;
  message("#code-message", "Plaintext codes cleared from this screen.");
});
