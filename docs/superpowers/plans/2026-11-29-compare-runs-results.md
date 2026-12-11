# Compare Runs Applied Results Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render applied comparison pairs in the existing SVG and calculate accurate average and maximum differences while preserving request behavior and the aligned table.

**Architecture:** Keep request state and invalidation in `CompareRuns`, keep the comparison service contract unchanged, and add pure presentation helpers consumed by `ComparisonPreview`. The component renders state-specific UI and derives SVG geometry only from successful service results.

**Tech Stack:** React 19, JavaScript, SVG, Vitest, Testing Library, ESLint, Vite

**Spec:** `docs/superpowers/specs/2026-11-29-compare-runs-results-design.md`

## Global Constraints

- Reuse the existing comparison service contract and SVG/Figma styling.
- Preserve Apply Comparison, Swap Runs, request invalidation, and the aligned observations table.
- Do not add dependencies, routes, parsers, or endpoints.
- Preserve source labeling and never present fixture data as real DSS data.
- Do not commit, push, or merge before user review.

## Review Focus

- Invalid/non-finite pairs must be ignored by chart metrics and must not create invalid SVG coordinates.
- Excluded calendar months must occupy x-axis space and split lines rather than connecting across gaps.
- Negative-only, constant, zero-difference, and single-month data must produce readable axes and correct summaries.
- A changed selection or swapped run must immediately clear both visible results and any in-flight response.
- Loading and error states must not expose stale chart/table/metrics.

---

### Task 1: Pure result calculations and chart model

**Files:**
- Create: `frontend/src/features/comparison/comparisonPresentation.js`
- Test: `frontend/src/features/comparison/comparisonPresentation.test.js`

**Interfaces:**
- Consumes: comparison result `pairs`, `appliedRange`, and `units`
- Produces: `calculateDifferenceMetrics(pairs)`, `createMonthlyChartModel(result)`, and metric formatting helpers

- [ ] Write focused failing tests for signed averages; maximum absolute negative, positive, and zero differences; invalid/missing observations; chronological/gapped x positions; negative and constant y domains; and a centered single-month series.
- [ ] Run the test file under Node 22 and confirm failures are due to missing presentation helpers.
- [ ] Implement the minimal pure helpers with finite-value filtering, chronological month indices, padded y scaling, dynamic ticks/labels, and contiguous line segments.
- [ ] Re-run the focused test file and confirm it passes.

### Task 2: Applied chart, metrics, table, and view states

**Files:**
- Modify: `frontend/src/features/comparison/ComparisonPreview.jsx`
- Modify: `frontend/src/pages/CompareRuns.jsx`
- Modify: `frontend/src/pages/CompareRuns.css`
- Modify: `frontend/src/pages/CompareRuns.test.jsx`

**Interfaces:**
- Consumes: request state from `CompareRuns` and Task 1 presentation helpers
- Produces: accessible idle/loading/error/empty/applied UI using the existing page layout

- [ ] Add failing integration tests proving no chart before Apply, successful data-driven chart/labels/table/metrics, source label preservation, defensive empty success, loading/error behavior, selection invalidation, in-flight invalidation, and Swap Runs preservation.
- [ ] Run the page test and confirm each new expectation fails for the missing behavior.
- [ ] Pass request state through `CompareRuns`; replace hardcoded preview content with state panels and the result-driven SVG while preserving the table.
- [ ] Update only comparison-page CSS needed for the combined chart/table and state panels.
- [ ] Re-run focused tests, then the complete test suite.

### Task 3: Verification and review handoff

**Files:**
- Review all modified files; no commit

- [ ] Run `npm test`, `npm run lint`, and `npm run build` under Node 22.
- [ ] Run `git diff --check`, inspect `git status --short`, and review the full diff for unrelated changes.
- [ ] Map evidence to SCRUM-49, SCRUM-50, SCRUM-51, and SCRUM-208 through SCRUM-211; report limitations and modified files.
