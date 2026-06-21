# Canvas-First Portal Builder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Chronoscape feel like a professional canvas-first portal world builder, with lean portal generation and New Portal as the default flow.

**Architecture:** Keep the existing React/Vite/Express app, but extract portal generation request shaping out of `App.tsx`, keep portal world state in `portalWorld.ts`, and make the UI a full-canvas shell with a collapsible inspector. Request slimming is handled at the client boundary by sending a shorter portal continuation prompt and smaller reference crop.

**Tech Stack:** React 19, TypeScript, Vite, Three.js, Express, Node test runner with `tsx`.

---

### Task 1: Lean Portal Request Utilities

**Files:**
- Create: `src/portalGeneration.ts`
- Create: `tests/portalGeneration.test.ts`
- Modify: `src/App.tsx`

- [ ] **Step 1: Write failing tests**

Create tests that call `buildPortalPrompt` and `buildPortalRequest` with a mock panorama scene. Assert the prompt keeps title/description/portal direction, does not include the full existing prompt, defaults to a new generated portal, and omits `referenceImage` unless reference mode is active.

- [ ] **Step 2: Run tests to verify failure**

Run: `node --test --import tsx tests/portalGeneration.test.ts`
Expected: FAIL because `src/portalGeneration.ts` does not exist.

- [ ] **Step 3: Implement utilities**

Add `buildPortalPrompt`, `buildPortalLabel`, and `buildPortalRequest`. Keep prompts concise: current title, description, yaw/pitch, optional reference note, destination text, and equirectangular constraints.

- [ ] **Step 4: Wire App**

Import the utilities into `src/App.tsx`, remove the local `buildPortalPrompt`, and use `buildPortalRequest` for `/api/panorama`.

- [ ] **Step 5: Verify**

Run: `node --test --import tsx tests/portalGeneration.test.ts`
Expected: PASS.

### Task 2: Canvas-First Shell And Inspector

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Add UI state**

Add `isInspectorOpen`, defaulting to `false`, and make the inspector toggleable from a compact rail.

- [ ] **Step 2: Make New Portal primary**

Replace the equal segmented New/Existing default with a primary New Portal action and a secondary Link Existing disclosure. Existing links remain available only when linkable places exist.

- [ ] **Step 3: Make the viewer dominate**

Update layout CSS so the canvas fills the viewport by default, the panel overlays/collapses rather than occupying a fixed grid column, and controls stay compact.

- [ ] **Step 4: Improve portal states**

Make pending, ready, failed, and return portal states easier to scan in the inspector. Add a retry-ready visual surface if the portal status is failed, but keep retry implementation out of this pass unless trivial.

### Task 3: Reference Crop Slimming

**Files:**
- Modify: `src/components/PanoramaViewer.tsx`
- Test: `tests/portalGeneration.test.ts`

- [ ] **Step 1: Add a request-size assertion**

Add a test that verifies `buildPortalRequest` forwards only a small reference data URL when supplied and leaves it undefined when reference mode is off.

- [ ] **Step 2: Reduce crop size and compression**

Change the portal reference capture from a 512px PNG to a smaller JPEG, using enough quality for continuity without sending oversized JSON.

- [ ] **Step 3: Verify manually**

Place a portal in the browser, confirm the inline prompt still appears near the click and the reference toggle remains available.

### Task 4: Verification

**Files:**
- Existing app and tests.

- [ ] **Step 1: Run focused tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 2: Run production build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 3: Browser verification**

Open `http://localhost:5173/`, verify the landing flow, the canvas-first layout, New Portal default, collapsible inspector, and portal placement flow.

### Self-Review

- Covers branch/source alignment by continuing from `codex/portal-pano-world` at deployed commit `a17bfa5`.
- Persistence is intentionally out of scope.
- Request slimming is limited to client prompt shape and reference crop size, avoiding server/API churn.
- Tests cover the request behavior that is easiest to regress.
