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
  voter_codes_issued: "A legacy ballot-code batch was issued",
  mpesa_payment_confirmed: "An M-PESA payment was confirmed",
  mpesa_payment_failed: "An M-PESA payment failed",
  mpesa_payment_review: "An M-PESA payment needs review",
  mpesa_payment_manually_confirmed: "A reviewed M-PESA payment was confirmed by staff",
  mpesa_payment_manually_declined: "A reviewed M-PESA payment was marked not received"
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
  $("#payment-list").innerHTML = '<p class="queue-empty">Sign in to load M-PESA transactions.</p>';
  $("#payment-list").innerHTML = '<p class="queue-empty">Sign in to load M-PESA transactions.</p>';
  $("#payments-count").textContent = "Sign in to load transactions";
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
  $("#stat-pending-payments").textContent = data.summary?.pendingPayments ?? "—";
  $("#stat-paid-payments").textContent = data.summary?.paidPayments ?? "—";
  $("#stat-paid-votes").textContent = data.summary?.paidVotes ?? "—";
  $("#stat-revenue").textContent = "KSh " + (data.summary?.revenueKes ?? 0).toLocaleString("en-KE");
  $("#stat-review-payments").textContent = data.summary?.reviewPayments ?? "—";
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
    return (event.count || 0) + " legacy single-use ballot code" + (event.count === 1 ? "" : "s") + " generated.";
  }
  if (event.type === "mpesa_payment_confirmed") {
    return (event.quantity || 0) + " votes credited after M-PESA confirmation (KSh " + Number(event.amountKes || 0).toLocaleString("en-KE") + ").";
  }
  if (event.type === "mpesa_payment_failed") return "The STK request did not complete; no votes were credited.";
  if (event.type === "mpesa_payment_review") return "The callback details did not match the order and require reconciliation. No votes were credited.";
  if (event.type === "mpesa_payment_manually_confirmed") return "Staff verified the M-PESA record and credited " + (event.quantity || 0) + " votes (KSh " + Number(event.amountKes || 0).toLocaleString("en-KE") + ").";
  if (event.type === "mpesa_payment_manually_declined") return "Staff checked the M-PESA record and confirmed that no payment was received; no votes were credited.";
  return activityLabels[event.type] || "Staff operation recorded.";
}

async function loadPayments() {
  const status = $("#payment-filter").value;
  const list = $("#payment-list");
  message("#payment-message", "");
  list.innerHTML = '<p class="queue-empty">Loading M-PESA transactions…</p>';
  $("#payments-count").textContent = "Loading transactions…";
  try {
    const data = await api("/api/admin/payments?status=" + encodeURIComponent(status));
    const records = Array.isArray(data.payments) ? data.payments : [];
    $("#payments-count").textContent = records.length + (records.length === 1 ? " transaction" : " transactions");
    if (!records.length) {
      list.innerHTML = '<p class="queue-empty">No ' + escapeHtml(status) + ' M-PESA transactions found.</p>';
      return;
    }
    list.innerHTML = records.map((payment) => {
      const category = categoryLabels.get(payment.category) || payment.category || "MMU Awards";
      const paymentStatus = payment.status === "paid" ? "Confirmed" :
        payment.status === "pending" || payment.status === "initiating" ? "Pending" :
        payment.status === "review" ? "Needs review" : "Failed";
      const statusClass = payment.status === "paid" ? "paid" :
        payment.status === "review" ? "review" :
        payment.status === "failed" ? "failed" : "pending";
      return '<article class="payment-record">' +
        '<div class="payment-record-top"><span class="payment-status payment-status-' + statusClass + '">' + paymentStatus + '</span><time>' + escapeHtml(formatDate(payment.paidAt || payment.createdAt)) + '</time></div>' +
        '<h4>' + escapeHtml(payment.nomineeName || "Nominee") + '</h4>' +
        '<p class="payment-record-category">' + escapeHtml(category) + '</p>' +
        '<div class="payment-record-details"><span><small>Votes</small><strong>' + Number(payment.quantity || 0) + '</strong></span>' +
        '<span><small>Amount</small><strong>KSh ' + Number(payment.amountKes || 0).toLocaleString("en-KE") + '</strong></span>' +
        '<span><small>Payer</small><strong>' + escapeHtml(payment.phoneNumber || "—") + '</strong></span></div>' +
        (payment.accountReference ? '<p class="payment-receipt">M-PESA account reference <b>' + escapeHtml(payment.accountReference) + '</b></p>' : '') +
        (payment.mpesaReceiptNumber ? '<p class="payment-receipt">M-PESA receipt <b>' + escapeHtml(payment.mpesaReceiptNumber) + '</b></p>' : '') +
        (payment.resultDescription && payment.status !== "paid" ? '<p class="payment-result-description">' + escapeHtml(payment.resultDescription) + '</p>' : '') +
        (payment.status === "review" ? '<details class="payment-reconcile"><summary>Reconcile after checking M-PESA records</summary>' +
          '<form data-reconcile-payment="' + escapeHtml(payment.paymentId) + '">' +
          '<label>Decision<select name="decision"><option value="paid">Confirm payment received</option><option value="failed">Confirm payment was not received</option></select></label>' +
          '<label class="reconcile-receipt-field">Verified M-PESA receipt<input name="mpesaReceiptNumber" type="text" maxlength="20" pattern="[A-Za-z0-9]{8,20}" placeholder="e.g. QKL123ABC4"></label>' +
          '<label>Verification note<textarea name="note" minlength="20" maxlength="500" rows="3" required placeholder="Record how you checked the amount, payer, account reference and receipt in the M-PESA records."></textarea></label>' +
          '<button class="review-action approve" type="submit">Save reconciliation</button></form></details>' : '') +
        '</article>';
    }).join("");
  } catch (error) {
    list.innerHTML = "";
    $("#payments-count").textContent = "Transactions unavailable";
    message("#payment-message", error.message, "error");
  }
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
  await Promise.all([loadQueue(), loadActivity(), loadPayments(), updateDatabaseStatus()]);
}

async function refreshWorkspace() {
  const button = $("#refresh-workspace");
  button.disabled = true;
  try {
    await Promise.all([refreshOverview(), loadQueue(), loadPayments(), loadActivity(), updateDatabaseStatus()]);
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
  $("#payment-list").innerHTML = '<p class="queue-empty">Sign in to load M-PESA transactions.</p>';
  $("#payments-count").textContent = "Sign in to load transactions";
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

$("#payment-list").addEventListener("change", (event) => {
  const select = event.target.closest('select[name="decision"]');
  if (!select) return;
  const form = select.closest("form");
  const receipt = form?.querySelector(".reconcile-receipt-field");
  if (receipt) {
    receipt.hidden = select.value !== "paid";
    const input = receipt.querySelector("input");
    if (input) input.required = select.value === "paid";
  }
});

$("#payment-list").addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-reconcile-payment]");
  if (!form) return;
  event.preventDefault();
  const values = new FormData(form);
  const decision = String(values.get("decision") || "");
  const receipt = String(values.get("mpesaReceiptNumber") || "").trim();
  const note = String(values.get("note") || "").trim();
  if (decision === "paid" && !receipt) {
    message("#payment-message", "Enter the receipt verified in the M-PESA records.", "error");
    return;
  }
  const warning = decision === "paid"
    ? "Confirm that the amount, payer phone, account reference and receipt match the M-PESA statement. This credits " + (form.dataset.reconcilePayment || "this purchase") + " once."
    : "Confirm that you checked the M-PESA records and this payment was not received. No votes will be added.";
  if (!window.confirm("Manually reconcile this payment?\n\n" + warning)) return;
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const result = await api("/api/admin/payments/" + encodeURIComponent(form.dataset.reconcilePayment) + "/reconcile", {
      method: "POST",
      body: JSON.stringify({ decision, mpesaReceiptNumber: receipt, note })
    });
    message("#payment-message", result.message, "success");
    await Promise.all([refreshOverview(), loadPayments(), loadActivity()]);
  } catch (error) {
    message("#payment-message", error.message, "error");
    button.disabled = false;
  }
});

$("#refresh-payments").addEventListener("click", loadPayments);
$("#payment-filter").addEventListener("change", loadPayments);
