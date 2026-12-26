# HTTP API application standards

Authoring rules for Hono routes, factories, Effect v4 Schema validation, and error envelopes in `apps/api`. For mounted routes, loopback security, SSE transport, and status codes, see [HTTP API architecture](../architecture/api.md).

## Application factory and slice structure

- **Factory instantiation.** Export `createApp(options?: CreateAppOptions)` from `apps/api/src/app/create-app.ts` (never an ambient singleton) so the Daemon and socketless tests inject `store`, `db`, `signal`, and `env` seams:
  ```ts
  export function createApp(options: CreateAppOptions = {}) {
    const app = new Hono<{ Bindings: ApiBindings }>();
    const basePath = options.basePath ?? "/api";
    // Mount security middleware, module routes, and cooperative shutdown()
    return Object.assign(app, { shutdown });
  }
  ```
- **Vertical slices.** Group endpoints under `apps/api/src/modules/<module>/routes.ts` (e.g., `health/routes.ts`, `lighthouse/routes.ts`), expose via `index.ts`, and mount in `create-app.ts`.
- **Database boundary.** Only `apps/api/src/app/**` owns `@devtools/db` lifecycles per [Dependency boundaries](../architecture/monorepo.md#dependency-boundaries); `modules/*` consume `LighthouseStore` and `AuditJobManager`.

## Security boundary discipline

Route all `/api/*` endpoints through `apps/api/src/shared/security/middleware.ts` without bypassing it on `GET`, SSE, or report routes. See [Loopback security boundary](../architecture/api.md#loopback-security-boundary).

## Validation and error envelopes

- **Schema-first parsing.** Validate params, queries, and bodies using Effect v4 schemas from `@devtools/core` or `@devtools/lighthouse/schemas` with `STRICT_DECODE_OPTIONS` and `flattenSchemaError` (`apps/api/src/shared/http/error-envelope.ts`).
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
- **Accurate status codes.** Map `API_ERROR_CODES` per [HTTP status and error contracts](../architecture/api.md#http-status-and-error-contracts).
