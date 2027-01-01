import { describe, expect, test } from "bun:test";

import plugin from "./devtools-hygiene.mjs";

interface ReportedIssue {
  messageId: string;
  data?: Record<string, string>;
}

function createFakeContext(
  filename: string,
  comments: Array<{ value: string }> = [],
) {
  const reports: ReportedIssue[] = [];
  const context = {
    filename,
    sourceCode: {
      getAllComments: () =>
        comments.map((comment, idx) => ({
          value: comment.value,
          loc: {
            start: { line: idx + 1, column: 0 },
            end: { line: idx + 1, column: comment.value.length },
          },
        })),
    },
    report(issue: ReportedIssue) {
      reports.push(issue);
    },
  };
  return { context, reports };
}

function getRule(name: string) {
  const rule = plugin.rules[name];
  if (!rule) {
    throw new Error(`Missing rule: ${name}`);
  }
  return rule;
}

describe("devtools-hygiene oxlint plugin (Unit)", () => {
  test("exports all five hygiene rules", () => {
    expect(Object.keys(plugin.rules).toSorted()).toEqual([
      "no-chromatic-snapshot-on-play",
      "no-internal-barrel-reexport",
      "no-prohibited-test-selector",
      "no-unit-test-runtime",
      "oxlint-disable-format",
    ]);
  });

  test("oxlint-disable-format validates rule names, prefixes, and rationale", () => {
    const rule = getRule("oxlint-disable-format");
    const { context, reports } = createFakeContext("src/sample.ts", [
      {
        value:
          " oxlint-disable-next-line no-control-regex -- assert ANSI absence",
      },
      { value: " oxlint-disable-next-line no-control-regex" },
      {
        value:
          " oxlint-disable-next-line eslint/no-await-in-loop -- incremental read",
      },
      { value: " oxlint-disable-next-line -- missing rule name" },
      { value: " oxlint-disable-line unicorn/no-thenable -- x" },
      { value: " ordinary comment explaining logic" },
    ]);
    const visitors = rule.create(context);
    visitors.Program?.({});

    expect(reports.map((r) => r.messageId)).toEqual([
      "missingRationale",
      "eslintPrefix",
      "missingRule",
      "missingRationale",
    ]);
  });

  test("no-internal-barrel-reexport allows boundary files and flags internal re-exports", () => {
    const rule = getRule("no-internal-barrel-reexport");
    const allowedFiles = [
      "packages/core/src/index.ts",
      "packages/core/src/node/index.ts",
      "packages/db/src/schema/schema.ts",
      "apps/frontend/src/shared/ui/shadcn/button/index.ts",
      "apps/api/src/modules/lighthouse/index.ts",
    ];
    for (const file of allowedFiles) {
      const { context, reports } = createFakeContext(file);
      const visitors = rule.create(context);
      visitors.ExportNamedDeclaration?.({ source: { value: "./x" } });
      expect(reports).toEqual([]);
    }

    for (const file of [
      "apps/frontend/src/features/demo/ui/barrel.ts",
      "packages/core/src/internal/index.ts",
    ]) {
      const { context, reports } = createFakeContext(file);
      const visitors = rule.create(context);
      visitors.ExportNamedDeclaration?.({ source: null });
      expect(reports).toEqual([]);
      visitors.ExportNamedDeclaration?.({ source: { value: "./x" } });
      expect(reports.map((r) => r.messageId)).toEqual(["internalBarrel"]);
    }
  });

  test("no-unit-test-runtime flags runtime APIs only in *.unit.test.*", () => {
    const rule = getRule("no-unit-test-runtime");

    const integration = createFakeContext("tests/ok.integration.test.ts");
    expect(Object.keys(rule.create(integration.context))).toEqual([]);

    const { context, reports } = createFakeContext("tests/bad.unit.test.ts");
    const visitors = rule.create(context);

    visitors.ImportDeclaration?.({
      source: { value: "node:http" },
      specifiers: [
        { type: "ImportDefaultSpecifier", local: { name: "httpAlias" } },
        {
          type: "ImportSpecifier",
          imported: { name: "createServer" },
          local: { name: "makeServer" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      source: { value: "node:child_process" },
      specifiers: [
        {
          type: "ImportDefaultSpecifier",
          local: { name: "cpDefault" },
        },
        {
          type: "ImportSpecifier",
          imported: { name: "spawnSync" },
          local: { name: "runSync" },
        },
      ],
    });

    visitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "Bun" },
        property: { type: "Identifier", name: "serve" },
        computed: false,
      },
    });
    visitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "Bun" },
        property: { type: "Identifier", name: "spawn" },
        computed: false,
      },
    });
    visitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "httpAlias" },
        property: { type: "Identifier", name: "createServer" },
        computed: false,
      },
    });
    visitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "cpDefault" },
        property: { type: "Identifier", name: "spawnSync" },
        computed: false,
      },
    });
    visitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "cpDefault" },
        property: { type: "Literal", value: "execFileSync" },
        computed: true,
      },
    });
    visitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "Bun" },
        property: { type: "Literal", value: "serve" },
        computed: true,
      },
    });
    visitors.CallExpression?.({
      callee: { type: "Identifier", name: "makeServer" },
    });
    visitors.CallExpression?.({
      callee: { type: "Identifier", name: "runSync" },
    });
    visitors.CallExpression?.({
      callee: { type: "Identifier", name: "createManagedDatabase" },
    });

    expect(reports.map((r) => r.data?.name)).toEqual([
      "Bun.serve",
      "Bun.spawn",
      "httpAlias.createServer",
      "cpDefault.spawnSync",
      "cpDefault.execFileSync",
      "Bun.serve",
      "makeServer",
      "runSync",
      "createManagedDatabase",
    ]);

    for (const ext of ["mts", "cts", "mjs", "cjs"]) {
      const extCtx = createFakeContext(`tests/sample.unit.test.${ext}`);
      expect(Object.keys(rule.create(extCtx.context))).not.toEqual([]);
    }
  });

  test("no-unit-test-runtime flags BunServices.layer and default real-FS/runtime layers in *.unit.test.*", () => {
    const rule = getRule("no-unit-test-runtime");
    const { context, reports } = createFakeContext("tests/leak.unit.test.ts");
    const visitors = rule.create(context);

    visitors.ImportDeclaration?.({
      source: { value: "@effect/platform-bun" },
      specifiers: [
        {
          type: "ImportSpecifier",
          imported: { name: "BunServices" },
          local: { name: "BunRuntime" },
        },
        {
          type: "ImportSpecifier",
          imported: { name: "BunFileSystem" },
          local: { name: "RealFs" },
        },
        {
          type: "ImportSpecifier",
          imported: { name: "BunPath" },
          local: { name: "AllowedPath" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      source: { value: "@effect/platform-bun" },
      specifiers: [
        {
          type: "ImportNamespaceSpecifier",
          local: { name: "BunPlatform" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      source: { value: "@effect/platform-node/NodeFileSystem" },
      specifiers: [
        {
          type: "ImportNamespaceSpecifier",
          local: { name: "NodeFsNs" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      source: { value: "@effect/platform-bun/BunFileSystem" },
      specifiers: [
        {
          type: "ImportSpecifier",
        },
        {
          type: "ImportSpecifier",
          importKind: "type",
          imported: { name: "layer" },
          local: { name: "typeOnlyLayer" },
        },
        {
          type: "ImportSpecifier",
          imported: { name: "layer" },
          local: { name: "bunFsLayer" },
        },
        {
          type: "ImportSpecifier",
          imported: { name: "layer" },
        },
        {
          type: "ImportSpecifier",
          imported: { name: "typeId" },
          local: { name: "bunFsId" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      importKind: "type",
      source: { value: "@effect/platform-bun/BunHttpServer" },
      specifiers: [
        {
          type: "ImportSpecifier",
          imported: { name: "layer" },
          local: { name: "typeOnlyHttpLayer" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      source: { value: "@effect/platform-bun" },
      specifiers: [
        {
          type: "ImportSpecifier",
          imported: { name: "BunHttpServer" },
          local: { name: "BunHttpServer" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      source: { value: "@effect/platform-node" },
      specifiers: [
        {
          type: "ImportSpecifier",
          imported: { name: "NodeRuntime" },
          local: { name: "NodeRuntime" },
        },
      ],
    });
    visitors.ImportDeclaration?.({
      source: { value: "other-pkg/Layer" },
      specifiers: [
        {
          type: "ImportSpecifier",
          imported: { name: "layer" },
          local: { name: "otherPkgLayer" },
        },
      ],
    });

    for (const [objName, propName] of [
      ["BunServices", "layer"],
      ["BunRuntime", "layer"],
      ["RealFs", "layer"],
      ["AllowedPath", "layer"],
      ["NodeFsNs", "layer"],
      ["bunFsId", "layer"],
      ["NodeServices", "layer"],
      ["BunChildProcessSpawner", "layer"],
      ["NodeRuntime", "layer"],
      ["BunServices", "otherProp"],
    ] as const) {
      visitors.MemberExpression?.({
        type: "MemberExpression",
        object: { type: "Identifier", name: objName },
        property: { type: "Identifier", name: propName },
        computed: false,
      });
    }

    visitors.MemberExpression?.({
      type: "MemberExpression",
      object: { type: "Identifier", name: "BunHttpServer" },
      property: { type: "Literal", value: "layer" },
      computed: true,
    });

    // Chained namespace access: flag runtime exports, allow non-runtime exports
    for (const [nsName, exportName, propName] of [
      ["BunPlatform", "BunServices", "layer"],
      ["BunPlatform", "BunFileSystem", "layer"],
      ["BunPlatform", "BunPath", "layer"],
      ["BunPlatform", "BunServices", "otherProp"],
      ["OtherNs", "BunServices", "layer"],
    ] as const) {
      visitors.MemberExpression?.({
        type: "MemberExpression",
        object: {
          type: "MemberExpression",
          object: { type: "Identifier", name: nsName },
          property: { type: "Identifier", name: exportName },
          computed: false,
        },
        property: { type: "Identifier", name: propName },
        computed: false,
      });
    }

    expect(reports.map((r) => r.data?.name)).toEqual([
      "bunFsLayer",
      "layer",
      "BunServices.layer",
      "BunRuntime.layer",
      "RealFs.layer",
      "NodeFsNs.layer",
      "NodeServices.layer",
      "BunChildProcessSpawner.layer",
      "NodeRuntime.layer",
      "BunHttpServer.layer",
      "BunPlatform.BunServices.layer",
      "BunPlatform.BunFileSystem.layer",
    ]);
  });

  test("no-prohibited-test-selector flags *ByTestId, data-testid, and querySelector in target suites", () => {
    const rule = getRule("no-prohibited-test-selector");

    const prod = createFakeContext("apps/frontend/src/app.tsx");
    expect(Object.keys(rule.create(prod.context))).toEqual([]);

    const { context, reports } = createFakeContext(
      "apps/frontend/src/comp.stories.tsx",
    );
    const visitors = rule.create(context);

    visitors.MemberExpression?.({
      property: { type: "Identifier", name: "getByTestId" },
      computed: false,
    });
    visitors.MemberExpression?.({
      property: { type: "Identifier", name: "querySelector" },
      computed: false,
    });
    visitors.MemberExpression?.({
      property: { type: "Identifier", name: "contains" },
      computed: false,
    });
    visitors.CallExpression?.({
      callee: { type: "Identifier", name: "findAllByTestId" },
    });
    const testIdAttr = ["data", "testid"].join("-");
    visitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        property: { type: "Identifier", name: "getAttribute" },
        computed: false,
      },
      arguments: [{ type: "Literal", value: testIdAttr }],
    });
    visitors.JSXAttribute?.({
      name: { type: "JSXIdentifier", name: testIdAttr },
    });
    visitors.Literal?.({
      value: `[${testIdAttr}='hero']`,
    });
    visitors.TemplateElement?.({
      value: { raw: `[${testIdAttr}="card"]` },
    });

    expect(reports.map((r) => r.messageId)).toEqual([
      "testIdQuery",
      "querySelector",
      "testIdQuery",
      "dataTestId",
      "dataTestId",
      "dataTestId",
      "dataTestId",
    ]);
  });

  test("handles legacy ESLint context getters and malformed AST nodes gracefully", () => {
    const reports: ReportedIssue[] = [];
    const legacyCtx = {
      getFilename: () => "apps/frontend/src/legacy.stories.tsx",
      getSourceCode: () => ({
        getAllComments: () => [
          {
            value: " oxlint-disable-next-line no-console",
            loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 5 } },
          },
        ],
      }),
      report: (issue: ReportedIssue) => reports.push(issue),
    };
    const disableRule = getRule("oxlint-disable-format");
    disableRule.create(legacyCtx).Program?.({});
    expect(reports.map((r) => r.messageId)).toEqual(["missingRationale"]);

    // Trigger getFilename(context) legacy getter fallback and empty fallback
    const legacyBarrel = getRule("no-internal-barrel-reexport");
    expect(
      legacyBarrel.create({
        getFilename: () => "packages/core/src/index.ts",
        report: () => {},
      }),
    ).toEqual({});
    expect(
      Object.keys(
        legacyBarrel.create({
          report: () => {},
        }),
      ),
    ).toEqual(["ExportNamedDeclaration"]);

    const emptyCtx = { report: () => {} };
    expect(disableRule.create(emptyCtx).Program?.({})).toBeUndefined();

    const selectorReports: ReportedIssue[] = [];
    const selectorRule = getRule("no-prohibited-test-selector");
    const selectorVisitors = selectorRule.create({
      filename: "apps/frontend/src/x.stories.tsx",
      report: (issue: ReportedIssue) => selectorReports.push(issue),
    });
    selectorVisitors.MemberExpression?.({ computed: true });
    selectorVisitors.MemberExpression?.({
      computed: false,
      property: { type: "Literal", value: "querySelector" },
    });
    expect(selectorReports).toEqual([]);

    const runtimeReports: ReportedIssue[] = [];
    const runtimeRule = getRule("no-unit-test-runtime");
    const runtimeVisitors = runtimeRule.create({
      filename: "tests/edge.unit.test.ts",
      report: (issue: ReportedIssue) => runtimeReports.push(issue),
    });
    runtimeVisitors.ImportDeclaration?.({ source: null, specifiers: null });
    runtimeVisitors.CallExpression?.({ callee: null });
    runtimeVisitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "Bun" },
        property: { type: "Identifier", name: "spawnSync" },
        computed: false,
      },
    });
    runtimeVisitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "http" },
        property: { type: "Identifier", name: "createServer" },
        computed: false,
      },
    });
    runtimeVisitors.CallExpression?.({
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "other" },
        property: { type: "Identifier", name: "fn" },
        computed: false,
      },
    });
    expect(runtimeReports.map((r) => r.data?.name)).toEqual([
      "Bun.spawnSync",
      "http.createServer",
    ]);
  });

  test("no-chromatic-snapshot-on-play ignores non-story files and allows settle-only or disabled stories", () => {
    const rule = getRule("no-chromatic-snapshot-on-play");

    const prod = createFakeContext("apps/frontend/src/comp.tsx");
    expect(Object.keys(rule.create(prod.context))).toEqual([]);

    const playProp = (name: string, body: unknown) => ({
      type: "Property",
      key: { type: "Identifier", name },
      computed: false,
      value: body,
    });
    const memberCall = (obj: string, prop: string) => ({
      type: "CallExpression",
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: obj },
        property: { type: "Identifier", name: prop },
        computed: false,
      },
      arguments: [],
    });
    const objExpr = (...properties: unknown[]) => ({
      type: "ObjectExpression",
      properties,
    });
    const storyCall = (...properties: unknown[]) => ({
      type: "ExportNamedDeclaration",
      declaration: {
        type: "VariableDeclaration",
        declarations: [
          {
            type: "VariableDeclarator",
            id: { type: "Identifier", name: "S" },
            init: {
              type: "CallExpression",
              callee: {
                type: "MemberExpression",
                object: { type: "Identifier", name: "meta" },
                property: { type: "Identifier", name: "story" },
                computed: false,
              },
              arguments: [objExpr(...properties)],
            },
          },
        ],
      },
    });

    const { context, reports } = createFakeContext(
      "apps/frontend/src/comp.stories.tsx",
    );
    const visitors = rule.create(context);
    visitors.Program?.({
      type: "Program",
      body: [
        // Helper chain: outerHelper -> innerHelper -> userEvent.click
        {
          type: "FunctionDeclaration",
          id: { type: "Identifier", name: "innerHelper" },
          body: {
            type: "BlockStatement",
            body: [
              {
                type: "ExpressionStatement",
                expression: memberCall("userEvent", "click"),
              },
            ],
          },
        },
        {
          type: "VariableDeclaration",
          declarations: [
            {
              type: "VariableDeclarator",
              id: { type: "Identifier", name: "outerHelper" },
              init: {
                type: "ArrowFunctionExpression",
                body: {
                  type: "CallExpression",
                  callee: { type: "Identifier", name: "innerHelper" },
                  arguments: [],
                },
              },
            },
            {
              type: "VariableDeclarator",
              id: { type: "Identifier", name: "fnExprHelper" },
              init: {
                type: "FunctionExpression",
                body: {
                  type: "BlockStatement",
                  body: [
                    {
                      type: "ExpressionStatement",
                      expression: memberCall("userEvent", "click"),
                    },
                  ],
                },
              },
            },
            {
              type: "VariableDeclarator",
              id: { type: "Identifier", name: "nonFnWithBody" },
              init: {
                type: "LabeledStatement",
                body: memberCall("userEvent", "click"),
              },
            },
          ],
        },
        // Variable-declared FunctionExpression helper without disable -> report
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: {
              type: "CallExpression",
              callee: { type: "Identifier", name: "fnExprHelper" },
              arguments: [],
            },
          }),
        ),
        // Non-function const with body property is not treated as a helper -> allow
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: {
              type: "CallExpression",
              callee: { type: "Identifier", name: "nonFnWithBody" },
              arguments: [],
            },
          }),
        ),
        // Direct fireEvent(el, ...) call without disable -> report
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: {
              type: "CallExpression",
              callee: { type: "Identifier", name: "fireEvent" },
              arguments: [],
            },
          }),
        ),
        // Identifier play reference to an interactive helper -> report
        storyCall(
          playProp("play", { type: "Identifier", name: "outerHelper" }),
        ),
        // Identifier play reference to an interactive helper when disabled -> allow
        storyCall(
          playProp(
            "parameters",
            objExpr(
              playProp("chromatic", {
                type: "Identifier",
                name: "chromaticDisableSnapshot",
              }),
            ),
          ),
          playProp("play", { type: "Identifier", name: "outerHelper" }),
        ),
        // Direct userEvent without disable -> report
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "hover"),
          }),
        ),
        // Transitive helper call without disable -> report
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: {
              type: "CallExpression",
              callee: { type: "Identifier", name: "outerHelper" },
              arguments: [],
            },
          }),
        ),
        // Direct fireEvent with disableSnapshot: false -> report
        storyCall(
          playProp(
            "parameters",
            objExpr(
              playProp(
                "chromatic",
                objExpr(
                  playProp("disableSnapshot", {
                    type: "Literal",
                    value: false,
                  }),
                ),
              ),
            ),
          ),
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("fireEvent", "change"),
          }),
        ),
        // Disabled via chromaticDisableSnapshot -> allow
        storyCall(
          playProp(
            "parameters",
            objExpr(
              playProp("chromatic", {
                type: "Identifier",
                name: "chromaticDisableSnapshot",
              }),
            ),
          ),
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "click"),
          }),
        ),
        // Disabled via { disableSnapshot: true } -> allow
        storyCall(
          playProp(
            "parameters",
            objExpr(
              playProp(
                "chromatic",
                objExpr(
                  playProp("disableSnapshot", {
                    type: "Literal",
                    value: true,
                  }),
                ),
              ),
            ),
          ),
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "click"),
          }),
        ),
        // Pure async-settle play() -> allow
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("expect", "toBeVisible"),
          }),
        ),
        // CSF object export with userEvent -> report
        {
          type: "ExportNamedDeclaration",
          declaration: {
            type: "VariableDeclaration",
            declarations: [
              {
                type: "VariableDeclarator",
                id: { type: "Identifier", name: "ObjStory" },
                init: objExpr(
                  playProp("play", {
                    type: "FunctionExpression",
                    body: memberCall("userEvent", "type"),
                  }),
                ),
              },
            ],
          },
        },
        // CSF object export wrapped in TSSatisfiesExpression -> report
        {
          type: "ExportNamedDeclaration",
          declaration: {
            type: "VariableDeclaration",
            declarations: [
              {
                type: "VariableDeclarator",
                id: { type: "Identifier", name: "SatisfiesObjStory" },
                init: {
                  type: "TSSatisfiesExpression",
                  expression: objExpr(
                    playProp("play", {
                      type: "ArrowFunctionExpression",
                      body: memberCall("userEvent", "click"),
                    }),
                  ),
                },
              },
            ],
          },
        },
        // meta.story({ ... } as const) -> report
        {
          type: "ExportNamedDeclaration",
          declaration: {
            type: "VariableDeclaration",
            declarations: [
              {
                type: "VariableDeclarator",
                id: { type: "Identifier", name: "AsConstStory" },
                init: {
                  type: "CallExpression",
                  callee: {
                    type: "MemberExpression",
                    object: { type: "Identifier", name: "meta" },
                    property: { type: "Identifier", name: "story" },
                    computed: false,
                  },
                  arguments: [
                    {
                      type: "TSAsExpression",
                      expression: objExpr(
                        playProp("play", {
                          type: "ArrowFunctionExpression",
                          body: memberCall("userEvent", "click"),
                        }),
                      ),
                    },
                  ],
                },
              },
            ],
          },
        },
        // meta.story(<StoryObj>{ ... }) -> report
        {
          type: "ExportNamedDeclaration",
          declaration: {
            type: "VariableDeclaration",
            declarations: [
              {
                type: "VariableDeclarator",
                id: { type: "Identifier", name: "TypeAssertionStory" },
                init: {
                  type: "CallExpression",
                  callee: {
                    type: "MemberExpression",
                    object: { type: "Identifier", name: "meta" },
                    property: { type: "Identifier", name: "story" },
                    computed: false,
                  },
                  arguments: [
                    {
                      type: "TSTypeAssertion",
                      expression: objExpr(
                        playProp("play", {
                          type: "ArrowFunctionExpression",
                          body: memberCall("userEvent", "click"),
                        }),
                      ),
                    },
                  ],
                },
              },
            ],
          },
        },
        // meta.story(({ ... })) -> report
        {
          type: "ExportNamedDeclaration",
          declaration: {
            type: "VariableDeclaration",
            declarations: [
              {
                type: "VariableDeclarator",
                id: { type: "Identifier", name: "ParenStory" },
                init: {
                  type: "CallExpression",
                  callee: {
                    type: "MemberExpression",
                    object: { type: "Identifier", name: "meta" },
                    property: { type: "Identifier", name: "story" },
                    computed: false,
                  },
                  arguments: [
                    {
                      type: "ParenthesizedExpression",
                      expression: objExpr(
                        playProp("play", {
                          type: "ArrowFunctionExpression",
                          body: memberCall("userEvent", "click"),
                        }),
                      ),
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    });
    expect(reports.map((r) => r.messageId)).toEqual([
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
      "snapshotOnPlay",
    ]);

    // Meta-level disable wrapped in nested TypeScript/paren wrappers still suppresses stories
    const wrappedMetaDisabled = createFakeContext(
      "apps/frontend/src/wrapped-meta-off.stories.tsx",
    );
    rule.create(wrappedMetaDisabled.context).Program?.({
      type: "Program",
      body: [
        {
          type: "VariableDeclaration",
          declarations: [
            {
              type: "VariableDeclarator",
              id: { type: "Identifier", name: "meta" },
              init: {
                type: "CallExpression",
                callee: {
                  type: "MemberExpression",
                  object: { type: "Identifier", name: "preview" },
                  property: { type: "Identifier", name: "meta" },
                  computed: false,
                },
                arguments: [
                  {
                    type: "ParenthesizedExpression",
                    expression: {
                      type: "TSAsExpression",
                      expression: objExpr(
                        playProp(
                          "parameters",
                          objExpr(
                            playProp("chromatic", {
                              type: "Identifier",
                              name: "chromaticDisableSnapshot",
                            }),
                          ),
                        ),
                      ),
                    },
                  },
                ],
              },
            },
          ],
        },
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "click"),
          }),
        ),
      ],
    });
    expect(wrappedMetaDisabled.reports).toEqual([]);

    // Meta-level disable suppresses stories without override, but respects disableSnapshot: false
    const metaDisabled = createFakeContext(
      "apps/frontend/src/meta-off.stories.tsx",
    );
    rule.create(metaDisabled.context).Program?.({
      type: "Program",
      body: [
        {
          type: "VariableDeclaration",
          declarations: [
            {
              type: "VariableDeclarator",
              id: { type: "Identifier", name: "meta" },
              init: {
                type: "CallExpression",
                callee: {
                  type: "MemberExpression",
                  object: { type: "Identifier", name: "preview" },
                  property: { type: "Identifier", name: "meta" },
                  computed: false,
                },
                arguments: [
                  objExpr(
                    playProp(
                      "parameters",
                      objExpr(
                        playProp("chromatic", {
                          type: "Identifier",
                          name: "chromaticDisableSnapshot",
                        }),
                      ),
                    ),
                  ),
                ],
              },
            },
          ],
        },
        storyCall(
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "click"),
          }),
        ),
        storyCall(
          playProp(
            "parameters",
            objExpr(
              playProp(
                "chromatic",
                objExpr(
                  playProp("disableSnapshot", {
                    type: "Literal",
                    value: false,
                  }),
                ),
              ),
            ),
          ),
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "click"),
          }),
        ),
      ],
    });
    expect(metaDisabled.reports.map((r) => r.messageId)).toEqual([
      "snapshotOnPlay",
    ]);

    // Malformed AST shapes, computed keys, non-object chromatic, and unresolved identifier play references
    const edgeCases = createFakeContext(
      "apps/frontend/src/edge-cases.stories.tsx",
    );
    const edgeVisitor = rule.create(edgeCases.context);
    edgeVisitor.Program?.({ type: "Program", body: null });
    edgeVisitor.Program?.({
      type: "Program",
      body: [
        storyCall({
          type: "Property",
          key: { type: "Identifier", name: "args" },
          value: { foo: "bar" },
          computed: false,
        }),
        storyCall(
          playProp("play", { type: "Identifier", name: "sharedPlayFn" }),
        ),
        storyCall(playProp("play", { type: "Literal", value: null })),
        storyCall(
          playProp("parameters", { type: "Identifier", name: "sharedParams" }),
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "click"),
          }),
        ),
        storyCall(
          {
            type: "Property",
            key: { type: "Identifier", name: "dynamic" },
            value: { type: "Literal", value: 1 },
            computed: true,
          },
          playProp(
            "parameters",
            objExpr(playProp("chromatic", { type: "Literal", value: null })),
          ),
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: null,
          }),
        ),
        storyCall(
          playProp(
            "parameters",
            objExpr({
              type: "Property",
              key: { type: "Literal", value: "chromatic" },
              value: null,
              computed: false,
            }),
          ),
          playProp("play", {
            type: "ArrowFunctionExpression",
            body: memberCall("userEvent", "click"),
          }),
        ),
      ],
    });
    expect(edgeCases.reports.map((r) => r.messageId)).toEqual([
      "snapshotOnPlay",
      "snapshotOnPlay",
    ]);
  });
});
