import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";

const SECRET = "e2e-owner-secret-0123456789";

async function makeRun(page: import("@playwright/test").Page) {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([["creator_id", "name", "email", "niche", "standard_fee", "max_fee"], ["C001", "Riya", "riya@creators.in", "x", 10000, 14000]]);
  wb.addWorksheet("Invitations").addRows([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ["INV-001", "C001", "Owner Test Campaign", "1 Reel", "2030-12-15", "m@brand.in"]]);
  await page.goto("/");
  await expect(page.getByText("Mode: simulation")).toBeVisible({ timeout: 30_000 }); // tests run with live unavailable; wait for the status check to settle the default
  await page.getByTestId("file").setInputFiles({ name: "r.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from(await wb.xlsx.writeBuffer()) });
  await page.getByRole("button", { name: "Upload and validate" }).click();
  await page.getByTestId("product").fill("Owner Product");
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await page.getByRole("button", { name: "Start simulation" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("running");
}

test("owner view shows every campaign on any device; visitors still see only their own", async ({ page, browser }) => {
  await makeRun(page); // a campaign made in one browser

  const desk = await browser.newContext(); // another browser: no cookies, not the owner
  const d = await desk.newPage();
  await d.goto("/");
  await expect(d.getByText("No runs yet")).toBeVisible();
  await expect(d.getByTestId("campaign-card")).toHaveCount(0); // privacy: not visible without the owner secret

  await d.getByTestId("owner-open").click();
  await d.getByTestId("owner-secret").fill("wrong-secret");
  await d.getByRole("button", { name: "Unlock" }).click();
  await expect(d.getByText("That secret was not accepted.")).toBeVisible();
  await d.getByTestId("owner-secret").fill(SECRET);
  await d.getByRole("button", { name: "Unlock" }).click();

  await expect(d.getByTestId("owner-active")).toBeVisible();
  // The owner sees every workspace's campaigns (other tests share this server), so pick ours by name.
  const mine = d.getByTestId("campaign-card").filter({ hasText: "Owner Test Campaign" });
  await expect(mine).toHaveCount(1);
  await mine.click(); // the owner can open another workspace's run
  await expect(d.getByTestId("run-status")).toHaveText("running");

  // A link made from the owner view unlocks a phone without typing the secret.
  await d.getByTestId("device-link-open").click();
  await expect(d.getByTestId("device-link")).toHaveValue(/\/join\?t=/); // wait for the real link, not the placeholder
  const link = (await d.getByTestId("device-link").inputValue()).replace(/^https?:\/\/[^/]+/, "http://localhost:3101");
  const phone = await (await browser.newContext()).newPage();
  await phone.goto(link);
  await phone.getByRole("button", { name: "Open campaigns here" }).click();
  await expect(phone.getByTestId("owner-active")).toBeVisible();
  await expect(phone.getByTestId("campaign-card").filter({ hasText: "Owner Test Campaign" })).toHaveCount(1);

  // Locking returns the device to its own, empty workspace.
  await d.reload();
  await d.getByRole("button", { name: "Lock" }).click();
  await expect(d.getByTestId("owner-open")).toBeVisible();
  await expect(d.getByTestId("campaign-card")).toHaveCount(0);
  await desk.close();
});
