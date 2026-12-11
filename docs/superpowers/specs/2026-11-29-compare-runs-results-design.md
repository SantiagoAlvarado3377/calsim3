# Compare Runs Applied Results Design

## Intent

Replace the Compare Simulation Runs prototype chart and hardcoded metrics with an accurate visualization and summaries of the existing comparison service result. Users should see output only after applying a valid comparison, and fixture results must remain visibly identified as synthetic.

## Goals

- Preserve `CompareRuns` request lifecycle, invalidation, Apply Comparison, Swap Runs, and the aligned observations table.
- Render the service result's valid `pairs` as dynamically scaled monthly baseline and alternative series, with gaps positioned according to elapsed calendar months.
- Show signed average difference and maximum absolute difference with units, using only valid finite paired values.
- Represent idle, loading, error, successful, and defensive empty-result states without displaying stale results.
- Cover calculations and page behavior with unit and integration tests.

## Non-goals and constraints

- No DSS parser, backend endpoint, service-contract change, route change, or new dependency.
- No unrelated page changes.
- Do not label fixture-backed values as real CalSim3/DSS data.
- Do not commit, push, or merge before user review.

## Approaches

1. **Focused chart/metric view-model helpers (selected).** Add pure helpers beside `ComparisonPreview`, consume the unchanged service result, and keep request state in `CompareRuns`. This provides direct unit coverage for edge cases while retaining the current component boundaries and SVG styling.
2. **Compute derived chart data in `comparisonService`.** Rejected because it expands an established alignment contract with presentation details and couples the service to SVG dimensions.
3. **Add a chart dependency.** Rejected because the existing SVG already matches the intended styling and the task forbids unnecessary dependencies.

## Design

`CompareRuns` will pass its complete request state to `ComparisonPreview`. The preview will select a state-specific panel: an instructional idle state, loading state, error state, empty-success state, or applied result. Successful non-empty results reuse the existing two-column layout, placing the dynamic SVG and aligned table together in the main card and calculated metrics in the summary card.

Pure chart helpers will validate/sort finite pairs, convert `YYYY-MM` values to month indices, derive padded y-domain/ticks, position x values by elapsed months across `appliedRange`, and split series into contiguous SVG segments so excluded months remain visible gaps. Single-month data will center on the x-axis; constant and all-negative domains receive nonzero padding. Metric helpers will calculate `alternativeValue - baselineValue`, returning `null` for no valid pairs; formatting will add `+` only to positive signed averages, preserve zero, and show maximum magnitude without a misleading sign.

The result source label, run names, variable ID, units, applied range, comparable-month count, overlap context, and existing observations table remain visible.
