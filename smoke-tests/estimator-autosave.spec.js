const { test, expect } = require("@playwright/test");
const { directoryState, fixtureDate, serveDirectory } = require("./fixtures/job-readability-fixture");

async function openDraft(page, write) {
  const state = directoryState();
  state.jobs = [];
  const quote = state.quotes[0];
  Object.assign(quote, { status: "Draft", project: "Original estimate", sentAt: "", wonAt: "" });
  await serveDirectory(page, state);
  const writes = [];
  await page.route("**/api/state", async route => {
    if (route.request().method() !== "PUT") return route.fallback();
    writes.push(route.request().postDataJSON().state);
    if (write) await write(route, writes.length);
    else await route.fulfill({ json: { saved: true, updatedAt: fixtureDate } });
  });
  await page.clock.install({ time: new Date(fixtureDate) });
  await page.clock.pauseAt(new Date(fixtureDate).getTime() + 1000);
  await page.goto("/estimating/index.html?dev=1&view=quotes&quote=" + quote.id);
  await page.getByRole("tab", { name: /Details/ }).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  return { writes, project: page.getByRole("textbox", { name: /Project name/ }) };
}

test("Estimate Desk skips reverted edits and combines nearby edits", async ({ page }) => {
  const { project, writes } = await openDraft(page);
  await project.fill("Temporary value");
  await page.clock.runFor(500);
  await project.fill("Original estimate");
  await page.clock.runFor(2000);
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect(writes).toHaveLength(0);

  await project.fill("First edit");
  await page.clock.runFor(900);
  expect(writes).toHaveLength(0);
  await project.fill("Latest edit");
  await page.clock.runFor(900);
  expect(writes).toHaveLength(0);
  await page.clock.runFor(700);
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect(writes.map(state => state.quotes[0].project)).toEqual(["Latest edit"]);
});

test("moving to another Estimate Desk page saves pending edits immediately", async ({ page }) => {
  const { project, writes } = await openDraft(page);
  await project.fill("Save before switching tabs");
  await page.getByRole("tab", { name: /Estimate/ }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].quotes[0].project).toBe("Save before switching tabs");
  await page.getByRole("tab", { name: /Details/ }).click();
  await project.fill("Save before leaving quote");
  await page.getByRole("button", { name: /All quotes/ }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].quotes[0].project).toBe("Save before leaving quote");
  await page.clock.runFor(7000);
  expect(writes).toHaveLength(2);
});

test("editing back to the previous value while a save is running still saves the final choice", async ({ page }) => {
  let release;
  const firstSave = new Promise(resolve => { release = resolve; });
  const { project, writes } = await openDraft(page, async (route, count) => {
    if (count === 1) await firstSave;
    await route.fulfill({ json: { saved: true, updatedAt: fixtureDate } });
  });
  await project.fill("In-flight edit");
  await page.clock.runFor(1600);
  await expect.poll(() => writes.length).toBe(1);
  await project.fill("Original estimate");
  await page.getByRole("tab", { name: /Estimate/ }).click();
  expect(writes).toHaveLength(1);
  release();
  await page.clock.runFor(2000);
  await expect.poll(() => writes.length).toBe(2);
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect(writes.map(state => state.quotes[0].project)).toEqual(["In-flight edit", "Original estimate"]);
});

test("a rejected Estimate Desk save keeps the latest edit for explicit retry", async ({ page }) => {
  const { project, writes } = await openDraft(page, async (route, count) => {
    await route.fulfill(count === 1
      ? { status: 409, json: { error: "The estimate changed in another browser." } }
      : { json: { saved: true, updatedAt: fixtureDate } });
  });
  await project.fill("First attempt");
  await page.clock.runFor(1600);
  await expect(page.getByRole("button", { name: "Retry saving estimate" })).toHaveAttribute("title", /another browser/);
  await project.fill("Latest local value");
  await page.getByRole("tab", { name: /Estimate/ }).click();
  await page.clock.runFor(7000);
  expect(writes).toHaveLength(1);
  await page.getByRole("button", { name: "Retry saving estimate" }).click();
  await expect(page.getByText("All changes saved")).toBeVisible();
  expect(writes.map(state => state.quotes[0].project)).toEqual(["First attempt", "Latest local value"]);
});

test("the link back to JGC Portal waits for the Estimate Desk save", async ({ page }) => {
  let release;
  const confirmation = new Promise(resolve => { release = resolve; });
  const { project, writes } = await openDraft(page, async route => {
    await confirmation;
    await route.fulfill({ json: { saved: true, updatedAt: fixtureDate } });
  });
  await page.route("**/admin.html?tab=summary", route => route.fulfill({ contentType: "text/html", body: "<h1>Mock Portal</h1>" }));
  await project.fill("Save before leaving Estimate Desk");
  await page.getByRole("link", { name: "JGC Portal" }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(new URL(page.url()).pathname).toContain("/estimating/");
  expect(writes[0].quotes[0].project).toBe("Save before leaving Estimate Desk");
  release();
  await expect(page.getByRole("heading", { name: "Mock Portal" })).toBeVisible();
});
