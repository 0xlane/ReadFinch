// Reads data literals from a pinned public Read Frog commit; never executes its code.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import ts from "typescript";
const reference = process.argv[2] ?? ".reference/read-frog";
const revision = process.argv[3] ?? "b2e3a310cc06896fe92a059b0054a49c84cee28b"; // v1.70.0
const commit = execFileSync(
  "git",
  ["-C", reference, "rev-parse", revision + "^{commit}"],
  { encoding: "utf8" },
).trim();
function literal(node) {
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node))
    return literal(node.expression);
  if (ts.isStringLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
  if (ts.isObjectLiteralExpression(node))
    return Object.fromEntries(
      node.properties.map((p) => {
        if (
          !ts.isPropertyAssignment(p) ||
          !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
        )
          throw Error("Unexpected catalog property");
        return [p.name.text, literal(p.initializer)];
      }),
    );
  throw Error("Expected a data literal, got " + ts.SyntaxKind[node.kind]);
}
function readSource(file) {
  return execFileSync("git", ["-C", reference, "show", commit + ":" + file], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
}
// Newer releases publish the data in a separate package. Only inspect the
// two static files from the exact archive recorded by the upstream lockfile.
const dependency = "@read-frog/providers";
const version = JSON.parse(readSource("package.json")).dependencies[dependency];
let archive, provenance;
if (version) {
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw Error("Expected a pinned providers version");
  const lock = readSource("pnpm-lock.yaml");
  const resolution = lock.split("  '" + dependency + "@" + version + "':\n")[1];
  const integrity = resolution?.match(
    /^ +resolution: \{integrity: (sha512-[^}]+)\}/,
  )?.[1];
  const file = join(
    dirname(reference),
    "read-frog-providers-" + version + ".tgz",
  );
  archive = await readFile(file);
  if (
    "sha512-" + createHash("sha512").update(archive).digest("base64") !==
    integrity
  )
    throw Error("The providers archive does not match the pinned lockfile");
  provenance = { dependency, version, integrity };
}
function readConstant(file, name) {
  const source = archive
    ? execFileSync("tar", ["-xOf", "-", file], {
        input: archive,
        encoding: "utf8",
      })
    : readSource(file);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const s of ast.statements)
    if (ts.isVariableStatement(s))
      for (const d of s.declarationList.declarations)
        if (d.name.getText(ast) === name) return literal(d.initializer);
  throw Error("Missing upstream constant: " + name);
}
const modelPath = archive
    ? "package/dist/models.js"
    : "src/utils/constants/models.ts",
  defaultPath = archive
    ? "package/dist/defaults.js"
    : "src/utils/constants/providers.ts";
const models = readConstant(modelPath, "LLM_PROVIDER_MODELS");
const defaults = readConstant(defaultPath, "DEFAULT_LLM_PROVIDER_MODELS");
const localIds = {
  alibaba: "qwen",
  google: "gemini",
  "openai-compatible": "custom",
};
const aliases = Object.fromEntries(
  Object.keys(defaults).map((id) => [localIds[id] ?? id, id]),
);
const providers = Object.fromEntries(
  Object.entries(aliases).map(([id, upstream]) => {
    const ids = models[upstream],
      model = defaults[upstream];
    if (
      !ids?.length ||
      new Set(ids).size !== ids.length ||
      !ids.includes(model.model)
    )
      throw Error("Invalid upstream catalog: " + upstream);
    return [
      id,
      {
        upstream,
        defaultModel: model.model === "use-custom-model" ? "" : model.model,
        customModel: model.isCustomModel,
        models: ids.filter((id) => id !== "use-custom-model"),
      },
    ];
  }),
);
await writeFile(
  "src/shared/provider-catalog.json",
  JSON.stringify(
    {
      source: "https://github.com/mengxi-ream/read-frog",
      commit,
      provenance,
      files: [modelPath, defaultPath],
      providers,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  Object.fromEntries(
    Object.entries(providers).map(([id, p]) => [
      id,
      { defaultModel: p.defaultModel, models: p.models.length },
    ]),
  ),
);
