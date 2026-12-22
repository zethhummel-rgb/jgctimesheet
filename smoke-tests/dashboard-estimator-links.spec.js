const {test,expect}=require('@playwright/test');
const {directoryState,serveDirectory}=require('./fixtures/job-readability-fixture');
test('Dashboard new quote route creates one draft through the existing quote workflow',async({page})=>{
 await page.clock.setFixedTime(new Date("2026-12-31T23:59:59-05:00"));
 const state=directoryState();const captures=await serveDirectory(page,state);
 await page.goto('/estimating/index.html?dev=1&newQuote=1');
 await expect(page.getByRole('tab',{name:/Details/})).toBeVisible();
 await expect(page).not.toHaveURL(/newQuote/);
 await expect.poll(()=>captures.writes.at(-1)?.quotes.length).toBe(state.quotes.length+1);
 expect(captures.writes.at(-1).settings.nextQuoteNumber).toBe(state.settings.nextQuoteNumber+1);
 await page.waitForTimeout(700);
 expect(captures.writes.at(-1).quotes.length).toBe(state.quotes.length+1);
});
test('Dashboard quotes link opens quote library directly',async({page})=>{
 await serveDirectory(page,directoryState());await page.goto('/estimating/index.html?dev=1&view=quotes');
 await expect(page.getByRole('textbox',{name:'Search quotes'})).toBeVisible();
});

test("new proposals use Toronto midnight for the date and annual number", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-01-01T04:59:59Z"));
  const state = directoryState();
  const captures = await serveDirectory(page, state);
  for (const [time, date, number] of [
    ["2027-01-01T04:59:59Z", "2026-12-31", "JGC-Q-2026-0902"],
    ["2027-01-01T05:00:00Z", "2027-01-01", "JGC-Q-2027-001"],
  ]) {
    await page.clock.setFixedTime(new Date(time));
    await page.goto("/estimating/index.html?dev=1&newQuote=1");
    await expect.poll(() => captures.writes.at(-1)?.quotes[0].number).toBe(number);
    expect(captures.writes.at(-1).quotes[0].quoteDate).toBe(date);
  }
});
