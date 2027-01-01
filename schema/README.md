# WorldForge contract schema

Contract v1 is defined in the planning document `CONTRACT-v1.md` (WF-RB-010). This folder holds the machine-readable form.

| File | Content |
|---|---|
| `worldforge-export-v1.schema.json` | JSON Schema, draft 2020-12, for the bundle/batch envelope, event envelopes, payloads and placeholders |
| `field-categories-v1.json` | Every field path mapped to exactly one category (`core`, `npc`, `player_ref`, `position_exact`, `chat`), the event type registry, and the denylist |
| `fixtures/v1/` | Fixtures and `manifest.json` with the expected result of each |

## Validation order (receivers)

1. Pre-parse: content type, auth, streamed byte cap.
2. Parse with depth <= 16, duplicate-key rejection and UTF-8 check.
3. `format` and `schemaVersion` major check; a different major is rejected.
4. Reject denylisted field names (R1, N1): each key is normalised (lowercased, then every `_` and `-` removed) before matching the normalised denylist, at any depth, including inside unknown objects and arrays and inside unknown event types. This runs **before** stripping, so a denylisted key is never silently stripped.
5. Strip other unknown fields (only the count is logged).
6. Schema validation, then field-category map checks: tag match, known categories, placeholder and opaque-record shape (R2), pseudonym format.
7. Category rules: a disabled primary category becomes an offset-only placeholder; a disabled cross-category field is removed.
8. Continuity and epoch rules.
9. Receiver-side redaction (N3): repeat IP, UUID and pattern redaction on free text, before canonicalisation.
10. Canonicalise (RFC 8785).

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
