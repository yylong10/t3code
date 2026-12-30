import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { PrivacyProtectionSettings } from "./PrivacyProtectionSettings";

it("shows all five locked privacy switches off", async () => {
  await using _screen = await render(<PrivacyProtectionSettings />);
  for (const name of [
    "Product usage analytics",
    "Connection diagnostics uploads",
    "Agent activity sharing",
    "Agent feedback uploads",
    "Mobile crash report uploads",
  ]) {
    const control = page.getByRole("switch", { name, exact: true });
    await expect.element(control).toBeDisabled();
    await expect.element(control).not.toBeChecked();
  }
  await expect.element(page.getByText("Privacy protection", { exact: true })).toBeVisible();
});

it("shows Chinese privacy labels and the locked status", async () => {
  await using _screen = await render(<PrivacyProtectionSettings />, { locale: "zh" });
  await expect.element(page.getByText("隐私保护", { exact: true })).toBeVisible();
  const control = page.getByRole("switch", { name: "产品使用统计", exact: true });
  await expect.element(control).toBeDisabled();
  await expect.element(control).not.toBeChecked();
});
