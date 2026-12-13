import { expect as check } from "@jest/globals";
import { by, device, element, waitFor } from "detox";
import { TEST_IDS } from "~/constants/test-ids";

const testDuo = process.env.DETOX_SIMULATOR_TYPE === "iPhone Duo" ? it : it.skip;

testDuo("keeps the empty Pantry above Let's Cook when the closed Duo rotates", async () => {
  const home = element(by.id(TEST_IDS.home.screen));
  await waitFor(home).toBeVisible().withTimeout(35000);
  for (const orientation of ["portrait", "landscape", "portrait"] as const) {
    await device.setOrientation(orientation);
    await waitFor(element(by.id(TEST_IDS.home.searchButton)))
      .toBeVisible()
      .withTimeout(10000);
    const root = await home.getAttributes();
    if (!("frame" in root)) throw new Error("Expected one iOS home screen");
    check(root.frame.width > root.frame.height).toBe(orientation === "landscape");
    const message = element(by.text("Buy and add some groceries to your pantry"));
    const action = element(by.label("Let's Cook"));
    await waitFor(message).toBeVisible().withTimeout(10000);
    await waitFor(action).toBeVisible().withTimeout(10000);
    const text = await message.getAttributes();
    const button = await action.getAttributes();
    if (!("frame" in text) || !("frame" in button)) throw new Error("Missing Pantry frames");
    check(text.frame.y + text.frame.height).toBeLessThanOrEqual(button.frame.y);
    await device.takeScreenshot("Duo-" + orientation);
  }
});
