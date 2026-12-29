import assert from "node:assert/strict";
import test from "node:test";
import { Liquid } from "liquidjs";
import {
  definition,
  presetLayout,
  restoredLayout,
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

test("restoring a preset appends extra fields in the current order without duplicating core fields", () => {
  for (const kind of ["dictionary", "sentence", "polish"] as const) {
    const { outputSchema: core, layout } = definition(kind, "en");
    assert.equal(restoredLayout(kind, core, "en"), layout);
    const extra = { ...core[1], id: "usage", name: "Usage <example>" };
    const source = restoredLayout(kind, [...core, extra], "en")!;
    assert.ok(!source.includes(extra.name));
    const html = liquid.parseAndRenderSync(source, {
      ...Object.fromEntries(core.map((f) => [f.name, f.id])),
      ctx: {
        fields: [
          ...core.map((f) => ({ ...f, value: f.id })),
          { id: "score", name: "Score", value: 0 },
          { ...extra, name: "Updated <label>", value: "<tag>" },
          { id: "empty", name: "Not present", value: "" },
          { id: "missing", name: "Not present", value: null },
        ],
      },
    });
    const rows = html.split('class="preset-extras"')[1];
    assert.equal((rows.match(/<section>/g) ?? []).length, 2);
    assert.match(
      rows,
      /<small>Score<\/small><p>0<\/p>[\s\S]*Updated &lt;label&gt;<\/small><p>&lt;tag&gt;<\/p>/,
    );
    assert.doesNotMatch(rows, /Not present/);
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
