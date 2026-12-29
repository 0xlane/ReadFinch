import assert from "node:assert/strict";
import test from "node:test";
import { Liquid } from "liquidjs";
import {
  definition,
  presetLayout,
  sampleTemplate,
} from "../src/shared/action-templates";

const liquid = new Liquid({ strictVariables: true, outputEscape: "escape" });

test("preview samples follow retained field IDs, not the first field or a label", () => {
  for (const kind of ["dictionary", "sentence", "polish"] as const) {
    const fields = definition(kind, "en").outputSchema;
    const custom = { ...fields[0], id: "custom" };
    assert.equal(sampleTemplate([custom]), "blank");
    for (const field of fields.slice(1)) {
      assert.equal(sampleTemplate([custom, { ...field, name: "Extra" }]), kind);
    }
  }
});

test("a dictionary needs only term and definition, even after renaming and reordering", () => {
  const fields = definition("dictionary", "en").outputSchema;
  const core = [fields[0], fields[3]].map((f) => ({
    ...f,
    name: f.name + " (custom)",
  }));
  for (const missing of core)
    assert.equal(
      presetLayout(
        "dictionary",
        fields.filter((f) => f.id !== missing.id),
      ),
      undefined,
    );
  const optional = fields.filter(
    (field) => !core.some((f) => f.id === field.id),
  );
  for (let mask = 0; mask < 1 << optional.length; mask++) {
    const parts = optional.filter((_, i) => mask & (1 << i));
    const schema = [...core, ...parts].reverse();
    const layout = presetLayout("dictionary", schema, "en")!;
    const values = Object.fromEntries(schema.map((f) => [f.name, f.id]));
    const html = liquid.parseAndRenderSync(layout, values);
    assert.match(html, /<h2>dictionary-term<\/h2>/);
    assert.match(html, /<p class="definition">dictionary-definition<\/p>/);
    for (const field of optional) {
      const visible =
        parts.includes(field) &&
        (field !== fields[5] || parts.includes(fields[4]));
      assert.equal(
        html.includes(">" + field.id + "<") ||
          html.includes('="' + field.id + '"'),
        visible,
        field.id + " " + mask,
      );
    }
  }
});

test("shortened analysis and editing presets can annotate the selection without a separate original field", () => {
  for (const kind of ["sentence", "polish"] as const) {
    const fields = definition(kind, "zh-CN").outputSchema;
    const marks = fields.find((f) => f.id.endsWith("-annotations"))!;
    assert.equal(
      presetLayout(
        kind,
        fields.filter((f) => f !== marks),
      ),
      undefined,
    );
    const compact = presetLayout(kind, [marks])!;
    const html = liquid.parseAndRenderSync(compact, {
      ctx: { selection: 'She said "hello".' },
      [marks.name]: "[]",
    });
    assert.match(html, /data-original="She said &#34;hello&#34;\."/);
    assert.match(html, /data-marks="\[\]"/);
    assert.doesNotMatch(html, /blockquote|undefined/);
  }
});
