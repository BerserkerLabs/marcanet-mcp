# 0002. Link to case documents instead of reading them

- Status: Accepted
- Date: 2026-12-23

## Context

ViDoc, IMPI's document viewer, lists every document in a case file, including declarations of use. Its API is protected with reCAPTCHA.

## Decision

The server only builds the link (`documentViewerUrl`). The user opens it in a browser. We do not automate ViDoc or get around its protection.

The same principle applies to Marcanet 2.0: at most three requests at once, an honest User-Agent, and blocks reported as errors.

## Consequences

- The server cannot tell whether a declaration of use, cancellation or nullity exists. It says so in `limitations` and suggests the manual step.
- The project respects IMPI's access controls.
