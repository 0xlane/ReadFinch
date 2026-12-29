import { writeFile } from "node:fs/promises";

// Playwright's page screenshot can restore an old viewport during panelResize,
// leaving a frameless window and its renderer at different sizes on Windows.
export async function capturePanel(app, page, file) {
  await page.waitForFunction(
    async () => {
      // Allow the content ResizeObserver, the next frame's IPC and the
      // native resize to take effect before reading the compositor surface.
      const width = innerWidth;
      const height = innerHeight;
      for (let i = 0; i < 3; i++) {
        await new Promise(requestAnimationFrame);
        if (innerWidth !== width || innerHeight !== height) return false;
      }
      return true;
    },
    undefined,
    { timeout: 3000 },
  );
  const win = await app.browserWindow(page);
  try {
    const png = await win.evaluate(async (window) =>
      (await window.webContents.capturePage()).toPNG().toString("base64"),
    );
    await writeFile(file, Buffer.from(png, "base64"));
  } finally {
    await win.dispose();
  }
}
