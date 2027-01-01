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
const SELECTOR_TARGET_RE =
  /\.unit\.test\.[jt]sx?$|\.stories\.[jt]sx?$|\/site\/tests\/|^site\/tests\//;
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

const noUnitTestRuntimeRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Ban live servers, subprocess spawns, managed SQLite databases, and real platform runtime/FS layers inside *.unit.test.* files.",
    },
    messages: {
      forbiddenRuntime:
        "Avoid `{{name}}` in `*.unit.test.*`; move runtime I/O tests to `*.integration.test.*` or `*.e2e.test.*`.",
    },
  },
  /** @param {RuleContext} context - Oxlint rule context. */
  create(context) {
    const filename = getFilename(context);
    if (!UNIT_TEST_FILE_RE.test(filename)) {
      return {};
    }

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
};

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

export default {
  meta: {
    name: "devtools",
  },
  rules: {
    "oxlint-disable-format": oxlintDisableFormatRule,
    "no-internal-barrel-reexport": noInternalBarrelReexportRule,
    "no-unit-test-runtime": noUnitTestRuntimeRule,
    "no-prohibited-test-selector": noProhibitedTestSelectorRule,
  },
};
