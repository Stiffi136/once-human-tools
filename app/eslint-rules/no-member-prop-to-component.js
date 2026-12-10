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
 * `transformModules`; details in README, "Qwik pitfalls in this project"):
 *
 *   - `props.a.b`, `store.a.b`, `sig.value.a`, `computed.value.a`, `useXyz().a`, and aliases of
 *     them (`const v = view.value; v.tier`)      -> `_fnSignal`, follows the source: safe
 *   - `part.tier`, `a!.b`, `a.b.c`, `a["b"]`, `list.map(...).length`, `x.find(...)!.v`
 *     where the root is anything else           -> `_wrapProp`: immutable, DANGEROUS
 *   - `a?.b`, `a[0]`, `a[i]`, `a.b()`, `fn(a.b)`, `a.b + 1`, `!!a.b`, `` `${a.b}` ``, `a ?? 0`
 *     -> a normal, mutable prop: safe
 *   - imports, module constants, globals       -> constant: safe
 *
 * Only the first group of the second line is reported.
 */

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
      member:
        '`{{ code }}` is passed as prop `{{ prop }}` to <{{ component }}>. The Qwik optimizer can mark a member access like this as an immutable prop: the child then keeps the first value when the slot, tab or item changes. Copy the value to a local const (`const {{ suggestion }} = {{ code }}`) and pass that, and/or set a `key` per slot or item. See README, "Qwik pitfalls in this project". If it is safe here, add `// eslint-disable-next-line local/no-member-prop-to-component -- reason`.',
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

    return {
      JSXOpeningElement(/** @type {any} */ element) {
        if (!isComponentName(element.name)) return;
        const component = sourceCode.getText(element.name);
        for (const attr of element.attributes) {
          if (attr.type !== "JSXAttribute") continue;
          if (attr.name.type !== "JSXIdentifier") continue; // namespaced: `bind:value`
          const prop = attr.name.name;
          if (isIgnoredProp(prop)) continue;
          if (attr.value?.type !== "JSXExpressionContainer") continue;
          const expression = attr.value.expression;
          if (!isFrozenMember(expression)) continue;
          const code = sourceCode.getText(unwrap(expression));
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
