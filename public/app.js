const $ = (selector) => document.querySelector(selector);
const nominationForm = $("#nomination-form");
const ballotForm = $("#ballot-form");
const categoryGrid = $("#category-grid");
const categorySelect = $("#nominee-category");
const phaseLabels = {
  draft: "The awards are getting ready",
  nominations: "Nominations are open",
  voting: "Voting is open",
  closed: "Voting has closed"
};
let appState;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "content-type": "application/json", ...(options.headers || {}) }
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Something went wrong. Please try again.");
  return payload;
}

function renderCategories() {
  const nomineeCount = (categoryId) => appState.nominees.filter((person) => person.category === categoryId).length;
  categoryGrid.innerHTML = appState.categories.map((category, index) => {
    const count = nomineeCount(category.id);
    const emptyLabel = appState.phase === "draft"
      ? "Coming soon"
      : appState.phase === "nominations"
        ? "Nominations welcome"
        : appState.phase === "voting"
          ? "No approved nominees"
          : "No nominees announced";
    return `<article class="category-card category-card-${index + 1}">
      <div class="category-card-top"><span class="category-index">0${index + 1}</span><span class="category-symbol" aria-hidden="true">${["✳", "✦", "◌", "↗", "✺", "✷", "◈", "✧"][index]}</span></div>
      <h3>${escapeHtml(category.title)}</h3>
      <p>${escapeHtml(category.description)}</p>
      <div class="category-card-foot"><span>${count ? `${count} approved ${count === 1 ? "nominee" : "nominees"}` : emptyLabel}</span><span aria-hidden="true">↗</span></div>
    </article>`;
  }).join("");
  categorySelect.innerHTML = `<option value="">Choose a category</option>${appState.categories.map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.title)}</option>`).join("")}`;
}

async function renderVoting() {
  const title = $("#vote-title");
  const description = $("#vote-description");
  const kicker = $("#vote-kicker");
  const votePanel = $("#vote-panel");
  const resultsPanel = $("#results-panel");
  votePanel.hidden = false;
  ballotForm.hidden = true;
  resultsPanel.hidden = true;

  if (appState.phase === "draft") {
    kicker.textContent = "COMING SOON";
    title.textContent = "The awards are getting ready.";
    description.textContent = "The awards team will share nomination and voting dates once everything is in place.";
    return;
  }
  if (appState.phase === "nominations") {
    kicker.textContent = "UP NEXT";
    title.textContent = "The nominees are getting ready.";
    description.textContent = "Approved nominees will appear here when the voting window opens.";
    return;
  }
  if (appState.phase === "voting" && !appState.votingReady) {
    kicker.textContent = "ALMOST READY";
    title.textContent = "Voting needs a little setup.";
    description.textContent = "The awards team needs to configure eligibility checks and issue one-time ballot codes before voting begins.";
    return;
  }
  if (appState.phase === "voting") {
    const nomineesByCategory = appState.categories.map((category) => ({
      category,
      nominees: appState.nominees.filter((nominee) => nominee.category === category.id)
    })).filter(({ nominees }) => nominees.length);
    if (!nomineesByCategory.length) {
      kicker.textContent = "NOMINEE REVIEW";
      title.textContent = "The nominee list is taking shape.";
      description.textContent = "There are no approved nominees to vote for yet. Check back soon.";
      return;
    }
    votePanel.hidden = true;
    ballotForm.hidden = false;
    $("#ballot-categories").innerHTML = nomineesByCategory.map(({ category, nominees }, index) => `
      <fieldset class="ballot-category">
        <legend><span class="section-kicker">CATEGORY 0${index + 1}</span><strong>${escapeHtml(category.title)}</strong></legend>
        <div class="ballot-options">${nominees.map((nominee) => `
          <label class="ballot-option"><input type="radio" name="category-${escapeHtml(category.id)}" value="${escapeHtml(nominee.id)}">
            <span class="ballot-option-copy"><strong>${escapeHtml(nominee.name)}</strong><small>${escapeHtml(nominee.affiliation)}</small></span><span class="radio-mark" aria-hidden="true"></span>
          </label>`).join("")}</div>
      </fieldset>`).join("");
    return;
  }

  votePanel.hidden = true;
  resultsPanel.hidden = false;
  kicker.textContent = "THE CAMPUS HAS SPOKEN";
  title.textContent = "Celebrating this year's nominees.";
  description.textContent = "Results are in. Thank you to everyone who took part.";
  try {
    const { results } = await requestJson("/api/results");
    $("#results-list").innerHTML = results.length ? results.map((item) => `
      <div class="result-row"><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(appState.categories.find((category) => category.id === item.category)?.title || "")}</small></span><b>${item.votes} ${item.votes === 1 ? "vote" : "votes"}</b></div>`).join("") : "<p>Results will appear after nominees have been approved.</p>";
  } catch (error) {
    $("#results-list").textContent = error.message;
  }
}

function applyPhase() {
  $("#status-label").textContent = (phaseLabels[appState.phase] || phaseLabels.nominations).toUpperCase();
  const nominationsOpen = appState.phase === "nominations";
  nominationForm.hidden = !nominationsOpen;
  $("#nomination-closed-panel").hidden = nominationsOpen;
  if (!nominationsOpen) {
    const message = appState.phase === "voting"
      ? ["Nominations are closed.", "Voting is underway. Meet the approved nominees and cast your ballot.", "#vote", "Go to voting"]
      : appState.phase === "closed"
        ? ["Nominations have closed.", "The nomination window for this awards cycle has ended.", "#categories", "Explore the awards"]
        : ["Nominations are not open yet.", "The awards team will share the nomination dates soon.", "#categories", "Explore the awards"];
    $("#nomination-closed-title").textContent = message[0];
    $("#nomination-closed-copy").textContent = message[1];
    $("#nomination-closed-link").href = message[2];
    $("#nomination-closed-link").innerHTML = `${message[3]} <span aria-hidden="true">↗</span>`;
  }
  const action = appState.phase === "nominations"
    ? ["#nominate", "Make a nomination", "#nominate", "Celebrate someone"]
    : appState.phase === "voting"
      ? ["#vote", "Cast your ballot", "#vote", "Vote for your campus"]
      : ["#categories", "Explore the awards", "#categories", "Explore the awards"];
  $("#header-cta").href = action[0];
  $("#header-cta").innerHTML = `${action[1]} <span aria-hidden="true">↗</span>`;
  $("#hero-cta").href = action[2];
  $("#hero-cta").innerHTML = `${action[3]} <span aria-hidden="true">↗</span>`;
  if (appState.phase === "voting") {
    $("#nomination-aside-title").innerHTML = "The nominees<br><em>are here.</em>";
    $("#nomination-aside-copy").textContent = "The nomination window has closed. Browse the approved names and make your campus voice count.";
    $("#nomination-aside-note").hidden = true;
    $("#vote-section-title").innerHTML = "Meet your nominees,<br><em>make your pick.</em>";
    $("#vote-section-description").textContent = "Choose one nominee in each category you care about, review your ballot, then submit it with your one-time campus code.";
  } else if (appState.phase === "closed") {
    $("#nomination-aside-title").innerHTML = "Every story<br><em>deserves a cheer.</em>";
    $("#nomination-aside-copy").textContent = "Nominations and voting have closed for this awards cycle. Explore the categories and celebrate this year's community.";
    $("#nomination-aside-note").hidden = true;
    $("#vote-section-title").innerHTML = "The campus<br><em>has spoken.</em>";
    $("#vote-section-description").textContent = "Voting has closed. The final results are now available below.";
  } else if (appState.phase === "nominations") {
    $("#nomination-aside-title").innerHTML = "Know someone<br>who <em>shows up?</em>";
    $("#nomination-aside-copy").textContent = "Nominate a student, lecturer, staff member, club or team whose contribution deserves a little extra love.";
    $("#nomination-aside-note").hidden = false;
    $("#vote-section-title").innerHTML = "When it’s time,<br><em>make it count.</em>";
    $("#vote-section-description").textContent = "Voting will open after nominations have been reviewed. Come back to meet this year’s nominees and cast your ballot.";
  }
  $("#preview-banner").hidden = appState.storageMode !== "preview";
  renderVoting();
}

async function refreshState() {
  appState = await requestJson("/api/state");
  renderCategories();
  applyPhase();
}

nominationForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#nomination-message");
  message.textContent = "";
  const data = new FormData(nominationForm);
  const submit = nominationForm.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const result = await requestJson("/api/nominations", {
      method: "POST",
      body: JSON.stringify({
        category: data.get("category"),
        name: data.get("name"),
        affiliation: data.get("affiliation"),
        reason: data.get("reason"),
        consent: data.get("consent") === "on"
      })
    });
    message.textContent = result.message;
    nominationForm.reset();
  } catch (error) {
    message.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

ballotForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#ballot-message");
  message.textContent = "";
  const choices = [...ballotForm.querySelectorAll('input[type="radio"]:checked')].map((input) => ({
    category: input.name.slice("category-".length),
    nomineeId: input.value
  }));
  if (!choices.length) {
    message.textContent = "Choose at least one nominee before submitting.";
    return;
  }
  const choiceLabels = choices.map(({ nomineeId }) => appState.nominees.find((nominee) => nominee.id === nomineeId)?.name).filter(Boolean);
  if (!window.confirm(`Submit your final ballot for ${choiceLabels.join(", ")}? You won't be able to change it later.`)) return;

  const data = new FormData(ballotForm);
  const submit = ballotForm.querySelector('[type="submit"]');
  submit.disabled = true;
  let submitted = false;
  try {
    const result = await requestJson("/api/votes", {
      method: "POST",
      body: JSON.stringify({ token: data.get("token"), choices })
    });
    message.textContent = result.message;
    ballotForm.reset();
    ballotForm.querySelectorAll("input").forEach((input) => { input.disabled = true; });
    submitted = true;
  } catch (error) {
    message.textContent = error.message;
  } finally {
    submit.disabled = submitted;
  }
});

$("#admin-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#admin-message");
  const queue = $("#admin-queue");
  message.textContent = "";
  queue.innerHTML = "";
  const token = $("#admin-token").value;
  try {
    const { nominations } = await requestJson("/api/admin/nominations", { headers: { authorization: "Bearer " + token } });
    if (!nominations.length) {
      message.textContent = "No nominations are waiting for review.";
      return;
    }
    queue.innerHTML = nominations.map((nominee) => `<article class="review-card">
      <span class="section-kicker">${escapeHtml(appState.categories.find((category) => category.id === nominee.category)?.title || nominee.category)}</span>
      <h3>${escapeHtml(nominee.name)}</h3><p>${escapeHtml(nominee.affiliation)}</p><p>${escapeHtml(nominee.reason)}</p>
      <button class="button button-dark approve-button" data-nomination-id="${escapeHtml(nominee.id)}" type="button">Approve nominee</button>
    </article>`).join("");
  } catch (error) {
    message.textContent = error.message;
  }
});

$("#token-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#token-message");
  const output = $("#issued-tokens");
  const token = $("#admin-token").value;
  const count = Number(new FormData(event.currentTarget).get("count"));
  message.textContent = "";
  output.value = "";
  output.hidden = true;
  try {
    const result = await requestJson("/api/admin/voter-tokens", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify({ count })
    });
    output.value = result.tokens.join("\n");
    output.hidden = false;
    message.textContent = "Codes generated. Copy and distribute securely to verified eligible voters.";
  } catch (error) {
    message.textContent = error.message;
  }
});

$("#admin-queue").addEventListener("click", async (event) => {
  const button = event.target.closest(".approve-button");
  if (!button) return;
  button.disabled = true;
  try {
    await requestJson(`/api/admin/nominations/${encodeURIComponent(button.dataset.nominationId)}/approve`, {
      method: "POST",
      headers: { authorization: "Bearer " + $("#admin-token").value }
    });
    button.closest(".review-card").remove();
    $("#admin-message").textContent = "Nominee approved and ready to appear when voting opens.";
    await refreshState();
  } catch (error) {
    $("#admin-message").textContent = error.message;
    button.disabled = false;
  }
});

$(".menu-toggle").addEventListener("click", (event) => {
  const expanded = event.currentTarget.getAttribute("aria-expanded") === "true";
  event.currentTarget.setAttribute("aria-expanded", String(!expanded));
  $(".main-nav").classList.toggle("nav-open", !expanded);
});

refreshState().catch((error) => {
  $("#category-grid").innerHTML = `<p class="notice notice-error">${escapeHtml(error.message)}</p>`;
  $("#nomination-message").textContent = "Could not load awards right now. Please refresh the page.";
});
