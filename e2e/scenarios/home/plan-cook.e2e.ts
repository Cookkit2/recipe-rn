import { by, device, element, expect, waitFor } from "detox";
import { TEST_IDS } from "~/constants/test-ids";

it("plans three servings of egg rice, lists only missing rice and persists cooking deductions", async () => {
  const tap = async (item: ReturnType<typeof element>) => {
    await waitFor(item).toBeVisible().withTimeout(12000);
    await item.tap();
  };
  const home = element(by.id(TEST_IDS.home.screen));
  await waitFor(home).toBeVisible().withTimeout(35000);
  await tap(element(by.id(TEST_IDS.home.searchButton)));
  await waitFor(element(by.id(TEST_IDS.search.screen)))
    .toBeVisible()
    .withTimeout(20000);
  const search = element(by.id("native-search-input"));
  await waitFor(search).toBeVisible().withTimeout(15000);
  await search.replaceText("Add 6 eggs to my pantry.");
  await element(by.id("search-mode-button")).tap();
  await search.tapReturnKey();
  await waitFor(element(by.text("Added to pantry")))
    .toBeVisible()
    .withTimeout(20000);
  await waitFor(element(by.id(TEST_IDS.search.stopAssistant)))
    .not.toExist()
    .withTimeout(10000);
  await device.disableSynchronization();
  await element(by.id("search-close-button")).tap();
  const quantity = (value: number) =>
    element(by.text(value + " count").withAncestor(by.id(TEST_IDS.home.pantryList)));
  await waitFor(quantity(6)).toBeVisible().withTimeout(15000);
  await device.enableSynchronization();
  const open = element(by.label("Let's Cook"));
  await tap(open);
  await tap(element(by.text("Skip")));
  await tap(open);
  await tap(element(by.label("Meal")));
  await tap(element(by.label("Egg rice")));
  await tap(element(by.label("Increase servings")));
  await waitFor(element(by.label("3 servings")))
    .toBeVisible()
    .withTimeout(10000);
  // UIKit renders the icon in a native navigation bar. Detox may only expose
  // its container, because the accessible label belongs to the UIBarButtonItem.
  const bars = await element(by.type("UINavigationBar")).getAttributes();
  const bar = ("elements" in bars ? bars.elements : [bars]).find(
    (view) => "frame" in view && view.visible && view.frame.width > 0
  );
  if (!bar || !("frame" in bar)) throw new Error("Missing recipe toolbar");
  const { x, y, width, height } = bar.frame;
  await device.tap({ x: x + width - 40, y: y + height / 2 });
  await tap(element(by.id(TEST_IDS.recipe.addToPlanButton)));
  await waitFor(element(by.id(TEST_IDS.recipe.addToPlanButton)))
    .not.toExist()
    .withTimeout(10000);
  await device.launchApp({ newInstance: true });
  await waitFor(home).toBeVisible().withTimeout(30000);
  await tap(element(by.id(TEST_IDS.home.profileButton)));
  await tap(element(by.label("Grocery Lists")));
  await waitFor(element(by.label("Rice, 150 g")))
    .toBeVisible()
    .withTimeout(12000);
  await expect(element(by.text("eggs"))).not.toBeVisible();
  await tap(element(by.label("View recipe for Egg rice")));
  await waitFor(element(by.label("3 servings")))
    .toBeVisible()
    .withTimeout(10000);
  await tap(element(by.label("Start cooking recipe")));
  await tap(element(by.label("Continue")));
  await tap(element(by.label("Continue")));
  await tap(element(by.label("Finish")));
  await waitFor(quantity(3)).toBeVisible().withTimeout(20000);
  await device.launchApp({ newInstance: true });
  await waitFor(quantity(3)).toBeVisible().withTimeout(30000);
});
