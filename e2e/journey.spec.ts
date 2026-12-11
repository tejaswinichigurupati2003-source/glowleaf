import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";

async function workbook(opts: { badCreatorRef?: boolean } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([
    ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"],
    ["C001", "Riya Kapoor", "riya@creators.in", "Skincare", 10000, 14000],
    ["C002", "Arjun Mehta", "arjun@creators.in", "Skincare", 8000, 9000],
  ]);
  wb.addWorksheet("Invitations").addRows([
    ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"],
    ["INV-001", "C001", "Glow Serum Launch", "1 Reel", "2030-12-15", "manager@brand.in"],
    ["INV-002", opts.badCreatorRef ? "C999" : "C002", "Glow Serum Launch", "1 Reel", "2030-12-15", "manager@brand.in"],
  ]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function upload(page: Page, buffer: Buffer) {
  await page.goto("/");
  await expect(page.getByText("Mode: simulation")).toBeVisible({ timeout: 30_000 }); // tests run with live unavailable; wait for the status check to settle the default
  await page.getByTestId("file").setInputFiles({ name: "roster.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
  await page.getByRole("button", { name: "Upload and validate" }).click();
}

test("upload → product → preview → simulation → evidence", async ({ page }) => {
  await upload(page, await workbook());
  await page.getByTestId("product").fill("Glow Serum");
  await page.getByRole("button", { name: "Validate and preview" }).click();

  const preview = page.getByTestId("preview");
  await expect(preview).toBeVisible();
  await expect(page.getByTestId("exposure")).toHaveText("₹23,000"); // ceiling of max fees, not a budget
  await expect(preview).toContainText("No email has been sent");
  await expect(page.getByTestId("run-status")).toHaveText("uploaded");

  await page.getByRole("button", { name: "Start simulation" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("running");
  await expect(page.getByTestId("invitations").getByRole("row")).toHaveCount(3); // header + 2

  // Mail activity shows each email and each person's progress
  const mail = page.getByTestId("mail-activity");
  await expect(mail).toContainText("Riya Kapoor");
  await expect(mail).toContainText("Email sent, awaiting reply");
  await expect(page.getByTestId("mail-log")).toContainText("[INV-001] Collaboration invitation");
  await expect(page.getByTestId("mail-log").getByText("Sent", { exact: true }).first()).toBeVisible();

  // Open a creator with the keyboard and inspect the thread
  await page.getByRole("button", { name: "Open INV-001" }).focus();
  await page.keyboard.press("Enter");
  const detail = page.getByTestId("detail");
  await expect(detail).toContainText("Riya Kapoor");
  await expect(detail).toContainText("[INV-001] Collaboration invitation");

  await detail.getByRole("button", { name: "Accept offer" }).click();
  await expect(detail.getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await expect(detail).toContainText("Interpreted: accept");
  await expect(detail).toContainText("₹10,000");

  // Counter filters the table; the selected state is visibly highlighted and the control looks clickable
  const confirmed = page.getByTestId("counter-CONFIRMED");
  expect(await confirmed.evaluate((el) => getComputedStyle(el).cursor)).toBe("pointer");
  await confirmed.click();
  await expect(confirmed).toHaveAttribute("aria-pressed", "true");
  await expect(confirmed).toHaveCSS("background-color", "rgb(92, 39, 73)"); // plum fill when active (retries through the colour transition)
  await expect(page.getByTestId("invitations").getByRole("row")).toHaveCount(2);
  await expect(page.getByTestId("invitations")).toContainText("INV-001");
  await expect(page.getByTestId("invitations")).not.toContainText("INV-002");
  await page.getByTestId("counter-DECLINED").click(); // a status with no matches explains itself
  await expect(page.getByTestId("invitations")).toContainText("No declined invitations in this run.");
  await page.getByTestId("counter-CONFIRMED").click();
  await expect(detail).toContainText("Riya Kapoor");
  await page.getByTestId("counter-CONFIRMED").click();

  // Silence path: one reminder at 60 minutes, NO_RESPONSE at 120
  await page.getByRole("button", { name: "+60 min" }).click();
  await page.getByRole("button", { name: "Open INV-002" }).click();
  await expect(detail).toContainText("gentle nudge"); // the reminder is a reply in the same thread
  await page.getByRole("button", { name: "+60 min" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("completed");
  await expect(page.getByTestId("counter-NO_RESPONSE")).toContainText("1");
  await expect(page.getByTestId("counter-CONFIRMED")).toContainText("1");
});

test("invalid workbook shows errors, jumps to the row, and creates no run", async ({ page }) => {
  await upload(page, await workbook({ badCreatorRef: true }));
  const errors = page.getByTestId("validation-errors");
  await expect(errors).toContainText("No creator emails were sent");
  await expect(errors).toContainText("C999");
  await errors.getByRole("button", { name: /not listed on the Creators sheet/ }).click();
  await expect(page.locator("#err-row-Invitations-3")).toBeFocused();
  await expect(page.getByTestId("preview")).toHaveCount(0);
});

test("live mode rejects placeholder addresses and live start is disabled when not configured", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Mode: simulation")).toBeVisible({ timeout: 30_000 }); // tests run with live unavailable; wait for the status check to settle the default
  await page.getByRole("button", { name: "live", exact: true }).click();
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([["creator_id", "name", "email", "niche", "standard_fee", "max_fee"], ["C001", "R", "r@example.com", "x", 1000, 2000]]);
  wb.addWorksheet("Invitations").addRows([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ["INV-001", "C001", "G", "x", "2030-01-01", "m@example.com"]]);
  await page.getByTestId("file").setInputFiles({ name: "r.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(await wb.xlsx.writeBuffer()) });
  await page.getByRole("button", { name: "Upload and validate" }).click();
  await expect(page.getByTestId("validation-errors")).toContainText("Placeholder address is unsuitable for live delivery");
  await expect(page.getByText("Gmail setup pending")).toBeVisible();
});

test("narrow screens have no horizontal page scroll and controls are reachable", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await upload(page, await workbook());
  await page.getByTestId("product").fill("Glow Serum");
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await expect(page.getByTestId("preview")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Start simulation" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("running");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("keyboard: counters toggle with Enter and show a visible focus ring", async ({ page }) => {
  await upload(page, await workbook());
  await page.getByTestId("product").fill("Glow Serum");
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await page.getByRole("button", { name: "Start simulation" }).click();
  const c = page.getByTestId("counter-OPEN");
  await page.getByRole("button", { name: "+60 min" }).focus();
  await page.keyboard.press("Tab"); // real keyboard navigation, so :focus-visible applies
  await expect(c).toBeFocused();
  const outline = await c.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(c).toHaveAttribute("aria-pressed", "true");
});

test("another visitor cannot open someone else's run", async ({ page, browser }) => {
  await upload(page, await workbook());
  await page.getByTestId("product").fill("Glow Serum");
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await expect(page.getByTestId("preview")).toBeVisible();
  const id = await page.evaluate(async () => (await (await fetch("/api/runs")).json()).runs[0].id);
  const other = await browser.newContext();
  const res = await other.request.get(`${page.url()}api/runs/${id}`);
  expect(res.status()).toBe(404);
  await other.close();
});

test("landing explains the product and the sample workbook runs a simulation in two clicks", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Mode: simulation")).toBeVisible({ timeout: 30_000 }); // tests run with live unavailable; wait for the status check to settle the default
  await expect(page.getByRole("heading", { level: 1 })).toContainText("two hours");
  await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Built-in guardrails" })).toBeVisible();
  await expect(page.getByText("INV-001 | CONFIRMED | 12000")).toBeVisible();
  await page.getByRole("button", { name: "Use sample workbook" }).click();
  await expect(page.getByText("Sample workbook loaded")).toBeVisible();
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await expect(page.getByTestId("preview")).toBeVisible();
  await expect(page.getByTestId("exposure")).toHaveText("₹49,000");
});

test("home shows every campaign's performance and opens a campaign from its card", async ({ page }) => {
  await upload(page, await workbook());
  await page.getByTestId("product").fill("Glow Serum");
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await page.getByRole("button", { name: "Start simulation" }).click();
  await page.getByRole("button", { name: "Open INV-001" }).click();
  await page.getByTestId("detail").getByRole("button", { name: "Accept offer" }).click();
  await expect(page.getByTestId("counter-CONFIRMED")).toContainText("1");

  await page.getByRole("button", { name: "+ New upload" }).click(); // back to home, scrolled to the upload form with its file field focused
  await expect(page.getByTestId("file")).toBeInViewport();
  await expect(page.getByTestId("file")).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, 0)); // already on home, scrolled to the top: it must still take you to the form
  await page.getByRole("button", { name: "+ New upload" }).click();
  await expect(page.getByTestId("file")).toBeInViewport();
  const overview = page.getByTestId("overview");
  await expect(overview).toBeVisible();
  await expect(overview).toContainText("Campaign performance");
  await expect(overview.getByText("Creators contacted")).toBeVisible();
  await expect(overview).toContainText("₹10,000 agreed");
  const card = page.getByTestId("campaign-card");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Glow Serum Launch");
  await expect(card).toContainText("1 confirmed");
  await expect(card).toContainText("1 in progress");

  await overview.getByRole("button", { name: "live", exact: true }).click(); // scope filter hides simulation runs
  await expect(page.getByTestId("campaign-card")).toHaveCount(0);
  await overview.getByRole("button", { name: "all", exact: true }).click();

  await page.getByTestId("campaign-card").click();
  await expect(page.getByTestId("run-status")).toHaveText("running");
  await expect(page.getByTestId("counter-CONFIRMED")).toContainText("1");
  await page.getByRole("button", { name: "Glowleaf home" }).click(); // the logo returns to the main screen from a campaign
  await expect(page.getByTestId("overview")).toBeVisible();
  await expect(page.getByTestId("run-status")).toHaveCount(0);
});

test("a second browser opens the same campaigns through a one-time device link", async ({ page, browser }) => {
  await upload(page, await workbook());
  await page.getByTestId("product").fill("Glow Serum");
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await page.getByRole("button", { name: "Start simulation" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("running");

  await page.getByTestId("device-link-open").click();
  const field = page.getByTestId("device-link");
  await expect(field).toHaveValue(/\/join\?t=/);
  const link = await field.inputValue();

  const other = await browser.newContext(); // a different browser profile with no cookies
  const phone = await other.newPage();
  await phone.goto("/");
  await phone.goto(link.replace(/^https?:\/\/[^/]+/, "http://localhost:3101"));
  await expect(phone.getByRole("heading", { name: "Open your campaigns here" })).toBeVisible();
  await phone.getByRole("button", { name: "Open campaigns here" }).click();
  await expect(phone.getByTestId("campaign-card")).toHaveCount(1);
  await expect(phone.getByTestId("campaign-card")).toContainText("Glow Serum Launch");

  // The link works once: a third browser using it is refused.
  const third = await browser.newContext();
  const stranger = await third.newPage();
  await stranger.goto(link.replace(/^https?:\/\/[^/]+/, "http://localhost:3101"));
  await stranger.getByRole("button", { name: "Open campaigns here" }).click();
  await expect(stranger.getByText("expired or was already used")).toBeVisible();
  await other.close(); await third.close();
});

test("a campaign can be deleted with confirmation, and a stranger cannot delete it", async ({ page, browser }) => {
  await upload(page, await workbook());
  await page.getByTestId("product").fill("Glow Serum");
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await page.getByRole("button", { name: "Start simulation" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("running");
  const id = await page.evaluate(async () => (await (await fetch("/api/runs")).json()).runs[0].id);

  const stranger = await browser.newContext(); // a different browser with no cookies
  const denied = await stranger.request.delete(`http://localhost:3101/api/runs/${id}`);
  expect(denied.status()).toBe(404);
  await stranger.close();

  await page.getByTestId("delete-run").click(); // sidebar trash
  const dialog = page.getByTestId("delete-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("This cannot be undone");
  await expect(dialog).toContainText("Glow Serum Launch");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect((await page.request.get(`/api/runs/${id}`)).status()).toBe(200); // cancelling deleted nothing

  await page.getByTestId("delete-campaign").click(); // the same action from the campaign header
  await dialog.getByRole("button", { name: "Delete campaign" }).click();
  await expect(page.getByText("Campaign deleted.")).toBeVisible();
  await expect(page.getByText("No runs yet")).toBeVisible();
  expect((await page.request.get(`/api/runs/${id}`)).status()).toBe(404);
});
