# 0003. Let the assistant infer the Nice classes

- Status: Accepted
- Date: 2026-12-23

## Context

Most users do not know which Nice class they need. The server cannot see the user's project or conversation, but the assistant can.

## Decision

The assistant works out what the user sells and calls `suggest_nice_classes` with short Spanish terms. The server ranks classes from the goods and services IMPI accepts. The assistant then tells the user which classes it assumed.

Without classes, `check_trademark_availability` searches all 45 and returns the risk per class, with no overall verdict.

## Consequences

- Users can ask in plain language.
- The result depends on the model. `src/guidance.ts` and the tool descriptions carry the instructions.
- Long phrases match nothing, so the assistant may need a second try with shorter terms.
