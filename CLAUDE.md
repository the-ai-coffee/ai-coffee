# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

Content and slide-deck source for **AI Coffee**, a monthly French-language meetup/anti-conference about practical AI. It is mostly a documentation/presentation repo. The one application is the **Quiz Espresso** (`quiz/`, `netlify/`, `quiz-data/`): vanilla JS without a build step, one Netlify Edge Function + Netlify Blobs, `pnpm test` (node:test). Spec: `docs/superpowers/specs/2026-10-13-quiz-brise-glace-design.md`. The second application is the **GameDay** (`gameday/`, `netlify/lib/gameday/`, `gameday-data/`): same stack, one more Edge Function (`/api/gameday/*`) that calls DeepSeek with native `fetch`. Spec: `docs/superpowers/specs/2026-12-13-gameday-agent-disparu-design.md`.

## Layout

- `README.md` — one-paragraph pitch for the event, in French.
- `project-vision.md` — the living product vision/strategy doc (problem, format, growth model, signature offerings, metrics, roadmap, risks). Plain Markdown. This is the source of truth for what the project actually is and where it's headed — check it before assuming a session format or business model detail from an older artifact (e.g. a deck) is still current.
- `CONTEXT.md` — glossary of project-specific terms (e.g. `Session`, `Cohort cap`, `Prompt Bar`, `Use Case Catalog`) maintained alongside `project-vision.md`. Defines what each term means and which competing terms to avoid. Consult it before using ambiguous terminology, and keep it in sync when a term's meaning changes.
- `DESIGN.md` — the visual signature shared by every artifact, in the [DESIGN.md format](https://github.com/google-labs-code/design.md): machine-readable tokens in the YAML front matter (source of truth) + rationale. Read it before styling anything. Lint with `pnpm dlx @google/design.md lint DESIGN.md`.
- `design/tokens.css` — runtime mirror of the DESIGN.md colour and font tokens as CSS custom properties. Loaded by `index.html` and every deck **before** `deck-stage.js` (so thumbnails snapshot it). Pages must not redeclare these tokens; change them here and in `DESIGN.md` together.
- `product-presentation.md` — long-form product presentation, published to Notion (see below).
- `sessions/NN.md` — content source per episode (summary + per-talk notes), used to generate that episode's slide deck. Written in finished, narrative form as soon as content is planned — which may be *before* the session actually happens, so past tense doesn't imply the session occurred. `02.md` shows the expected structure (Summary, then a `### N. Talk title` section per presentation with a blockquote tagline and bolded sub-sections).
- `decks/` — all slide decks, organized as **shared system + one folder per episode**:
  - `decks/deck-stage.js` — the `<deck-stage>` custom element used by every deck in this repo. It is the one piece of real code here; treat it as a shared library, not per-deck boilerplate. Decks reference it relatively (`../deck-stage.js`, or `../../deck-stage.js` from an `archive/`).
  - `decks/_template/` — the generation system, stable across episodes: `template.html` (the light template, 9 archetypes) and `TEMPLATE-GUIDE.md` (the deterministic `sessions/NN.md` → deck contract). Underscore-prefixed so it sorts first and reads as "not an episode."
  - `decks/NN-theme/` — one folder per episode (e.g. `01-agentic-ai/`, `02-hermes-ai/`). Contains `deck.html` (the current deck), optionally `archive/` (older versions like `v1.html`, `v2.html`, `standalone.html`), `export.pdf`, and `screenshots/`. Generating a session means creating one such folder by copying `_template/template.html`.
- `media/` — logo/cover images used in presentations (shared across episodes).
- `scripts/` — Notion publishing helpers (`notion-publish.sh`, `publish-vision.sh`), which need `NOTION_API_KEY` in the environment (see `.env.example`), and the quiz scripts: `quiz-validate.mjs` (`pnpm quiz:validate`), `quiz-simulate.mjs` (`pnpm quiz:simulate`, plays a full game against a running API) and `quiz-export.mjs` (`pnpm quiz:export`, appends a finished game's aggregates to `quiz-data/history.json`). Never published (forced 404).
- `quiz/` — Quiz Espresso front: player app (`index.html`, `app.js`), host screen (`host/`), shared pure modules (`lib/scoring.js`, `lib/profiles.js`, `lib/pseudo.js`) and one module per game (`lib/games/`).
- `netlify/` — `edge-functions/quiz-api.mjs` (the `/api/quiz/*` Edge Function — edge, not serverless, for the larger free quota) and `lib/quiz/` (testable API, content access, validator).
- `gameday/` — GameDay front: team screen (`index.html`, `app.js`), host dashboard (`host/`), public screen (`screen/`), shared modules (`lib/normalize.js`, `lib/clock.js`, `lib/chat.js`, `lib/conversations.js`, `lib/api.js`, `lib/dom.js`). Player and LLM text is rendered with text nodes only, never `innerHTML`.
- `netlify/lib/gameday/` — GameDay API (`api.mjs`), gated knowledge (`knowledge.mjs`), steps and board, server-rendered tables, leak filter (`guard.mjs`), prompts, DeepSeek/fake LLM adapters (`llm.mjs`), content validator. `netlify/lib/shared/http.mjs` holds the HTTP helpers both APIs use.
- `gameday-data/` — GameDay content (`games/07.json`, `agents/*.json`, registries). **Never published** (forced 404), bundled into the Edge Function. Answers, personas and datasets never leave the server, and a hint reaches a team only once it buys it; the model only receives the knowledge a team has unlocked. `pnpm gameday:validate` checks it; `pnpm gameday:rehearse` plays paid scenarios against DeepSeek. Runbook: `docs/gameday.md`.
- `quiz-data/` — the quiz content contract: `concepts.json`, `sessions/NN.json` (+ `sessions/index.mjs` registry), `history.json`. **Never published** (forced 404 in `netlify.toml`); generated with the `quiz` skill, validated with `pnpm quiz:validate`. These files are bundled into the Edge Function at build time: after `pnpm quiz:export`, the host screen's history comparison only updates once `history.json` is committed and the site redeployed. Organiser runbook (setup, session prep, day-of flow, export, troubleshooting): `docs/quiz.md`.

## `deck-stage.js` — the slide deck component

Each deck HTML file declares slides as plain `<section>` children of a single `<deck-stage>` element and loads `deck-stage.js`, which upgrades it into a shadow-DOM custom element handling navigation, scaling, printing, and an editable thumbnail rail. Key things to know before editing a deck or the component:

- **Slides stay in the DOM.** Non-active slides are hidden via `visibility`/`opacity`, never removed/unmounted — so embedded videos, iframes, and component state persist across navigation.
- **Design-size canvas.** Slides are authored at a fixed size (`width`/`height` attrs, default 1920×1080) and scaled to fit the viewport via CSS `transform: scale()`. The `noscale` attribute (used by the PPTX exporter) renders at 1:1 authored size instead.
- **Printing → PDF.** `@media print` re-lays slides into normal document flow at one page per slide; `_syncPrintPageRule()` injects the matching `@page` size into `<head>` (a no-op inside shadow DOM otherwise). Browser's Print → Save as PDF then "just works."
- **Thumbnail rail.** A left-hand column of lazily-materialized slide clones; supports drag-to-reorder, skip, and delete via a right-click context menu. Mutations dispatch a `deckchange` CustomEvent; navigation dispatches `slidechange`. The rail is suppressed in presenting mode, the host's Preview mode, `noscale`, or via the `no-rail` attribute.
- **Host integration via `postMessage`.** The component listens for messages like `__omelette_presenting`, `__omelette_preview_mode`, `__deck_rail_visible`, and `__omelette_rail_enabled` from a parent window (an external editor/presenter app), and broadcasts `slideIndexChanged` back out. Slide content can listen for the in-page `slidechange` CustomEvent instead of postMessage.
- **Per-deck "Tweaks" panel.** Some decks (e.g. `decks/01-agentic-ai/deck.html`) embed their own small live-tweak panel (cover variation, background palette) that posts `__edit_mode_*` messages to the parent and re-applies via `data-cover`/`data-bg` attributes on `<html>`. This is deck-specific script in the HTML file, separate from `deck-stage.js`.
- Author CSS for slides is snapshotted and rewritten (`:root` → `:host`, `html` → `:host(...)`) so it also applies inside each thumbnail's nested shadow root — keep this in mind if a deck's stylesheet relies on document-level selectors not covered by that rewrite.

When generating a new episode deck, start from `decks/_template/template.html` and follow `decks/_template/TEMPLATE-GUIDE.md`. When editing an existing deck's `deck-stage.js` integration, prefer copying patterns from a current `deck.html` rather than from an `archive/standalone.html`, which is a flattened/simplified snapshot.

## Pull request flow

When asked to open a PR for the current session's changes:

1. Commit any uncommitted work with a message describing what changed and why.
2. Push the current branch to `origin`.
3. Check whether a PR already exists for the branch (`gh pr list --head <branch>`); if so, just push new commits to it and report its existing URL instead of creating a duplicate.
4. Otherwise open a new PR with `gh pr create --base main` — ready for review, not `--draft`, unless the user explicitly asked for a draft.
5. Report the PR URL back to the user.

## Publishing to Notion

`scripts/notion-publish.sh [file] [page_id]` pushes a local Markdown file to a Notion page using the `ntn` CLI (requires `NOTION_API_TOKEN`/`NOTION_API_KEY` in the environment). Defaults to publishing `product-presentation.md`. The script's actual strategy is: create a brand-new page under the parent page from the Markdown, archive the old page, then rewrite its own `PAGE_ID` default in-place via `sed` — so re-running it after a successful publish targets the newly created page automatically.

> ⚠️ Known issue: the script resolves `[file]` relative to `scripts/`, and the default `product-presentation.md` does not exist anywhere in the repo — always pass an explicit file path until this is fixed.
>
> 📝 TODO: reconcile the strategy described above with the script. This section says it creates a new page then archives the old one; the script actually deletes the existing page's blocks, then creates a new page. Check which behavior is intended and fix either the doc or the script.
