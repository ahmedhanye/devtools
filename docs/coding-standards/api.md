# HTTP API application standards

Authoring rules for Hono routes, factories, Effect v4 Schema validation, and error envelopes in `apps/api`. For mounted routes, loopback security boundaries, SSE transport, and HTTP status codes, see [HTTP API architecture](../architecture/api.md).

## Application factory and slice structure

- **Factory instantiation.** Export `createApp(options?: CreateAppOptions)` from `apps/api/src/app/create-app.ts` rather than an ambient singleton so the Daemon and socketless tests instantiate isolated apps with custom `store`, `db` (`DatabaseService`), `signal`, and `env` seams:
  ```ts
  export function createApp(options: CreateAppOptions = {}) {
    const app = new Hono<{ Bindings: ApiBindings }>();
    const basePath = options.basePath ?? "/api";
    // Mount security middleware, module routes, and cooperative shutdown()
    return Object.assign(app, { shutdown });
  }
  ```
- **Vertical module slices.** Group endpoints by resource under `apps/api/src/modules/<module>/routes.ts` (for example, `health/routes.ts`, `lighthouse/routes.ts`), expose each slice through `index.ts`, and mount routers in `create-app.ts`.
- **Composition-root `@devtools/db` boundary.** Only `apps/api/src/app/**` may create or dispose `@devtools/db` `ManagedDatabase` / Effect `Scope` instances per [Persistence architecture](../architecture/persistence.md). Keep `apps/api/src/modules/*` DB-free and consume `LighthouseStore` and `AuditJobManager` from `@devtools/lighthouse`.

## Security boundary discipline

Route all `/api/*` endpoints through the loopback guard in `apps/api/src/shared/security/middleware.ts`. Never bypass it on `GET`, SSE, or report routes; see [Loopback security boundary](../architecture/api.md#loopback-security-boundary).

## Validation and error envelopes

- **Schema-first parsing.** Validate params, queries, and bodies before domain logic using Effect v4 schemas from `@devtools/core` or `@devtools/lighthouse/schemas` with `STRICT_DECODE_OPTIONS` and `flattenSchemaError` from `apps/api/src/shared/http/error-envelope.ts`.
- **Standardized error responses.** Emit all non-2xx responses via `apps/api/src/shared/http/error-envelope.ts` conforming to `ApiErrorResponseSchema`:
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Invalid query parameter 'formFactor': must be 'mobile' or 'desktop'",
      "details": { "formErrors": [], "fieldErrors": { "formFactor": ["..."] } }
    }
  }
  ```
- **Accurate status codes.** Map every error code in `API_ERROR_CODES` to its HTTP status per [HTTP status and error contracts](../architecture/api.md#http-status-and-error-contracts).
