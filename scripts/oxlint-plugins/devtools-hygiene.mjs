// @ts-check
/**
 * Repository-local Oxlint JS plugin enforcing hygiene invariants that built-in
 * Oxlint rules cannot express directly (issue #206).
 */

/** @typedef {{ start: { line: number; column: number }; end: { line: number; column: number } }} AstLoc */
/** @typedef {{ value: string; loc?: AstLoc }} AstComment */
/**
 * @typedef {{
 *   type: string;
 *   importKind?: string;
 *   loc?: AstLoc;
 *   computed?: boolean;
 *   name?: string;
 *   value?: unknown;
 *   source?: AstNode | null;
 *   property?: AstNode | null;
 *   object?: AstNode | null;
 *   callee?: AstNode | null;
 *   local?: AstNode | null;
 *   imported?: AstNode | null;
 *   id?: AstNode | null;
 *   init?: AstNode | null;
 *   expression?: AstNode | null;
 *   body?: AstNode | AstNode[] | null;
 *   declaration?: AstNode | null;
 *   declarations?: AstNode[];
 *   properties?: AstNode[];
 *   key?: AstNode | null;
 *   specifiers?: AstNode[];
 *   arguments?: AstNode[];
 * }} AstNode
 */
/** @typedef {{ type: string; loc?: AstLoc; value?: { raw?: string; cooked?: string | null } }} TemplateElementNode */
/** @typedef {{ node: AstNode | AstComment | TemplateElementNode; loc?: AstLoc; messageId: string; data?: Record<string, string> }} ReportDescriptor */
/**
 * @typedef {{
 *   filename?: string;
 *   getFilename?: () => string;
 *   sourceCode?: { getAllComments?: () => AstComment[] };
 *   getSourceCode?: () => { getAllComments: () => AstComment[] };
 *   report: (descriptor: ReportDescriptor) => void;
 * }} RuleContext
 */

const DISABLE_DIRECTIVE_RE =
  /^\s*(oxlint-disable(?:-next-line|-line)?)(?:\s+(.*))?$/;
const MIN_RATIONALE_LENGTH = 3;

const BOUNDARY_PATH_PATTERNS = [
  /(?:^|\/)apps\/[^/]+\/src\/index\.ts$/,
  /(?:^|\/)apps\/[^/]+\/src\/app\/index\.ts$/,
  /(?:^|\/)apps\/api\/src\/modules\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/api\/src\/shared\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/cli\/src\/commands\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/cli\/src\/daemon\/index\.ts$/,
  /(?:^|\/)apps\/cli\/src\/shared\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/app\/layouts\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/entities\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/features\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/features\/[^/]+\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/pages\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/pages\/[^/]+\/[^/]+\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/shared\/(?:api|config|lib|ui)\/index\.ts$/,
  /(?:^|\/)apps\/frontend\/src\/shared\/ui\/(?:shadcn|blocks)\/[^/]+\/index\.ts$/,
  /(?:^|\/)packages\/[^/]+\/src\/index\.ts$/,
  /(?:^|\/)packages\/core\/src\/node\/index\.ts$/,
  /(?:^|\/)packages\/db\/src\/schema\/schema\.ts$/,
  /(?:^|\/)packages\/lighthouse\/src\/(?:application|config|contracts|domain)\/index\.ts$/,
];

const UNIT_TEST_FILE_RE = /\.unit\.test\.(?:[cm]?[jt]s|[jt]sx)$/;
const STORY_FILE_RE = /\.stories\.[jt]sx?$/;
const SELECTOR_TARGET_RE =
  /\.unit\.test\.[jt]sx?$|\.stories\.[jt]sx?$|\/site\/tests\/|^site\/tests\//;
const INTERACTION_OBJECTS = new Set(["userEvent", "fireEvent"]);
const EXPRESSION_WRAPPERS = new Set([
  "TSSatisfiesExpression",
  "TSAsExpression",
  "TSTypeAssertion",
  "ParenthesizedExpression",
]);
const SKIP_AST_KEYS = new Set(["parent", "loc", "range", "tokens", "comments"]);
const TEST_ID_QUERY_RE = /^(?:get|find|query)(?:All)?ByTestId$/;
const DATA_TEST_ID_SELECTOR_RE = /\[data-testid\b/;
const ATTR_METHOD_NAMES = new Set([
  "getAttribute",
  "hasAttribute",
  "setAttribute",
  "removeAttribute",
]);
const HTTP_MODULES = new Set(["node:http", "http", "node:https", "https"]);
const CHILD_PROCESS_MODULES = new Set(["node:child_process", "child_process"]);
const CHILD_PROCESS_METHODS = new Set([
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
]);
const PLATFORM_RUNTIME_MODULES = new Set([
  "@effect/platform-bun",
  "@effect/platform-node",
]);
const PLATFORM_RUNTIME_EXPORTS = new Set([
  "BunServices",
  "BunFileSystem",
  "BunChildProcessSpawner",
  "BunRuntime",
  "BunHttpServer",
  "BunHttpClient",
  "BunHttpPlatform",
  "BunSocket",
  "BunSocketServer",
  "BunDatagramSocket",
  "BunTerminal",
  "BunStdio",
  "BunWorker",
  "BunWorkerRunner",
  "BunRedis",
  "BunDns",
  "BunAddressResolver",
  "BunClusterHttp",
  "BunClusterSocket",
  "NodeServices",
  "NodeFileSystem",
  "NodeChildProcessSpawner",
  "NodeChildProcessProxy",
  "NodeRuntime",
  "NodeHttpServer",
  "NodeHttpClient",
  "NodeHttpPlatform",
  "NodeSocket",
  "NodeSocketServer",
  "NodeDatagramSocket",
  "NodeTerminal",
  "NodeStdio",
  "NodeWorker",
  "NodeWorkerRunner",
  "NodeDns",
  "NodeAddressResolver",
  "NodeClusterHttp",
  "NodeClusterSocket",
]);
const PLATFORM_RUNTIME_SUBPATHS = new Set(
  [...PLATFORM_RUNTIME_EXPORTS].map((name) =>
    name.startsWith("Bun")
      ? `@effect/platform-bun/${name}`
      : `@effect/platform-node/${name}`,
  ),
);

/** @param {string} filename - File path to normalize to POSIX separators. */
function normalizeFilename(filename) {
  return filename.replaceAll("\\", "/");
}

/** @param {RuleContext} context - Oxlint rule context. */
function getFilename(context) {
  const raw =
    typeof context.filename === "string"
      ? context.filename
      : typeof context.getFilename === "function"
        ? context.getFilename()
        : "";
  return normalizeFilename(raw);
}

/**
 * @param {RuleContext} context - Oxlint rule context.
 * @returns {AstComment[]} All comments in the linted file.
 */
function getAllComments(context) {
  if (
    context.sourceCode !== undefined &&
    typeof context.sourceCode.getAllComments === "function"
  ) {
    return context.sourceCode.getAllComments();
  }
  if (typeof context.getSourceCode === "function") {
    return context.getSourceCode().getAllComments();
  }
  return [];
}

/**
 * @param {AstNode | null | undefined} node - MemberExpression AST node.
 * @returns {string | null} Static identifier or string-literal property name.
 */
function getPropertyName(node) {
  if (node == null) {
    return null;
  }
  if (node.computed === true) {
    return node.property?.type === "Literal" &&
      typeof node.property.value === "string"
      ? node.property.value
      : null;
  }
  return node.property?.type === "Identifier" &&
    typeof node.property.name === "string"
    ? node.property.name
    : null;
}

const oxlintDisableFormatRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require rule names, canonical prefixes, and `-- <rationale>` on oxlint-disable directives.",
    },
    messages: {
      missingRule:
        "oxlint-disable directives must specify at least one rule name before `-- <rationale>`.",
      eslintPrefix:
        "Use canonical Oxlint rule names without the `eslint/` prefix (`{{rule}}`).",
      missingRationale:
        "oxlint-disable directives must include a `-- <rationale>` explanation (at least 3 characters).",
    },
  },
  /** @param {RuleContext} context - Oxlint rule context. */
  create(context) {
    return {
      Program() {
        for (const comment of getAllComments(context)) {
          const match = DISABLE_DIRECTIVE_RE.exec(comment.value);
          if (match === null) {
            continue;
          }
          const rest = (match.at(2) ?? "").trim();
          const separatorIdx = rest.indexOf("--");
          const rulesPart =
            separatorIdx === -1 ? rest : rest.slice(0, separatorIdx).trim();
          const rationale =
            separatorIdx === -1 ? "" : rest.slice(separatorIdx + 2).trim();

          if (rulesPart.length === 0) {
            context.report({
              node: comment,
              ...(comment.loc === undefined ? {} : { loc: comment.loc }),
              messageId: "missingRule",
            });
            continue;
          }

          const ruleTokens = rulesPart
            .split(/[\s,]+/)
            .map((token) => token.trim())
            .filter(Boolean);
          for (const rule of ruleTokens) {
            if (rule.startsWith("eslint/")) {
              context.report({
                node: comment,
                ...(comment.loc === undefined ? {} : { loc: comment.loc }),
                messageId: "eslintPrefix",
                data: { rule },
              });
            }
          }

          if (rationale.length < MIN_RATIONALE_LENGTH) {
            context.report({
              node: comment,
              ...(comment.loc === undefined ? {} : { loc: comment.loc }),
              messageId: "missingRationale",
            });
          }
        }
      },
    };
  },
};

const noInternalBarrelReexportRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Ban named re-export barrels outside package, Fallow publicFiles, FSD, shadcn/blocks, and schema boundary files.",
    },
    messages: {
      internalBarrel:
        "Avoid named re-export barrels outside approved boundary files; import from the owning module directly.",
    },
  },
  /** @param {RuleContext} context - Oxlint rule context. */
  create(context) {
    const filename = getFilename(context);
    const isAllowed = BOUNDARY_PATH_PATTERNS.some((pattern) =>
      pattern.test(filename),
    );
    if (isAllowed) {
      return {};
    }
    return {
      /** @param {AstNode} node - ExportNamedDeclaration AST node. */
      ExportNamedDeclaration(node) {
        if (node.source != null) {
          context.report({
            node,
            messageId: "internalBarrel",
          });
        }
      },
    };
  },
};

/** @param {AstNode} spec - Import specifier AST node. */
function isNamespaceOrDefault(spec) {
  return (
    (spec.type === "ImportDefaultSpecifier" ||
      spec.type === "ImportNamespaceSpecifier") &&
    typeof spec.local?.name === "string"
  );
}

/**
 * @param {AstNode} spec - Import specifier AST node.
 * @param {string | Set<string>} expected - Allowed imported identifier name(s).
 * @returns {boolean} True when `spec` is a named import matching `expected`.
 */
function matchesNamedImport(spec, expected) {
  if (
    spec.type !== "ImportSpecifier" ||
    typeof spec.imported?.name !== "string"
  ) {
    return false;
  }
  return typeof expected === "string"
    ? spec.imported.name === expected
    : expected.has(spec.imported.name);
}

/**
 * @param {string} source - Module specifier string.
 * @param {AstNode} spec - Import specifier AST node.
 * @param {{ httpDefaultNames: Set<string>; createServerNames: Set<string>; childProcessDefaultNames: Set<string>; spawnSyncNames: Set<string>; runtimeLayerNames: Set<string>; runtimeNamespaceNames: Set<string> }} tracked - Tracked local identifiers.
 * @param {RuleContext} context - Oxlint rule context.
 */
function recordUnitTestImportSpecifier(source, spec, tracked, context) {
  if (spec.importKind === "type") {
    return;
  }
  const localName =
    typeof spec.local?.name === "string" ? spec.local.name : null;
  if (HTTP_MODULES.has(source)) {
    if (isNamespaceOrDefault(spec) && localName !== null) {
      tracked.httpDefaultNames.add(localName);
    } else if (matchesNamedImport(spec, "createServer") && localName !== null) {
      tracked.createServerNames.add(localName);
    }
    return;
  }
  if (CHILD_PROCESS_MODULES.has(source)) {
    if (isNamespaceOrDefault(spec) && localName !== null) {
      tracked.childProcessDefaultNames.add(localName);
    } else if (
      matchesNamedImport(spec, CHILD_PROCESS_METHODS) &&
      localName !== null
    ) {
      tracked.spawnSyncNames.add(localName);
    }
    return;
  }
  if (PLATFORM_RUNTIME_MODULES.has(source)) {
    if (isNamespaceOrDefault(spec) && localName !== null) {
      tracked.runtimeNamespaceNames.add(localName);
    } else if (
      matchesNamedImport(spec, PLATFORM_RUNTIME_EXPORTS) &&
      localName !== null
    ) {
      tracked.runtimeLayerNames.add(localName);
    }
    return;
  }
  if (PLATFORM_RUNTIME_SUBPATHS.has(source)) {
    if (isNamespaceOrDefault(spec) && localName !== null) {
      tracked.runtimeLayerNames.add(localName);
    } else if (matchesNamedImport(spec, "layer")) {
      context.report({
        node: spec,
        messageId: "forbiddenRuntime",
        data: { name: localName ?? "layer" },
      });
    }
  }
}

/**
 * @param {string} description - Rule summary for Oxlint metadata.
 * @param {Record<string, string>} messages - Rule diagnostic message templates.
 * @param {RegExp} filePattern - Filename regex to activate the rule on.
 * @param {(context: RuleContext) => Record<string, (node: AstNode) => void>} createVisitors - Visitor factory.
 */
function createFileScopedRule(
  description,
  messages,
  filePattern,
  createVisitors,
) {
  return {
    meta: {
      type: "problem",
      docs: { description },
      messages,
    },
    /** @param {RuleContext} context - Oxlint rule context. */
    create(context) {
      const filename = getFilename(context);
      if (!filePattern.test(filename)) {
        return {};
      }
      return createVisitors(context);
    },
  };
}

const noUnitTestRuntimeRule = createFileScopedRule(
  "Ban live servers, subprocess spawns, managed SQLite databases, and real platform runtime/FS layers inside *.unit.test.* files.",
  {
    forbiddenRuntime:
      "Avoid `{{name}}` in `*.unit.test.*`; move runtime I/O tests to `*.integration.test.*` or `*.e2e.test.*`.",
  },
  UNIT_TEST_FILE_RE,
  (context) => {
    /** @type {Set<string>} */
    const httpDefaultNames = new Set();
    /** @type {Set<string>} */
    const createServerNames = new Set();
    /** @type {Set<string>} */
    const childProcessDefaultNames = new Set();
    /** @type {Set<string>} */
    const spawnSyncNames = new Set();
    /** @type {Set<string>} */
    const runtimeLayerNames = new Set(PLATFORM_RUNTIME_EXPORTS);
    /** @type {Set<string>} */
    const runtimeNamespaceNames = new Set();

    const tracked = {
      httpDefaultNames,
      createServerNames,
      childProcessDefaultNames,
      spawnSyncNames,
      runtimeLayerNames,
      runtimeNamespaceNames,
    };

    return {
      /** @param {AstNode} node - ImportDeclaration AST node. */
      ImportDeclaration(node) {
        if (node.importKind === "type") {
          return;
        }
        const source =
          node.source != null && typeof node.source.value === "string"
            ? node.source.value
            : "";
        if (!Array.isArray(node.specifiers)) {
          return;
        }
        for (const spec of node.specifiers) {
          recordUnitTestImportSpecifier(source, spec, tracked, context);
        }
      },
      /** @param {AstNode} node - MemberExpression AST node. */
      MemberExpression(node) {
        if (getPropertyName(node) !== "layer") {
          return;
        }
        if (
          node.object?.type === "Identifier" &&
          typeof node.object.name === "string" &&
          runtimeLayerNames.has(node.object.name)
        ) {
          context.report({
            node,
            messageId: "forbiddenRuntime",
            data: { name: `${node.object.name}.layer` },
          });
          return;
        }
        if (
          node.object?.type === "MemberExpression" &&
          node.object.object?.type === "Identifier" &&
          typeof node.object.object.name === "string" &&
          runtimeNamespaceNames.has(node.object.object.name)
        ) {
          const exportName = getPropertyName(node.object);
          if (exportName !== null && PLATFORM_RUNTIME_EXPORTS.has(exportName)) {
            context.report({
              node,
              messageId: "forbiddenRuntime",
              data: { name: `${node.object.object.name}.${exportName}.layer` },
            });
          }
        }
      },
      /** @param {AstNode} node - CallExpression AST node. */
      CallExpression(node) {
        const callee = node.callee;
        if (callee == null) {
          return;
        }
        if (
          callee.type === "MemberExpression" &&
          callee.object?.type === "Identifier" &&
          typeof callee.object.name === "string"
        ) {
          const objName = callee.object.name;
          const propName = getPropertyName(callee);
          if (
            objName === "Bun" &&
            (propName === "serve" ||
              propName === "spawn" ||
              propName === "spawnSync")
          ) {
            context.report({
              node,
              messageId: "forbiddenRuntime",
              data: { name: `Bun.${propName}` },
            });
            return;
          }
          if (
            (httpDefaultNames.has(objName) ||
              objName === "http" ||
              objName === "https") &&
            propName === "createServer"
          ) {
            context.report({
              node,
              messageId: "forbiddenRuntime",
              data: { name: `${objName}.createServer` },
            });
            return;
          }
          if (
            childProcessDefaultNames.has(objName) &&
            propName !== null &&
            CHILD_PROCESS_METHODS.has(propName)
          ) {
            context.report({
              node,
              messageId: "forbiddenRuntime",
              data: { name: `${objName}.${propName}` },
            });
          }
          return;
        }
        if (callee.type === "Identifier" && typeof callee.name === "string") {
          if (callee.name === "createManagedDatabase") {
            context.report({
              node,
              messageId: "forbiddenRuntime",
              data: { name: "createManagedDatabase" },
            });
          } else if (createServerNames.has(callee.name)) {
            context.report({
              node,
              messageId: "forbiddenRuntime",
              data: { name: callee.name },
            });
          } else if (spawnSyncNames.has(callee.name)) {
            context.report({
              node,
              messageId: "forbiddenRuntime",
              data: { name: callee.name },
            });
          }
        }
      },
    };
  },
);

const noProhibitedTestSelectorRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Ban *ByTestId, data-testid, and raw querySelector/querySelectorAll in unit tests, stories, and site tests.",
    },
    messages: {
      testIdQuery:
        "Prefer accessible queries (getByRole, getByLabelText, getByText) over `{{name}}`.",
      dataTestId:
        "Avoid `data-testid` in tests and stories; select elements by accessible role, label, or text.",
      querySelector:
        "Avoid raw `{{name}}` in tests and stories; prefer accessible queries.",
    },
  },
  /** @param {RuleContext} context - Oxlint rule context. */
  create(context) {
    const filename = getFilename(context);
    if (!SELECTOR_TARGET_RE.test(filename)) {
      return {};
    }

    return {
      /** @param {AstNode} node - MemberExpression AST node. */
      MemberExpression(node) {
        const propName = getPropertyName(node);
        if (propName === null) {
          return;
        }
        if (TEST_ID_QUERY_RE.test(propName)) {
          context.report({
            node,
            messageId: "testIdQuery",
            data: { name: propName },
          });
        } else if (
          propName === "querySelector" ||
          propName === "querySelectorAll"
        ) {
          context.report({
            node,
            messageId: "querySelector",
            data: { name: propName },
          });
        }
      },
      /** @param {AstNode} node - CallExpression AST node. */
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee?.type === "Identifier" &&
          typeof callee.name === "string" &&
          TEST_ID_QUERY_RE.test(callee.name)
        ) {
          context.report({
            node,
            messageId: "testIdQuery",
            data: { name: callee.name },
          });
          return;
        }
        const propName =
          callee?.type === "MemberExpression" ? getPropertyName(callee) : null;
        const firstArg = node.arguments?.[0];
        if (
          propName !== null &&
          ATTR_METHOD_NAMES.has(propName) &&
          firstArg?.type === "Literal" &&
          firstArg.value === "data-testid"
        ) {
          context.report({
            node: firstArg,
            messageId: "dataTestId",
          });
        }
      },
      /** @param {{ type: string; loc?: AstLoc; name?: { type?: string; name?: string } | null }} node - JSXAttribute AST node. */
      JSXAttribute(node) {
        if (
          node.name?.type === "JSXIdentifier" &&
          node.name.name === "data-testid"
        ) {
          context.report({
            node,
            messageId: "dataTestId",
          });
        }
      },
      /** @param {AstNode} node - Literal AST node. */
      Literal(node) {
        if (
          typeof node.value === "string" &&
          DATA_TEST_ID_SELECTOR_RE.test(node.value)
        ) {
          context.report({
            node,
            messageId: "dataTestId",
          });
        }
      },
      /** @param {TemplateElementNode} node - TemplateElement AST node. */
      TemplateElement(node) {
        const raw = node.value?.raw;
        if (typeof raw === "string" && DATA_TEST_ID_SELECTOR_RE.test(raw)) {
          context.report({
            node,
            messageId: "dataTestId",
          });
        }
      },
    };
  },
};

/**
 * @param {AstNode} root - Starting AST node.
 * @param {(node: AstNode) => void} visit - Callback invoked for each AST node.
 */
function walkAst(root, visit) {
  /** @param {unknown} current - Candidate child value. */
  const step = (current) => {
    if (current === null || typeof current !== "object") {
      return;
    }
    if (Array.isArray(current)) {
      for (const item of current) {
        step(item);
      }
      return;
    }
    const candidate = /** @type {Record<string, unknown>} */ (current);
    if (typeof candidate.type !== "string") {
      return;
    }
    visit(/** @type {AstNode} */ (candidate));
    for (const [key, value] of Object.entries(candidate)) {
      if (!SKIP_AST_KEYS.has(key)) {
        step(value);
      }
    }
  };
  step(root);
}

/**
 * @param {AstNode | null | undefined} node - Candidate AST node.
 * @returns {AstNode | null} Inner node after stripping TypeScript and paren wrappers.
 */
function unwrapExpression(node) {
  let current = node ?? null;
  while (
    current !== null &&
    EXPRESSION_WRAPPERS.has(current.type) &&
    current.expression != null
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * @param {AstNode | null | undefined} objNode - ObjectExpression AST node.
 * @param {string} keyName - Non-computed property key to locate.
 * @returns {AstNode | null} Matching Property AST node or null.
 */
function findObjectProperty(objNode, keyName) {
  if (
    objNode?.type !== "ObjectExpression" ||
    !Array.isArray(objNode.properties)
  ) {
    return null;
  }
  for (const prop of objNode.properties) {
    if (prop.type !== "Property" || prop.computed === true) {
      continue;
    }
    const matchesIdentifier =
      prop.key?.type === "Identifier" && prop.key.name === keyName;
    const matchesLiteral =
      prop.key?.type === "Literal" && prop.key.value === keyName;
    if (matchesIdentifier || matchesLiteral) {
      return prop;
    }
  }
  return null;
}

/**
 * @param {AstNode} configObj - Story or meta config ObjectExpression.
 * @returns {boolean | null} True when disabled, false when explicitly enabled, or null when unspecified.
 */
function getChromaticSnapshotDisabled(configObj) {
  const paramsNode = findObjectProperty(configObj, "parameters")?.value;
  if (paramsNode == null || typeof paramsNode !== "object") {
    return null;
  }
  const chromaticNode = findObjectProperty(
    /** @type {AstNode} */ (paramsNode),
    "chromatic",
  )?.value;
  if (chromaticNode == null || typeof chromaticNode !== "object") {
    return null;
  }
  const chromatic = /** @type {AstNode} */ (chromaticNode);
  if (
    chromatic.type === "Identifier" &&
    chromatic.name === "chromaticDisableSnapshot"
  ) {
    return true;
  }
  if (chromatic.type === "ObjectExpression") {
    const disableNode = findObjectProperty(chromatic, "disableSnapshot")?.value;
    if (disableNode != null && typeof disableNode === "object") {
      const disable = /** @type {AstNode} */ (disableNode);
      if (disable.type === "Literal" && typeof disable.value === "boolean") {
        return disable.value;
      }
    }
  }
  return null;
}

/**
 * @param {AstNode | AstNode[] | null | undefined} body - Function or play body node.
 * @returns {{ hasDirect: boolean; calls: Set<string> }} Interaction call summary.
 */
function collectInteractionsAndCalls(body) {
  let hasDirect = false;
  /** @type {Set<string>} */
  const calls = new Set();
  if (body == null || Array.isArray(body)) {
    return { hasDirect, calls };
  }
  walkAst(body, (node) => {
    if (node.type !== "CallExpression" || node.callee == null) {
      return;
    }
    if (
      node.callee.type === "MemberExpression" &&
      node.callee.object?.type === "Identifier" &&
      typeof node.callee.object.name === "string" &&
      INTERACTION_OBJECTS.has(node.callee.object.name)
    ) {
      hasDirect = true;
    } else if (
      node.callee.type === "Identifier" &&
      typeof node.callee.name === "string"
    ) {
      if (node.callee.name === "fireEvent") {
        hasDirect = true;
      } else {
        calls.add(node.callee.name);
      }
    }
  });
  return { hasDirect, calls };
}

/**
 * Computes transitive closure of file-local helpers that call `userEvent.*` or `fireEvent.*`.
 * @param {Map<string, AstNode | AstNode[]>} helpers - Map of helper name to body node.
 * @returns {Set<string>} Names of interactive helpers.
 */
function computeInteractiveHelpers(helpers) {
  /** @type {Map<string, { hasDirect: boolean; calls: Set<string> }>} */
  const infoByName = new Map();
  /** @type {Set<string>} */
  const interactive = new Set();

  for (const [name, body] of helpers) {
    const info = collectInteractionsAndCalls(body);
    infoByName.set(name, info);
    if (info.hasDirect) {
      interactive.add(name);
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, info] of infoByName) {
      if (interactive.has(name)) {
        continue;
      }
      for (const callee of info.calls) {
        if (interactive.has(callee)) {
          interactive.add(name);
          changed = true;
          break;
        }
      }
    }
  }

  return interactive;
}

const noChromaticSnapshotOnPlayRule = createFileScopedRule(
  "Require interactive play() stories calling userEvent or fireEvent to disable Chromatic snapshots or use a documented override.",
  {
    snapshotOnPlay:
      "Interactive `play()` stories that invoke `userEvent` or `fireEvent` must set `parameters: { chromatic: chromaticDisableSnapshot }` (`#storybook/modes`), use declarative render-only baselines, or add `// oxlint-disable-next-line devtools/no-chromatic-snapshot-on-play -- <reason>` after blurring focus for prop-unreachable states.",
  },
  STORY_FILE_RE,
  (context) => {
    return {
      /** @param {AstNode} programNode - Program AST node. */
      Program(programNode) {
        if (!Array.isArray(programNode.body)) {
          return;
        }
        /** @type {Map<string, AstNode | AstNode[]>} */
        const helpers = new Map();
        /** @type {AstNode[]} */
        const metaConfigs = [];
        /** @type {AstNode[]} */
        const storyConfigs = [];

        for (const rawStmt of programNode.body) {
          const stmt =
            rawStmt.type === "ExportNamedDeclaration" &&
            rawStmt.declaration != null
              ? rawStmt.declaration
              : rawStmt;
          if (
            stmt.type === "FunctionDeclaration" &&
            typeof stmt.id?.name === "string" &&
            stmt.body != null
          ) {
            helpers.set(stmt.id.name, stmt.body);
          } else if (
            stmt.type === "VariableDeclaration" &&
            Array.isArray(stmt.declarations)
          ) {
            for (const decl of stmt.declarations) {
              const init = unwrapExpression(decl.init);
              if (
                typeof decl.id?.name === "string" &&
                (decl.init?.type === "ArrowFunctionExpression" ||
                  decl.init?.type === "FunctionExpression") &&
                decl.init.body != null
              ) {
                helpers.set(decl.id.name, decl.init.body);
              } else if (
                rawStmt.type === "ExportNamedDeclaration" &&
                init?.type === "ObjectExpression" &&
                findObjectProperty(init, "play") !== null
              ) {
                storyConfigs.push(init);
              }
            }
          }
        }

        walkAst(programNode, (node) => {
          if (
            node.type !== "CallExpression" ||
            node.callee?.type !== "MemberExpression"
          ) {
            return;
          }
          const propName = getPropertyName(node.callee);
          const firstArg = unwrapExpression(node.arguments?.[0]);
          if (firstArg?.type !== "ObjectExpression") {
            return;
          }
          if (propName === "meta") {
            metaConfigs.push(firstArg);
          } else if (propName === "story") {
            storyConfigs.push(firstArg);
          }
        });

        const metaDisablesSnapshots = metaConfigs.some(
          (config) => getChromaticSnapshotDisabled(config) === true,
        );
        const interactiveHelpers = computeInteractiveHelpers(helpers);
        for (const configObj of storyConfigs) {
          const playProp = findObjectProperty(configObj, "play");
          const playValue = playProp?.value;
          if (
            playProp === null ||
            playValue == null ||
            typeof playValue !== "object"
          ) {
            continue;
          }
          const storyDisabled = getChromaticSnapshotDisabled(configObj);
          if (
            storyDisabled === true ||
            (storyDisabled === null && metaDisablesSnapshots)
          ) {
            continue;
          }
          const playFn = /** @type {AstNode} */ (playValue);
          if (playFn.type === "Identifier") {
            if (
              typeof playFn.name === "string" &&
              interactiveHelpers.has(playFn.name)
            ) {
              context.report({
                node: playProp,
                messageId: "snapshotOnPlay",
              });
            }
            continue;
          }
          if (
            playFn.type !== "ArrowFunctionExpression" &&
            playFn.type !== "FunctionExpression"
          ) {
            continue;
          }
          const { hasDirect, calls } = collectInteractionsAndCalls(playFn.body);
          const callsInteractiveHelper = [...calls].some((name) =>
            interactiveHelpers.has(name),
          );
          if (hasDirect || callsInteractiveHelper) {
            context.report({
              node: playProp,
              messageId: "snapshotOnPlay",
            });
          }
        }
      },
    };
  },
);

export default {
  meta: {
    name: "devtools",
  },
  rules: {
    "oxlint-disable-format": oxlintDisableFormatRule,
    "no-internal-barrel-reexport": noInternalBarrelReexportRule,
    "no-unit-test-runtime": noUnitTestRuntimeRule,
    "no-prohibited-test-selector": noProhibitedTestSelectorRule,
    "no-chromatic-snapshot-on-play": noChromaticSnapshotOnPlayRule,
  },
};
