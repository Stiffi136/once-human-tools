// @ts-check
/**
 * `local/no-member-prop-to-component`
 *
 * Reports a bare member access (`part.tier`, `s.shiny`, `tierRow!.tier`) that is passed as a prop
 * to a component. For such an expression the Qwik optimizer emits `_wrapProp(obj, "prop")`. When
 * `obj` is not a store, a signal or the props of the parent, this is the `_IMMUTABLE` marker: a
 * child that stays in place keeps the first value after the slot, tab or item changes.
 *
 * What the optimizer does with the expression of a prop (Qwik 1.20, checked with
 * `transformModules`; details in docs/development.md, "Qwik pitfalls in this project"):
 *
 *   - `props.a.b`, `store.a.b`, `sig.value.a`, `computed.value.a`, `useXyz().a`, and aliases of
 *     them (`const v = view.value; v.tier`)      -> `_fnSignal`, follows the source: safe
 *   - `part.tier`, `a!.b`, `a.b.c`, `a["b"]`, `list.map(...).length`, `x.find(...)!.v`
 *     where the root is anything else           -> `_wrapProp`: immutable, DANGEROUS
 *   - `a?.b`, `a[0]`, `a[i]`, `a.b()`, `fn(a.b)`, `a.b + 1`, `!!a.b`, `` `${a.b}` ``, `a ?? 0`
 *     -> a normal, mutable prop: safe
 *   - imports, module constants, globals       -> constant: safe
 *   - `const n = names.name;` then `<Child n={n} />`: the optimizer inlines a copy of ONE member
 *     (and a chain of such copies) -> `_wrapProp(names, "name")`: reported like `names.name`.
 *     A copy with a call, `??`, `||`, a template or two member levels is not inlined: safe.
 *     An element or an ancestor with a `key` is not reported for such a copy (list item, key per slot)
 *
 * Only the `_wrapProp` group is reported. Not reported: props named `key`, `ref`, `children`,
 * `*$` (QRL, event handlers) and `ns:name` (`bind:value`), and a member that the `key` of the
 * same element contains too (`key={s.id}` with `data-id={s.id}`: new child when it changes).
 * A `key` that does not contain the value does not count: after a click the child stays and the
 * value changes (the tier buttons of 9876f5a had a `key` per weapon).
 */

import fs from "node:fs";
import path from "node:path";

/** Component names: a capital first letter (`Segmented`) or a member path (`Foo.Bar`). */
const isComponentName = (/** @type {any} */ name) => {
  if (!name) return false;
  if (name.type === "JSXIdentifier") return /^[A-Z]/.test(name.name);
  if (name.type === "JSXMemberExpression") return true;
  return false;
};

/** Props that never carry data for the render of the child. */
const isIgnoredProp = (/** @type {string} */ name) =>
  name === "key" ||
  name === "ref" ||
  name === "children" ||
  name.endsWith("$") || // event handlers and other QRL props (`onClick$`, `onChange$`)
  name.includes(":"); // `bind:value`, `document:onClick$`, `preventdefault:click`

const unwrap = (/** @type {any} */ node) => {
  let n = node;
  while (
    n &&
    (n.type === "TSNonNullExpression" ||
      n.type === "TSAsExpression" ||
      n.type === "TSTypeAssertion" ||
      n.type === "TSSatisfiesExpression")
  ) {
    n = n.expression;
  }
  return n;
};

/** `useStore`, `useSignal`, `useComputed$`, `useContext`, `useResource$`, own hooks. */
const isHookCall = (/** @type {any} */ node) => {
  const n = unwrap(node);
  return (
    n?.type === "CallExpression" &&
    n.callee.type === "Identifier" &&
    /^use[A-Z$]/.test(n.callee.name)
  );
};

/** Name of a static property (`.tier` or `["tier"]`), else null. */
const staticName = (/** @type {any} */ member) => {
  if (!member.computed) {
    return member.property.type === "Identifier" ? member.property.name : null;
  }
  const p = member.property;
  return p.type === "Literal" && typeof p.value === "string" ? p.value : null;
};

/** @type {Map<string, string | null>} */
const fileCache = new Map();
const readSource = (/** @type {string} */ file) => {
  if (!fileCache.has(file)) {
    try {
      fileCache.set(file, fs.readFileSync(file, "utf8"));
    } catch {
      fileCache.set(file, null);
    }
  }
  return fileCache.get(file) ?? null;
};

/** Source file of a relative import (`./x`, `../y`, `~/z` = `src/z`), or null. */
const resolveImport = (
  /** @type {string} */ from,
  /** @type {string} */ source,
) => {
  let base;
  if (source.startsWith(".")) base = path.resolve(path.dirname(from), source);
  else if (source.startsWith("~/")) {
    const marker = `${path.sep}src${path.sep}`;
    const at = from.lastIndexOf(marker);
    if (at < 0) return null;
    base = path.join(from.slice(0, at + marker.length), source.slice(2));
  } else return null;
  for (const candidate of [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    path.join(base, "index.tsx"),
    path.join(base, "index.ts"),
  ]) {
    if (/\.tsx?$/.test(candidate) && readSource(candidate) !== null) {
      return candidate;
    }
  }
  return null;
};

/**
 * An inline component is a plain function (`const SlotGlyph = ({ slot }) => ...`). Qwik calls it
 * in the render of the parent with the current props, so its props are never frozen. Only a
 * `component$` is a child with its own props. `true` only when the declaration was found.
 */
const isInlineInFile = (
  /** @type {string} */ file,
  /** @type {string} */ name,
) => {
  const text = readSource(file);
  if (text === null) return false;
  if (
    new RegExp(
      `(?:^|\\n)(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\b`,
    ).test(text)
  ) {
    return true;
  }
  const decl = new RegExp(
    `(?:^|\\n)(?:export\\s+)?(?:const|let)\\s+${name}\\b(?:\\s*:[^=\\n]+)?\\s*=\\s*`,
  ).exec(text);
  if (!decl) return false; // not found (re-export, ...): treat as a `component$`
  const value = text.slice(
    decl.index + decl[0].length,
    decl.index + decl[0].length + 80,
  );
  return /^(\(|async\b|function\b|[\w$]+\s*=>)/.test(value);
};

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Do not pass a bare member access (`part.tier`) as a prop to a child component; Qwik may freeze it (immutable prop)",
    },
    schema: [],
    messages: {
      alias:
        '`{{ name }}` is a local const that copies `{{ code }}`, and it is passed as prop `{{ prop }}` to <{{ component }}>. The Qwik optimizer inlines such a copy, so the prop is as immutable as `{{ code }}` itself: the child keeps the first value when the value changes and the child stays in place. Compute the value with a call or an operator (`String({{ code }})`, `{{ code }} ?? ""`, a function that returns it), or set a `key` per slot or item on the element. See docs/development.md, "Qwik pitfalls in this project". If it is safe here, add `// eslint-disable-next-line local/no-member-prop-to-component -- reason`.',
      member:
        '`{{ code }}` is passed as prop `{{ prop }}` to <{{ component }}>. The Qwik optimizer can mark a member access like this as an immutable prop: the child then keeps the first value when the slot, tab or item changes. Copy the value to a local const (`const {{ suggestion }} = {{ code }}`) and pass that, and/or set a `key` per slot or item. See docs/development.md, "Qwik pitfalls in this project". If it is safe here, add `// eslint-disable-next-line local/no-member-prop-to-component -- reason`.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    /** @type {Map<any, boolean>} */
    const memo = new Map();

    /** Finds the scope variable of an identifier reference. */
    const findVariable = (/** @type {any} */ id) => {
      /** @type {any} */
      let scope = sourceCode.getScope(id);
      while (scope) {
        const v = scope.set.get(id.name);
        if (v) return v;
        scope = scope.upper;
      }
      return null;
    };

    /** The function is the argument of `component$(...)`. */
    const isComponentFunction = (/** @type {any} */ fn) => {
      const p = fn?.parent;
      return (
        p?.type === "CallExpression" &&
        p.arguments[0] === fn &&
        p.callee.type === "Identifier" &&
        p.callee.name === "component$"
      );
    };

    /**
     * The expression follows a store, a signal or the props of the parent component, or is a
     * constant: no `_wrapProp` freeze. `depth1` limits an alias to one member level (the
     * optimizer inlines `const v = view.value` but not `const p = v.parts[i]`).
     */
    const isReactiveSource = (
      /** @type {any} */ rawNode,
      /** @type {boolean} */ oneLevel,
    ) => {
      const node = unwrap(rawNode);
      if (!node) return false;
      if (node.type === "Identifier") return isSafeIdentifier(node);
      if (isHookCall(node)) return !oneLevel;
      if (node.type === "MemberExpression" && !node.optional) {
        if (oneLevel) {
          const obj = unwrap(node.object);
          if (obj.type !== "Identifier" || !isSafeIdentifier(obj)) return false;
        } else if (!isReactiveSource(node.object, false)) {
          return false;
        }
        return !node.computed || isStableExpression(node.property);
      }
      return false;
    };

    /** Index expression inside a member chain: literals and safe identifiers only. */
    const isStableExpression = (/** @type {any} */ rawNode) => {
      const node = unwrap(rawNode);
      switch (node?.type) {
        case "Literal":
          return true;
        case "Identifier":
          return isSafeIdentifier(node);
        case "TemplateLiteral":
          return node.expressions.every(isStableExpression);
        case "UnaryExpression":
          return isStableExpression(node.argument);
        case "BinaryExpression":
        case "LogicalExpression":
          return (
            isStableExpression(node.left) && isStableExpression(node.right)
          );
        case "ConditionalExpression":
          return (
            isStableExpression(node.test) &&
            isStableExpression(node.consequent) &&
            isStableExpression(node.alternate)
          );
        case "MemberExpression":
          return (
            isStableExpression(node.object) &&
            (!node.computed || isStableExpression(node.property))
          );
        default:
          return false;
      }
    };

    /** Identifier that is a source of reactive data or a constant (see `isReactiveSource`). */
    const isSafeIdentifier = (/** @type {any} */ id) => {
      const variable = findVariable(id);
      if (!variable) return true; // global (`window`, `Math`)
      if (memo.has(variable))
        return /** @type {boolean} */ (memo.get(variable));
      memo.set(variable, false); // guards against cycles
      const result = variable.defs.length > 0 && variable.defs.every(isSafeDef);
      memo.set(variable, result);
      return result;
    };

    const isSafeDef = (/** @type {any} */ def) => {
      switch (def.type) {
        case "ImportBinding":
        case "FunctionName":
        case "ClassName":
          return true;
        case "Parameter":
          // props of `component$`, also destructured
          return isComponentFunction(def.node);
        case "Variable": {
          const decl = def.node; // VariableDeclarator
          if (!decl.init) return false;
          const kind = decl.parent?.kind;
          const topLevel =
            decl.parent?.parent?.type === "Program" ||
            decl.parent?.parent?.type === "ExportNamedDeclaration";
          if (kind !== "const") return false;
          if (topLevel) return true; // module constant
          if (decl.id.type === "Identifier") {
            if (isHookCall(decl.init)) return true;
            return isReactiveSource(decl.init, true); // alias: `const v = view.value`
          }
          // `const { a } = store`, `const [a] = list.value`
          return isReactiveSource(decl.init, false);
        }
        default:
          return false;
      }
    };

    /**
     * The prop value is a bare member chain the optimizer wraps with `_wrapProp`, and the root
     * is not a reactive source. Returns false for every harmless shape.
     */
    const isFrozenMember = (/** @type {any} */ expression) => {
      const top = unwrap(expression);
      if (!top || top.type !== "MemberExpression") return false; // also `ChainExpression` (`a?.b`)
      // `a[0]`, `a[i]` as the last step: a normal prop
      if (staticName(top) === null) return false;
      // walk down to the root; calls and optional links
      /** @type {any} */
      let node = top;
      while (node.type === "MemberExpression") {
        if (node.optional) return false;
        if (node.computed && staticName(node) === null) {
          if (!isStableExpression(node.property)) return true;
        }
        node = unwrap(node.object);
      }
      if (node.type === "Identifier") return !isSafeIdentifier(node);
      if (node.type === "CallExpression") return !isHookCall(node);
      return false; // literals, `this`, ...
    };

    /**
     * A prop that is a local `const` copy of a bare member (`const name = names.name;` then
     * `<Child name={name} />`): the optimizer inlines the alias, so the prop is `_wrapProp(names,
     * "name")` again. Follows a chain of copies (`const b = a`) and returns the member
     * expression behind it, or null. A copy of a deeper chain (`a.b.c`), of a call, of `a ?? b`
     * or of a template is not inlined: the prop is a normal one.
     */
    const aliasedMember = (/** @type {any} */ expression) => {
      let node = unwrap(expression);
      const seen = new Set();
      while (node?.type === "Identifier" && !seen.has(node.name)) {
        seen.add(node.name);
        const def = findVariable(node)?.defs[0];
        if (
          !def ||
          def.type !== "Variable" ||
          def.node.id.type !== "Identifier"
        )
          return null;
        const kind = def.node.parent?.kind;
        const top = def.node.parent?.parent?.type;
        if (
          kind !== "const" ||
          top === "Program" ||
          top === "ExportNamedDeclaration"
        )
          return null;
        node = unwrap(def.node.init);
      }
      if (node?.type !== "MemberExpression" || node.optional) return null;
      if (staticName(node) === null) return null;
      return unwrap(node.object)?.type === "Identifier" ? node : null;
    };

    /** `<SlotGlyph>`: a plain function declared in this file or in the imported file. */
    const isInlineComponent = (/** @type {any} */ name) => {
      if (name.type !== "JSXIdentifier") return false;
      const variable = findVariable(name);
      const def = variable?.defs[0];
      if (!def) return false;
      if (def.type === "FunctionName") return true;
      if (def.type === "Variable") {
        const init = def.node.init;
        return (
          def.node.id.type === "Identifier" &&
          (init?.type === "ArrowFunctionExpression" ||
            init?.type === "FunctionExpression")
        );
      }
      if (def.type === "ImportBinding") {
        const spec = def.node;
        if (
          spec.type !== "ImportSpecifier" &&
          spec.type !== "ImportDefaultSpecifier"
        ) {
          return false;
        }
        const from = resolveImport(context.filename, def.parent.source.value);
        if (!from) return false;
        const exported =
          spec.type === "ImportSpecifier"
            ? (spec.imported.name ?? spec.imported.value)
            : name.name;
        return (
          spec.type === "ImportSpecifier" && isInlineInFile(from, exported)
        );
      }
      return false;
    };

    /**
     * The `key` of the element contains the same expression (`key={`${s.id}`}` and
     * `data-id={s.id}`): the child is a new one whenever the value changes.
     */
    const keyHasValue = (
      /** @type {any} */ element,
      /** @type {string} */ code,
    ) => {
      const keyAttr = element.attributes.find(
        (/** @type {any} */ a) =>
          a.type === "JSXAttribute" &&
          a.name.type === "JSXIdentifier" &&
          a.name.name === "key",
      );
      if (keyAttr?.value?.type !== "JSXExpressionContainer") return false;
      const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(?<![\\w$.])${escaped}(?![\\w$])`).test(
        sourceCode.getText(keyAttr.value.expression),
      );
    };

    /** The element or one of its ancestors has a `key` (a list item, a block per slot). */
    const hasKey = (/** @type {any} */ opening) => {
      for (/** @type {any} */ let n = opening.parent; n; n = n.parent) {
        if (n.type !== "JSXElement") continue;
        if (
          n.openingElement.attributes.some(
            (/** @type {any} */ a) =>
              a.type === "JSXAttribute" &&
              a.name.type === "JSXIdentifier" &&
              a.name.name === "key",
          )
        )
          return true;
      }
      return false;
    };

    return {
      JSXOpeningElement(/** @type {any} */ element) {
        if (!isComponentName(element.name)) return;
        if (isInlineComponent(element.name)) return;
        const component = sourceCode.getText(element.name);
        for (const attr of element.attributes) {
          if (attr.type !== "JSXAttribute") continue;
          if (attr.name.type !== "JSXIdentifier") continue; // namespaced: `bind:value`
          const prop = attr.name.name;
          if (isIgnoredProp(prop)) continue;
          if (attr.value?.type !== "JSXExpressionContainer") continue;
          const written = attr.value.expression;
          // a local const that only copies a bare member (`const n = names.name`): inlined by
          // the optimizer. An element with a `key` is accepted: the practice of this project
          // is a key per slot or item (the child is a new one when the slot changes)
          const copied =
            unwrap(written)?.type === "Identifier"
              ? aliasedMember(written)
              : null;
          if (copied && hasKey(element)) continue;
          const expression = copied ?? written;
          if (!isFrozenMember(expression)) continue;
          const code = sourceCode.getText(unwrap(expression));
          if (keyHasValue(element, code)) continue;
          if (copied) {
            context.report({
              node: attr,
              messageId: "alias",
              data: {
                name: sourceCode.getText(unwrap(written)),
                code,
                prop,
                component,
              },
            });
            continue;
          }
          const last = unwrap(expression).property;
          const lastName = last.type === "Identifier" ? last.name : prop;
          context.report({
            node: attr,
            messageId: "member",
            data: {
              code,
              prop,
              component,
              suggestion: `${lastName}Shown`,
            },
          });
        }
      },
    };
  },
};

export default rule;
