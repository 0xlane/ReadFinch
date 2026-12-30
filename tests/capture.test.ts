import test from "node:test";
import assert from "node:assert/strict";
import { captureLabelPosition, capturePixels } from "../src/shared/capture";

test("size and crop stay inside the last pixel on fractional scales", () => {
  const view = { width: 1280, height: 720 };
  for (const ratio of [1, 1.25, 1.5, 1.75, 2]) {
    const image = { width: view.width * ratio, height: view.height * ratio };
    for (let size = 4; size <= 22; size++) {
      const rect = {
        x: view.width - size,
        y: view.height - size,
        width: size,
        height: size,
      };
      const crop = capturePixels(rect, view, image);
      assert.equal(crop.x + crop.width, image.width);
      assert.equal(crop.y + crop.height, image.height);
    }
  }
});

test("size badge stays outside tiny, narrow and edge selections in either drag direction", () => {
  for (const view of [
    { width: 320, height: 200 },
    { width: 1536, height: 864 },
  ]) {
    for (const label of [
      { width: 48.5, height: 23 },
      { width: 145, height: 30.5 },
    ]) {
      for (const x of [0, 6.3, view.width / 2, view.width - 5]) {
        for (const y of [0, 5.25, view.height / 2, view.height - 6]) {
          for (const height of [5, view.height - y]) {
            for (const up of [false, true]) {
              const rect = { x, y, width: 5, height };
              const pos = captureLabelPosition(rect, label, view, up);
              assert.ok(pos);
              const { left, top } = pos;
              assert.ok(
                left >= 0 &&
                  top >= 0 &&
                  left + label.width <= view.width &&
                  top + label.height <= view.height,
              );
              assert.ok(
                left > x + rect.width ||
                  left + label.width < x ||
                  top > y + height ||
                  top + label.height < y,
              );
            }
          }
        }
      }
    }
  }
});
test("the badge disappears when a full-screen selection leaves no room outside", () => {
  const viewport = { width: 1920, height: 1080 };
  assert.equal(
    captureLabelPosition(
      { ...viewport, x: 0, y: 0 },
      { width: 80, height: 25 },
      viewport,
      false,
    ),
    null,
  );
});
