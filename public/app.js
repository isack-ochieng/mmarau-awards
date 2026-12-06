const $ = (selector, root = document) => root.querySelector(selector);
const phaseCopy = {
  draft: { label: "The awards are being prepared", title: "The shortlist is on its way.", description: "The awards team is preparing this year's celebration. Nominations will open when the process is confirmed.", action: "Discover the awards" },
  nominations: { label: "Nominations are open", title: "The shortlist is on its way.", description: "Put forward the people who make campus better. Every nomination is reviewed by the awards team.", action: "Make a nomination" },
  voting: { label: "Voting is open", title: "Your campus. Your choice.", description: "Choose a nominee and support them with a secure M-PESA payment. Each vote costs KSh 10.", action: "Meet the nominees" },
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
  if (!response.ok) { const error = new Error(payload.error || "Something went wrong. Please try again."); error.status = response.status; throw error; }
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

function nomineeShareMarkup(nominee, category) {
  const profilePath = nominee.shareUrl || ("/nominee/" + encodeURIComponent(nominee.id));
  const profileUrl = new URL(profilePath, window.location.origin).href;
  const shareText = "Vote for " + nominee.name + " in " + (category?.title || "MMU Awards") + " at Maasai Mara University.";
  const payload = encodeURIComponent(shareText + " " + profileUrl);
  const encodedUrl = encodeURIComponent(profileUrl);
  return '<a href="https://wa.me/?text=' + payload + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>' +
    '<a href="https://www.facebook.com/sharer/sharer.php?u=' + encodedUrl + '" target="_blank" rel="noopener noreferrer">Facebook</a>' +
    '<a href="https://twitter.com/intent/tweet?text=' + encodeURIComponent(shareText) + '&url=' + encodedUrl + '" target="_blank" rel="noopener noreferrer">X</a>' +
    '<a href="https://www.linkedin.com/sharing/share-offsite/?url=' + encodedUrl + '" target="_blank" rel="noopener noreferrer">LinkedIn</a>' +
    '<button type="button" data-native-share data-url="' + escapeHtml(profileUrl) + '" data-title="' + escapeHtml(nominee.name + " — " + (category?.title || "MMU Awards")) + '" data-text="' + escapeHtml(shareText) + '">More apps</button>' +
    '<button type="button" data-copy-share data-url="' + escapeHtml(profileUrl) + '">Copy link</button>';
}

function renderNominees() {
  const wrap = $("#nominees-wrap");
  const grid = $("#nominee-grid");
  const visible = ["voting", "closed"].includes(appState.phase) && appState.nominees.length > 0;
  wrap.hidden = !visible;
  if (!visible) return;
  grid.innerHTML = appState.nominees.map((nominee, index) => {
    const category = appState.categories.find((item) => item.id === nominee.category);
    const initials = String(nominee.name || "MMU").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
    const portrait = nominee.profileImageUrl
      ? '<img src="' + escapeHtml(nominee.profileImageUrl) + '" alt="' + escapeHtml("Portrait of " + nominee.name) + '" loading="lazy">'
      : '<span class="nominee-initials" aria-hidden="true">' + escapeHtml(initials) + '</span>';
    return '<article class="nominee-card">' +
      '<div class="nominee-card-portrait">' + portrait + '<span class="nominee-number">' + String(index + 1).padStart(2, "0") + '</span></div>' +
      '<div class="nominee-card-copy"><span class="nominee-star" aria-hidden="true">✦</span>' +
      '<h3>' + escapeHtml(nominee.name) + '</h3><p>' + escapeHtml(nominee.affiliation) + '</p>' +
      '<div class="nominee-category">' + escapeHtml(category?.title || "MMU Awards") + '</div>' +
      '<a class="nominee-profile-link" href="' + escapeHtml(nominee.shareUrl || ("/nominee/" + nominee.id)) + '">View nominee profile <span aria-hidden="true">↗</span></a>' +
      '<details class="nominee-share-details"><summary>Share nominee</summary><div class="nominee-share-links">' + nomineeShareMarkup(nominee, category) + '</div><p class="nominee-share-message" role="status" aria-live="polite"></p></details>' +
      '</div></article>';
  }).join("");
}

function optimiseNomineePhoto(file) {
  if (!file) return Promise.resolve(null);
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(file.type)) return Promise.reject(new Error("Choose a JPEG, PNG or WebP image."));
  if (file.size > 8 * 1024 * 1024) return Promise.reject(new Error("The original photo must be 8 MB or smaller."));

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = async () => {
      try {
        URL.revokeObjectURL(objectUrl);
        let scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
        let quality = 0.84;
        let blob = null;
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
          const context = canvas.getContext("2d");
          if (!context) throw new Error("This browser could not prepare the photo.");
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          blob = await new Promise((done) => canvas.toBlob(done, "image/webp", quality));
          if (!blob) throw new Error("This browser could not optimise the photo.");
          if (blob.size <= 900 * 1024) break;
          scale *= 0.82;
          quality = Math.max(0.55, quality - 0.06);
        }
        if (!blob || blob.size > 900 * 1024) throw new Error("This photo could not be reduced below 900 KB. Choose a smaller image.");
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("The photo could not be read."));
        reader.readAsDataURL(blob);
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("The selected photo could not be opened."));
    };
    image.src = objectUrl;
  });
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
  const ballot = $("#ballot-form");
  const results = $("#results-panel");
  panel.hidden = false;
  ballot.hidden = true;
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

  if (!appState.paymentsEnabled) {
    $("#vote-kicker").textContent = "PAYMENTS BEING PREPARED";
    $("#vote-title").textContent = "M-PESA checkout is being configured.";
    $("#vote-description").textContent = "The awards team is preparing secure paid voting. Please check back shortly.";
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
  ballot.hidden = false;
  $("#paid-vote-form").hidden = !selectedPurchaseNominee;
  $("#payment-status-panel").hidden = !activePaymentId;
  $("#ballot-categories").innerHTML = groups.map((group, index) =>
    '<section class="ballot-category"><div class="ballot-category-heading"><span>' +
    String(index + 1).padStart(2, "0") + ' / ' + escapeHtml(group.category.title) +
    '</span><small>' + group.nominees.length + (group.nominees.length === 1 ? " nominee" : " nominees") + '</small></div>' +
    '<div class="paid-nominee-grid">' + group.nominees.map((nominee) => {
    const initials = String(nominee.name || "MMU").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
      const image = nominee.profileImageUrl
        ? '<img src="' + escapeHtml(nominee.profileImageUrl) + '" alt="" loading="lazy">'
        : '<span class="paid-nominee-initials" aria-hidden="true">' + escapeHtml(initials) + '</span>';
      return '<article class="paid-nominee-card"><div class="paid-nominee-photo">' + image + '</div>' +
        '<div class="paid-nominee-copy"><h4>' + escapeHtml(nominee.name) + '</h4>' +
        '<p>' + escapeHtml(nominee.affiliation) + '</p>' +
        '<a href="' + escapeHtml(nominee.shareUrl || ("/nominee/" + nominee.id)) + '">View profile ↗</a>' +
        '<button type="button" class="buy-votes-button" data-buy-nominee="' + escapeHtml(nominee.id) + '">Buy votes · KSh 10 each</button>' +
        '</div></article>';
    }).join("") + '</div></section>'
  ).join("");
}

let selectedPurchaseNominee = null;
let activePaymentId = "";
let purchaseIdempotencyKey = "";
let paymentPollTimer = null;
let paymentPollAttempts = 0;

function selectPurchaseNominee(nomineeId) {
  const nominee = appState.nominees.find((item) => item.id === nomineeId);
  if (!nominee || activePaymentId || purchaseIdempotencyKey) return;
  selectedPurchaseNominee = nominee;
  const category = appState.categories.find((item) => item.id === nominee.category);
  $("#purchase-nominee-id").value = nominee.id;
  $("#purchase-nominee-name").textContent = nominee.name;
  $("#purchase-category").textContent = category?.title || "MMU Awards";
  $("#paid-vote-form").hidden = false;
  $("#payment-status-panel").hidden = true;
  $("#vote-quantity").value = "1";
  updateVoteTotal();
  $("#paid-vote-form").scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "center"
  });
}

function updateVoteTotal() {
  const input = $("#vote-quantity");
  const quantity = Math.max(1, Math.min(100, Number(input.value) || 1));
  const price = Number(appState?.votePriceKes) || 10;
  $("#vote-total").textContent = "KSh " + (quantity * price).toLocaleString("en-KE");
}

function showPaymentStatus(payment) {
  const panel = $("#payment-status-panel");
  const title = $("#payment-status-title");
  const copy = $("#payment-status-copy");
  const check = $("#check-payment-status");
  const submit = $("#mpesa-pay-button");

  panel.hidden = false;
  if (payment.status === "paid") {
    title.textContent = "Payment confirmed.";
    copy.textContent = payment.quantity + " vote" + (payment.quantity === 1 ? "" : "s") +
      " for " + payment.nomineeName + " have been recorded. M-PESA receipt: " + payment.receipt + ".";
    check.hidden = true;
    submit.disabled = true;
    submit.querySelector("span").textContent = "Votes recorded";
    $("#payment-message").textContent = "Thank you. Your paid votes have been added.";
    $("#payment-message").className = "form-feedback success";
    if (paymentPollTimer) clearTimeout(paymentPollTimer);
    activePaymentId = "";
    purchaseIdempotencyKey = "";
    return;
  }

  if (payment.status === "failed") {
    title.textContent = "Payment not completed.";
    copy.textContent = payment.message || "M-PESA did not complete this payment. You may try again.";
    check.hidden = true;
    submit.disabled = false;
    submit.querySelector("span").textContent = "Try M-PESA again";
    $("#payment-message").textContent = "No votes were added. A new payment can be started.";
    $("#payment-message").className = "form-feedback error";
    activePaymentId = "";
    purchaseIdempotencyKey = "";
    return;
  }

  if (payment.status === "review") {
    title.textContent = "Payment needs a manual check.";
    copy.textContent = payment.message || "The payment details need reconciliation. Please contact the awards team before trying another payment.";
    check.hidden = true;
    submit.disabled = true;
    submit.querySelector("span").textContent = "Awaiting staff review";
    $("#payment-message").textContent = "Do not pay again for this order until the awards team has checked it.";
    $("#payment-message").className = "form-feedback error";
    return;
  }

  title.textContent = "Waiting for M-PESA confirmation.";
  copy.textContent = "Check your phone and complete the M-PESA prompt. Your votes will only be counted after payment is confirmed.";
  check.hidden = false;
  submit.disabled = true;
  submit.querySelector("span").textContent = "Payment request sent";
}

async function checkPaymentStatus() {
  if (!activePaymentId) return;
  try {
    const payment = await requestJson("/api/payments/" + encodeURIComponent(activePaymentId));
    showPaymentStatus(payment);
    if (["paid", "failed", "review"].includes(payment.status)) return;
    if (paymentPollAttempts < 18) {
      paymentPollAttempts += 1;
      paymentPollTimer = setTimeout(checkPaymentStatus, 5000);
    } else {
      $("#payment-status-copy").textContent = "Still awaiting M-PESA confirmation. You can check again manually. Do not start another payment for this purchase.";
      $("#check-payment-status").hidden = false;
    }
  } catch (error) {
    $("#payment-status-copy").textContent = error.message;
    $("#check-payment-status").hidden = false;
  }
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

$("#nominee-grid").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-native-share], [data-copy-share]");
  if (!button) return;
  const card = button.closest(".nominee-card");
  const feedback = card?.querySelector(".nominee-share-message");
  const url = button.dataset.url;
  if (!url) return;
  try {
    if (button.hasAttribute("data-native-share") && navigator.share) {
      await navigator.share({ title: button.dataset.title, text: button.dataset.text, url });
      if (feedback) feedback.textContent = "Share options opened.";
      return;
    }
    await navigator.clipboard.writeText(url);
    if (feedback) feedback.textContent = "Nominee profile link copied.";
  } catch (error) {
    if (error.name !== "AbortError" && feedback) feedback.textContent = "Sharing is unavailable here. Copy the profile link from your browser address bar.";
  }
});

function preselectSharedNominee() {
  const nomineeId = new URLSearchParams(window.location.search).get("nominee");
  if (!nomineeId || appState?.phase !== "voting" || !appState.paymentsEnabled) return;
  const button = [...$("#ballot-categories").querySelectorAll("[data-buy-nominee]")]
    .find((item) => item.dataset.buyNominee === nomineeId);
  if (button) button.click();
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
      : "Choose a nominee and purchase votes through M-PESA. Each vote costs KSh 10."
  renderNomination();
  renderNominees();
  renderBallot();
  preselectSharedNominee();
}

async function refreshState() {
  appState = await requestJson("/api/state");
  renderCategories();
  applyPhase();
}

let nomineePhotoPreviewUrl = "";

$("#nominee-photo").addEventListener("change", (event) => {
  const file = event.currentTarget.files?.[0];
  const preview = $("#nominee-photo-preview");
  const image = $("#nominee-photo-preview-image");
  if (nomineePhotoPreviewUrl) URL.revokeObjectURL(nomineePhotoPreviewUrl);
  nomineePhotoPreviewUrl = "";
  if (!file) {
    preview.hidden = true;
    image.removeAttribute("src");
    return;
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
    event.currentTarget.value = "";
    preview.hidden = true;
    $("#nomination-message").textContent = "Choose a JPEG, PNG or WebP photo no larger than 8 MB.";
    $("#nomination-message").className = "form-feedback error";
    return;
  }
  nomineePhotoPreviewUrl = URL.createObjectURL(file);
  image.src = nomineePhotoPreviewUrl;
  preview.hidden = false;
  $("#nomination-message").textContent = "Photo selected. Confirm that the nominee has permitted its publication.";
  $("#nomination-message").className = "form-feedback";
});

$("#nomination-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const message = $("#nomination-message");
  const values = new FormData(form);
  const photoFile = values.get("photo");
  message.textContent = "";
  button.disabled = true;
  button.querySelector("span").textContent = "Sending nomination…";
  try {
    const profileImageData = photoFile instanceof File && photoFile.size ? await optimiseNomineePhoto(photoFile) : null;
    const publicProfileConsent = values.get("photoConsent") === "on";
    if (profileImageData && !publicProfileConsent) {
      throw new Error("Confirm that the nominee has permitted their photo to appear on a public, shareable profile.");
    }
    const result = await requestJson("/api/nominations", {
      method: "POST",
      body: JSON.stringify({
        category: values.get("category"),
        name: values.get("name"),
        affiliation: values.get("affiliation"),
        reason: values.get("reason"),
        consent: values.get("consent") === "on",
        publicProfileConsent,
        profileImageData
      })
    });
    message.textContent = result.message;
    message.className = "form-feedback success";
    form.reset();
    $("#reason-count").textContent = "0";
    $("#nominee-photo-preview").hidden = true;
    $("#nominee-photo-preview-image").removeAttribute("src");
    if (nomineePhotoPreviewUrl) URL.revokeObjectURL(nomineePhotoPreviewUrl);
    nomineePhotoPreviewUrl = "";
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

$("#ballot-categories").addEventListener("click", (event) => {
  const button = event.target.closest("[data-buy-nominee]");
  if (button) selectPurchaseNominee(button.dataset.buyNominee);
});

$("#change-purchase-nominee").addEventListener("click", () => {
  if (activePaymentId || purchaseIdempotencyKey) return;
  selectedPurchaseNominee = null;
  $("#paid-vote-form").reset();
  $("#paid-vote-form").hidden = true;
  $("#payment-status-panel").hidden = true;
  $("#payment-message").textContent = "";
});

$("#vote-quantity").addEventListener("input", updateVoteTotal);

$("#paid-vote-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedPurchaseNominee) return;
  const form = event.currentTarget;
  const button = $("#mpesa-pay-button");
  const quantity = Number($("#vote-quantity").value);
  const phoneNumber = $("#mpesa-phone").value.trim();
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    $("#payment-message").textContent = "Choose between 1 and 100 votes.";
    $("#payment-message").className = "form-feedback error";
    return;
  }
  if (!phoneNumber) {
    $("#payment-message").textContent = "Enter the phone number that should receive the M-PESA prompt.";
    $("#payment-message").className = "form-feedback error";
    $("#mpesa-phone").focus();
    return;
  }
  const amount = quantity * (Number(appState.votePriceKes) || 10);
  if (!window.confirm("Buy " + quantity + " vote" + (quantity === 1 ? "" : "s") + " for " +
    selectedPurchaseNominee.name + " at KSh " + amount.toLocaleString("en-KE") +
    "? An M-PESA prompt will be sent to " + phoneNumber + ".")) return;

  if (!purchaseIdempotencyKey) purchaseIdempotencyKey = crypto.randomUUID();
  button.disabled = true;
  button.querySelector("span").textContent = "Sending M-PESA prompt…";
  $("#payment-message").textContent = "Contacting M-PESA securely…";
  $("#payment-message").className = "form-feedback";
  try {
    const response = await requestJson("/api/payments/mpesa/stkpush", {
      method: "POST",
      body: JSON.stringify({
        nomineeId: selectedPurchaseNominee.id,
        quantity,
        phoneNumber,
        idempotencyKey: purchaseIdempotencyKey
      })
    });
    activePaymentId = response.paymentId;
    paymentPollAttempts = 0;
    if (paymentPollTimer) clearTimeout(paymentPollTimer);
    showPaymentStatus(response);
    checkPaymentStatus();
  } catch (error) {
    if (error.status && error.status < 500) purchaseIdempotencyKey = "";
    button.disabled = false;
    button.querySelector("span").textContent = "Retry payment check";
    $("#payment-message").textContent = error.status ? error.message : "We could not confirm the request reached the server. Retry this same purchase to check its existing status; do not start a new purchase." ;
    $("#payment-message").className = "form-feedback error";
  }
});

$("#check-payment-status").addEventListener("click", () => {
  paymentPollAttempts = 0;
  if (paymentPollTimer) clearTimeout(paymentPollTimer);
  checkPaymentStatus();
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
