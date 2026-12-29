import { setTimeout as delay } from "node:timers/promises";

// Poll outside the page. A Promise returned by an async waitForFunction
// predicate is truthy before the snapshot has been checked.
export async function waitForConfig(page, matches, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do {
    const { config } = await page.evaluate(() =>
      window.readfinch.call("snapshot"),
    );
    if (matches(config)) return;
    await delay(50);
  } while (Date.now() < deadline);
  throw Error("Timed out waiting for saved configuration");
}
