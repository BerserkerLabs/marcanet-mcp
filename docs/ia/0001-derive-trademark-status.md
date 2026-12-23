# 0001. Derive the trademark status

- Status: Accepted
- Date: 2026-12-23

## Context

IMPI's own label (`Estatus`) is misleading. Many registered, unexpired marks appear as "En trámite", and many expired ones as "Concedido".

## Decision

`deriveStatus` works out the status from the registration number, the expiry date and the label. It applies the six-month renewal period of LFPPI art. 237.

`rawStatus` keeps IMPI's label, and `needsManualCheck` marks contradictory records.

## Consequences

- Answers match the legal situation more closely than the website's label.
- The status is an interpretation. The case documents remain the reference.
- A change in the law or in IMPI's data requires reviewing `src/domain/status.ts`.
