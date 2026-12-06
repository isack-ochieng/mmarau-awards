import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.js";

async function withServer(settings, run) {
  const server = createApp({ settings });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

async function call(base, path, { method = "GET", body, token } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: "Bearer " + token } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  return { status: response.status, body: await response.json() };
}

test("nomination review, one-vote rule, and closed results work through the API", async () => {
  const settings = {
    phase: "nominations",
    electionId: "test-election",
    emailDomain: "mmu.ac.ke",
    voterHashSecret: "a-test-only-secret-with-more-than-32-characters",
    adminToken: "review-test-token"
  };
  await withServer(settings, async (base) => {
    const nomination = {
      category: "influential",
      name: "Amina Student",
      affiliation: "Student leader",
      reason: "Brings people together.",
      consent: true
    };
    assert.equal((await call(base, "/api/nominations", { method: "POST", body: nomination })).status, 201);
    assert.equal((await call(base, "/api/admin/nominations")).status, 401);

    const pending = await call(base, "/api/admin/nominations", { token: settings.adminToken });
    assert.equal(pending.status, 200);
    assert.equal(pending.body.nominations.length, 1);
    const id = pending.body.nominations[0].id;
    assert.equal((await call(base, `/api/admin/nominations/${id}/approve`, { method: "POST", token: settings.adminToken })).status, 200);

    settings.phase = "voting";
    assert.equal((await call(base, "/api/votes", {
      method: "POST",
      body: { email: "student@gmail.com", choices: [{ category: "influential", nomineeId: id }] }
    })).status, 400);
    const ballot = { email: "student@mmu.ac.ke", choices: [{ category: "influential", nomineeId: id }] };
    assert.equal((await call(base, "/api/votes", { method: "POST", body: ballot })).status, 201);
    assert.equal((await call(base, "/api/votes", { method: "POST", body: ballot })).status, 409);
    assert.equal((await call(base, "/api/results")).status, 403);

    settings.phase = "closed";
    const results = await call(base, "/api/results");
    assert.equal(results.status, 200);
    assert.equal(results.body.results[0].votes, 1);
  });
});

test("nomination consent and election phases are enforced", async () => {
  const settings = {
    phase: "nominations",
    electionId: "test-election",
    emailDomain: "mmu.ac.ke",
    voterHashSecret: "a-test-only-secret-with-more-than-32-characters",
    adminToken: "review-test-token"
  };
  await withServer(settings, async (base) => {
    const baseNomination = {
      category: "lecturer",
      name: "Lecturer Name",
      affiliation: "Faculty",
      reason: "Makes learning engaging."
    };
    assert.equal((await call(base, "/api/nominations", { method: "POST", body: { ...baseNomination, consent: false } })).status, 400);
    assert.equal((await call(base, "/api/nominations", { method: "POST", body: { ...baseNomination, consent: true } })).status, 201);
    settings.phase = "closed";
    assert.equal((await call(base, "/api/nominations", { method: "POST", body: { ...baseNomination, consent: true } })).status, 409);
  });
});

test("serves the awards page and security headers", async () => {
  const settings = {
    phase: "nominations",
    electionId: "test-election",
    emailDomain: "",
    voterHashSecret: "",
    adminToken: ""
  };
  await withServer(settings, async (base) => {
    const response = await fetch(base);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Big hearts/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const state = await call(base, "/api/state");
    assert.equal(state.body.votingReady, false);
    assert.equal(state.body.categories.length, 8);
  });
});
