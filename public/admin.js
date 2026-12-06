const $ = (selector, root = document) => root.querySelector(selector);
let staffToken = "";
let activePhase = "draft";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(staffToken ? { authorization: "Bearer " + staffToken } : {}),
      ...(options.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "The request could not be completed.");
  return body;
}

function message(selector, text, kind = "") {
  const node = $(selector);
  node.textContent = text;
  node.className = "admin-message" + (kind ? " " + kind : "");
}

async function signIn(token) {
  staffToken = token;
  const overview = await api("/api/admin/overview");
  $("#login-panel").hidden = true;
  $("#admin-workspace").hidden = false;
  $("#election-title").textContent = overview.title || "MMU Awards";
  $("#election-id").textContent = "Election reference: " + overview.electionId;
  renderOverview(overview);
  await loadQueue();
}

function renderOverview(data) {
  activePhase = data.phase;
  $("#stat-phase").textContent = data.phase;
  $("#stat-pending").textContent = data.summary.pending;
  $("#stat-approved").textContent = data.summary.approved;
  $("#stat-ballots").textContent = data.summary.ballotsSubmitted;
  $("#stat-issued").textContent = data.summary.tokensIssued;
  $("#stat-redeemed").textContent = data.summary.tokensRedeemed;
  $("#stat-rejected").textContent = data.summary.rejected;
  $("#phase-select").value = data.phase;
}

async function refreshOverview() {
  const data = await api("/api/admin/overview");
  renderOverview(data);
}

async function loadQueue() {
  const status = $("#nomination-filter").value;
  const queue = $("#nomination-queue");
  message("#queue-message", "");
  queue.innerHTML = '<p class="queue-empty">Loading submissions…</p>';
  try {
    const data = await api("/api/admin/nominations?status=" + encodeURIComponent(status));
    if (!data.nominations.length) {
      queue.innerHTML = '<p class="queue-empty">There are no ' + escapeHtml(status) + ' nominations at the moment.</p>';
      return;
    }
    queue.innerHTML = data.nominations.map((item) => {
      const date = item.submittedAt ? new Date(item.submittedAt).toLocaleString() : "Date unavailable";
      return '<article class="submission-card"><div class="submission-top"><span>' + escapeHtml(item.category) + '</span><time>' + escapeHtml(date) + '</time></div>' +
        '<h4>' + escapeHtml(item.name) + '</h4><p class="submission-affiliation">' + escapeHtml(item.affiliation) + '</p>' +
        '<p class="submission-reason">' + escapeHtml(item.reason) + '</p>' +
        (status === "pending" ? '<div class="submission-actions"><button class="review-action approve" data-action="approve" data-id="' + escapeHtml(item.id) + '" type="button">Approve nominee</button><button class="review-action reject" data-action="reject" data-id="' + escapeHtml(item.id) + '" type="button">Decline</button></div>' : '<span class="submission-status">' + escapeHtml(item.status) + '</span>') +
        '</article>';
    }).join("");
  } catch (error) {
    queue.innerHTML = "";
    message("#queue-message", error.message, "error");
  }
}

$("#auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button");
  const value = $("#admin-token").value.trim();
  button.disabled = true;
  message("#auth-message", "Verifying staff access…");
  try {
    await signIn(value);
  } catch (error) {
    staffToken = "";
    message("#auth-message", error.message, "error");
  } finally {
    button.disabled = false;
  }
});

$("#logout-button").addEventListener("click", () => {
  staffToken = "";
  $("#admin-token").value = "";
  $("#admin-workspace").hidden = true;
  $("#login-panel").hidden = false;
  $("#nomination-queue").innerHTML = "";
  $("#code-output").value = "";
  $("#code-output-panel").hidden = true;
  message("#auth-message", "You have signed out.");
});

$("#refresh-workspace").addEventListener("click", async () => {
  try {
    await refreshOverview();
    await loadQueue();
    message("#queue-message", "Workspace data refreshed.", "success");
  } catch (error) {
    message("#queue-message", error.message, "error");
  }
});
$("#refresh-queue").addEventListener("click", loadQueue);
$("#nomination-filter").addEventListener("change", loadQueue);

$("#nomination-queue").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action][data-id]");
  if (!button) return;
  const action = button.dataset.action;
  const id = button.dataset.id;
  if (action === "reject" && !window.confirm("Decline this nomination? It will remain in the staff review record.")) return;
  button.disabled = true;
  try {
    const result = await api("/api/admin/nominations/" + encodeURIComponent(id) + "/" + action, { method: "POST" });
    message("#queue-message", result.message, "success");
    await Promise.all([refreshOverview(), loadQueue()]);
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
    voting: "Approved nominees and the ballot will become available. Confirm codes have been issued safely.",
    closed: "Voting will stop and results will become public."
  };
  if (!window.confirm("Change the election from " + activePhase + " to " + phase + "?\n\n" + descriptions[phase] + "\n\nThis change updates the live MongoDB election record.")) return;
  const button = $("#save-phase");
  button.disabled = true;
  try {
    const result = await api("/api/admin/phase", { method: "POST", body: JSON.stringify({ phase }) });
    message("#phase-message", result.message, "success");
    await refreshOverview();
  } catch (error) {
    message("#phase-message", error.message, "error");
  } finally {
    button.disabled = false;
  }
});

$("#code-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button");
  const count = Number(new FormData(event.currentTarget).get("count"));
  button.disabled = true;
  $("#code-output-panel").hidden = true;
  message("#code-message", "Generating secure single-use codes…");
  try {
    const data = await api("/api/admin/voter-tokens", { method: "POST", body: JSON.stringify({ count }) });
    $("#code-output").value = data.tokens.join("\n");
    $("#code-output-panel").hidden = false;
    message("#code-message", data.tokens.length + " codes generated. Copy and distribute them securely.", "success");
    await refreshOverview();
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
  $("#code-output").value = "";
  $("#code-output-panel").hidden = true;
  message("#code-message", "Plaintext codes cleared from this screen.");
});
