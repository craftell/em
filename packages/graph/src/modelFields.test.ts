import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { MODEL_FIELDS } from "./modelFields.js";

/** `Owner.field`, and `Owner.field[order]` for a list, for every type the diff reads through from the parsed model. */
function modelFields(): string[] {
  const entry = fileURLToPath(new URL("../../parser/src/types.ts", import.meta.url));
  const program = ts.createProgram([entry], { strict: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry)!;
  const declarations = new Map(source.statements.filter(ts.isTypeAliasDeclaration).map((node) => [node.name.text, node]));
  const found = new Set<string>();
  const seen = new Set<ts.Type>();
  const walk = (type: ts.Type, owner: string) => {
    for (const property of checker.getPropertiesOfType(type)) {
      const key = `${owner}.${property.name}`;
      found.add(key);
      // An omitted field is not read through, so what it holds needs no decision of its own.
      const decision = (MODEL_FIELDS as Record<string, unknown>)[key];
      if (typeof decision === "object") {
        if (checker.isArrayType(checker.getNonNullableType(checker.getTypeOfSymbol(property)))) found.add(`${key}[order]`);
        continue;
      }
      let value = checker.getNonNullableType(checker.getTypeOfSymbol(property));
      if (checker.isArrayType(value)) {
        found.add(`${key}[order]`);
        value = checker.getTypeArguments(value as ts.TypeReference)[0];
      }
      const objects = (value.isUnion() ? value.types : [value]).filter((item) => checker.getPropertiesOfType(item).length && item.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection) && !checker.isArrayType(item));
      for (const object of objects) {
        if (seen.has(object)) continue;
        seen.add(object);
        const name = (object.aliasSymbol ?? object.symbol)?.name;
        walk(object, name && !name.startsWith("__") ? name : key);
      }
    }
  };
  walk(checker.getTypeAtLocation(declarations.get("EventModelProject")!), "EventModelProject");
  return [...found].sort();
}

// Intent: every field of the model is either in the diff or left out for a written reason, and a new one fails here.
it("decides where the diff reports each field of the parsed model, or why it does not", () => {
  expect(Object.keys(MODEL_FIELDS).sort()).toEqual(modelFields());
});
