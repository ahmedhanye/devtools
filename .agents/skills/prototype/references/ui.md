# UI Prototype

Build **structurally distinct visual variations** inside a single self-contained HTML file at `.scratch/prototypes/<topic>/round-<N>.html`. The user flips between options in the browser, compares them alongside the grilling round, and picks a winner (or combines elements across options) before any application code changes.

If the question is about state transitions or business logic rather than layout or visuals, use [logic.md](logic.md).

## Rules

1. **Stay in `.scratch/prototypes/`.** Follow the path, zero-tracked-edits, and `#q<N>-<opt>` hash-routing contract in [`SKILL.md`](../SKILL.md).
2. **Copy project theme tokens.** Extract the project's CSS custom properties (colors, radii, borders, typography) into the prototype's `<style>` block so every variant matches the application's real visual identity without importing frameworks or bundlers.
3. **Make variants structurally distinct.** Vary layout, information hierarchy, and primary affordances across options, rather than only colors or spacing.

## Round HTML structure

1. **Variant hash routing (`#q<N>-<opt>`).** Read `window.location.hash` on load and on `hashchange` so links from the grilling round open straight to the matching variant.
2. **Floating switcher bar.** Render a compact, high-contrast fixed bar at the bottom center showing:
   - Previous / Next arrows (wrapping across all variants in the round, updating `window.location.hash`).
   - Current variant label (for example, `Q1-A · Split Drawer`).
   - Left (`←`) and right (`→`) keyboard shortcuts (ignoring key presses inside `<input>`, `<textarea>`, or `[contenteditable]`).
3. **Realistic sample data.** Populate variants with realistic domain data so density, truncation, and empty/error states are visible.
