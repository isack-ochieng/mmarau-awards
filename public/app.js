const $ = (selector, root = document) => root.querySelector(selector);
const phaseCopy = {
  draft: { label: "The awards are being prepared", title: "The shortlist is on its way.", description: "The awards team is preparing this year's celebration. Nominations will open when the process is confirmed.", action: "Discover the awards" },
  nominations: { label: "Nominations are open", title: "The shortlist is on its way.", description: "Put forward the people who make campus better. Every nomination is reviewed by the awards team.", action: "Make a nomination" },
  voting: { label: "Voting is open", title: "Your campus. Your choice.", description: "The approved nominees are ready. Cast your ballot using your one-time campus code.", action: "Meet the nominees" },
  closed: { label: "Voting has closed", title: "The campus has spoken.", description: "The voting window has closed. The results are ready to be shared.", action: "See the results" }
};
const symbols = ["✦", "✧", "◈", "✥", "✺", "❋", "✪", "✷"];
let appState = null;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...(options.body ? { "content-type": "application/json" } : {}), ...(options.headers || {}) }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Something went wrong. Please try again.");
  return payload;
}

function renderCategories() {
  const grid = $("#category-grid");
  const select = $("#nominee-category");
  grid.innerHTML = appState.categories.map((category, index) => {
    const count = appState.nominees.filter((nominee) => nominee.category === category.id).length;
    const status = appState.phase === "nominations" ? "Nominations welcome" :
      appState.phase === "voting" ? (count ? count + (count === 1 ? " nominee" : " nominees") : "Awaiting shortlist") :
      appState.phase === "closed" ? (count ? count + (count === 1 ? " nominee" : " nominees") : "No nominees announced") : "Coming soon";
    return '<article class="category-card">' +
      '<div class="category-card-top"><span class="category-number">' + String(index + 1).padStart(2, "0") + '</span><span class="category-icon" aria-hidden="true">' + escapeHtml(category.symbol || symbols[index % symbols.length]) + '</span></div>' +
      '<h3>' + escapeHtml(category.title) + '</h3><p>' + escapeHtml(category.description) + '</p>' +
      '<div class="category-card-bottom"><span>' + escapeHtml(status) + '</span><span aria-hidden="true">↗</span></div></article>';
  }).join("");
  select.innerHTML = '<option value="">Choose an award</option>' + appState.categories.map((category) =>
    '<option value="' + escapeHtml(category.id) + '">' + escapeHtml(category.title) + '</option>'
  ).join("");
}

function renderNominees() {
  const wrap = $("#nominees-wrap");
  const grid = $("#nominee-grid");
  const visible = ["voting", "closed"].includes(appState.phase) && appState.nominees.length > 0;
  wrap.hidden = !visible;
  if (!visible) return;
  grid.innerHTML = appState.nominees.map((nominee, index) => {
    const category = appState.categories.find((item) => item.id === nominee.category);
    return '<article class="nominee-card"><span class="nominee-number">' + String(index + 1).padStart(2, "0") + '</span>' +
      '<span class="nominee-star" aria-hidden="true">✦</span><h3>' + escapeHtml(nominee.name) + '</h3>' +
      '<p>' + escapeHtml(nominee.affiliation) + '</p><div class="nominee-category">' + escapeHtml(category?.title || "MMU Awards") + '</div></article>';
  }).join("");
}

function renderNomination() {
  const open = appState.phase === "nominations";
  $("#nomination-form").hidden = !open;
  $("#nomination-closed-panel").hidden = open;
  if (!open) {
    const copy = appState.phase === "voting"
      ? ["Nominations have closed.", "The shortlist is ready. Meet the approved nominees and cast your vote.", "#vote", "Go to voting"]
      : appState.phase === "closed"
        ? ["Nominations and voting have closed.", "This awards cycle has reached its conclusion. Explore the categories and celebrate the campus community.", "#vote", "See the results"]
        : ["The moment is being prepared.", "The awards team will announce when nominations are open. In the meantime, think about the people you would like to recognise.", "#awards", "Explore the awards"];
    $("#nomination-closed-title").textContent = copy[0];
    $("#nomination-closed-copy").textContent = copy[1];
    $("#nomination-closed-link").href = copy[2];
    $("#nomination-closed-link").innerHTML = copy[3] + ' <span aria-hidden="true">↗</span>';
  }
}

function renderBallot() {
  const panel = $("#vote-panel");
  const form = $("#ballot-form");
  const results = $("#results-panel");
  panel.hidden = false;
  form.hidden = true;
  results.hidden = true;

  if (appState.phase === "closed") {
    panel.hidden = true;
    results.hidden = false;
    renderResults();
    return;
  }

  if (appState.phase !== "voting") {
    $("#vote-kicker").textContent = appState.phase === "draft" ? "COMING SOON" : "UP NEXT";
    $("#vote-title").textContent = phaseCopy[appState.phase].title;
    $("#vote-description").textContent = phaseCopy[appState.phase].description;
    return;
  }

  if (!appState.votingReady) {
    $("#vote-kicker").textContent = "ALMOST READY";
    $("#vote-title").textContent = "Voting needs a little setup.";
    $("#vote-description").textContent = "The awards team must configure the voting secrets and issue codes after checking the eligible campus roster.";
    return;
  }

  const groups = appState.categories.map((category) => ({
    category,
    nominees: appState.nominees.filter((nominee) => nominee.category === category.id)
  })).filter((group) => group.nominees.length);
  if (!groups.length) {
    $("#vote-kicker").textContent = "THE SHORTLIST";
    $("#vote-title").textContent = "The nominees are being prepared.";
    $("#vote-description").textContent = "The approved shortlist will appear here before voting begins.";
    return;
  }

  panel.hidden = true;
  form.hidden = false;
  $("#ballot-categories").innerHTML = groups.map((group, index) =>
    '<fieldset class="ballot-category"><legend><span>' + String(index + 1).padStart(2, "0") + ' / ' + escapeHtml(group.category.title) + '</span><small>Choose one</small></legend>' +
    '<div class="ballot-options">' + group.nominees.map((nominee) =>
      '<label class="ballot-option"><input type="radio" name="category-' + escapeHtml(group.category.id) + '" value="' + escapeHtml(nominee.id) + '">' +
      '<span class="ballot-option-name">' + escapeHtml(nominee.name) + '</span><span class="ballot-option-affiliation">' + escapeHtml(nominee.affiliation) + '</span><span class="ballot-radio" aria-hidden="true"></span></label>'
    ).join("") + '</div></fieldset>'
  ).join("");
}

async function renderResults() {
  const list = $("#results-list");
  list.innerHTML = '<p class="results-loading">Gathering the final count…</p>';
  try {
    const { results } = await requestJson("/api/results");
    list.innerHTML = appState.categories.map((category) => {
      const categoryResults = results.filter((entry) => entry.category === category.id);
      if (!categoryResults.length) return "";
      const high = Math.max(1, ...categoryResults.map((entry) => entry.votes));
      return '<section class="result-category"><h4>' + escapeHtml(category.title) + '</h4>' +
        categoryResults.map((entry, index) => {
          const width = Math.min(100, Math.max(0, Math.round(Math.round((entry.votes / high) * 100) / 10) * 10));
          return '<div class="result-entry"><div class="result-entry-top"><span>' +
            (index === 0 && entry.votes > 0 ? '<b class="winner-mark">✦</b>' : '<i class="result-rank">' + String(index + 1).padStart(2, "0") + '</i>') +
            '<strong>' + escapeHtml(entry.name) + '</strong></span><b>' + entry.votes + '</b></div>' +
            '<div class="result-track"><span class="result-bar result-bar-' + width + '"></span></div></div>';
        }).join("") + '</section>';
    }).join("") || '<p class="results-loading">There are no approved nominees in this election.</p>';
  } catch (error) {
    list.textContent = error.message;
  }
}

function applyPhase() {
  const copy = phaseCopy[appState.phase] || phaseCopy.draft;
  $("#phase-label").textContent = copy.label;
  $(".phase-dot").className = "phase-dot phase-" + appState.phase;
  $("#header-action").href = appState.phase === "nominations" ? "#nominate" : appState.phase === "voting" ? "#vote" : "#awards";
  $("#header-action").innerHTML = copy.action + ' <span aria-hidden="true">↗</span>';
  $("#hero-primary").href = appState.phase === "nominations" ? "#nominate" : appState.phase === "voting" ? "#vote" : appState.phase === "closed" ? "#vote" : "#awards";
  $("#hero-primary").innerHTML = (appState.phase === "nominations" ? "Put a name forward" : appState.phase === "voting" ? "Cast your ballot" : appState.phase === "closed" ? "See the results" : "Discover the awards") + ' <span aria-hidden="true">↗</span>';
  $("#vote-intro").textContent = appState.phase === "nominations"
    ? "Nominations are open. Voting follows after the awards team has reviewed the submissions and confirmed the shortlist."
    : appState.phase === "closed"
      ? "The voting window has closed. The final results are now available to view."
      : "When the voting window opens, eligible campus voters can use their one-time code to recognise the nominees who have made a difference.";
  renderNomination();
  renderNominees();
  renderBallot();
}

async function refreshState() {
  appState = await requestJson("/api/state");
  renderCategories();
  applyPhase();
}

$("#nomination-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const message = $("#nomination-message");
  const values = new FormData(form);
  message.textContent = "";
  button.disabled = true;
  button.querySelector("span").textContent = "Sending nomination…";
  try {
    const result = await requestJson("/api/nominations", {
      method: "POST",
      body: JSON.stringify({
        category: values.get("category"),
        name: values.get("name"),
        affiliation: values.get("affiliation"),
        reason: values.get("reason"),
        consent: values.get("consent") === "on"
      })
    });
    message.textContent = result.message;
    message.className = "form-feedback success";
    form.reset();
    $("#reason-count").textContent = "0";
  } catch (error) {
    message.textContent = error.message;
    message.className = "form-feedback error";
  } finally {
    button.disabled = false;
    button.querySelector("span").textContent = "Submit nomination";
  }
});

$("#nominee-reason").addEventListener("input", (event) => {
  $("#reason-count").textContent = String(event.currentTarget.value.length);
});

$("#ballot-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = $("#ballot-message");
  const submit = form.querySelector('[type="submit"]');
  const choices = [...form.querySelectorAll('input[type="radio"]:checked')].map((input) => ({
    category: input.name.slice("category-".length),
    nomineeId: input.value
  }));
  if (!choices.length) {
    message.textContent = "Choose at least one nominee before submitting your ballot.";
    message.className = "form-feedback error";
    return;
  }
  const choiceNames = choices.map((choice) => appState.nominees.find((nominee) => nominee.id === choice.nomineeId)?.name).filter(Boolean);
  if (!window.confirm("Submit your ballot for " + choiceNames.join(", ") + "? A used ballot code cannot be reused.")) return;
  const values = new FormData(form);
  submit.disabled = true;
  submit.querySelector("span").textContent = "Recording your ballot…";
  message.textContent = "";
  try {
    const result = await requestJson("/api/votes", {
      method: "POST",
      body: JSON.stringify({ token: values.get("token"), choices })
    });
    message.textContent = result.message;
    message.className = "form-feedback success";
    form.reset();
    form.querySelectorAll("input").forEach((input) => { input.disabled = true; });
    submit.querySelector("span").textContent = "Ballot recorded";
  } catch (error) {
    message.textContent = error.message;
    message.className = "form-feedback error";
    submit.disabled = false;
    submit.querySelector("span").textContent = "Review and submit ballot";
  }
});

$("#menu-toggle").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const expanded = button.getAttribute("aria-expanded") === "true";
  button.setAttribute("aria-expanded", String(!expanded));
  button.setAttribute("aria-label", expanded ? "Open navigation" : "Close navigation");
  $("#primary-nav").classList.toggle("nav-open", !expanded);
});
$("#primary-nav").addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    $("#primary-nav").classList.remove("nav-open");
    $("#menu-toggle").setAttribute("aria-expanded", "false");
    $("#menu-toggle").setAttribute("aria-label", "Open navigation");
  }
});
$("#current-year").textContent = String(new Date().getFullYear());

refreshState().catch((error) => {
  $("#category-grid").innerHTML = '<p class="category-loading">The awards experience could not load. Please refresh the page.</p>';
  $("#phase-label").textContent = "Unable to reach the awards service";
  $("#nomination-closed-title").textContent = "We could not load the awards right now.";
  $("#nomination-closed-copy").textContent = error.message;
  $("#nomination-closed-panel").hidden = false;
});
