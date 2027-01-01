# WorldForge contract schema

Contract v1 is defined in the planning document `CONTRACT-v1.md` (WF-RB-010). This folder holds the machine-readable form.

| File | Content |
|---|---|
| `worldforge-export-v1.schema.json` | JSON Schema, draft 2020-12, for the bundle/batch envelope, event envelopes, payloads and placeholders |
| `field-categories-v1.json` | Every field path mapped to exactly one category (`core`, `npc`, `player_ref`, `position_exact`, `chat`), the event type registry, and the denylist |
| `fixtures/v1/` | Fixtures and `manifest.json` with the expected result of each |

## Validation order (receivers)

See CONTRACT-v1 §12 for the validation and rejection order.

## Versioning

- `schemaVersion` is `MAJOR.MINOR.PATCH`, `1.0.0` for contract v1. It is independent of the mod version.
- Same major: accepted. Unknown fields are stripped before storage, except denylisted names, which reject the batch.
- Different major: rejected.
- Minor: additive only (new optional fields, new event types, new enum values). An unknown event type in the same major is kept locally as an opaque record `{offset, epoch, type}`. It is never forwarded past the first receiver: anything forwarded downstream, and any re-export, sees an offset-only placeholder `{offset}` in its place (N5). Its `type` must match `^[A-Za-z][A-Za-z0-9_]{0,63}$` (R2).
- Patch: documentation, fixtures or clarifications with no wire change.
- Deprecation: a field or type marked `deprecated` stays accepted for the rest of the major and is removed only in the next major. Removing or renaming a field, changing a type, or moving a field to another category is a major change.

## Tests

- TypeScript: `scripts/schema-contract.test.mjs` (run by `npm test`), using Ajv 8.21.0 (draft 2020-12).
- Java: `mod/core/src/test/java/net/worldforge/core/contract/` (run by `./gradlew build`), with an in-repo validator and no new dependency.
