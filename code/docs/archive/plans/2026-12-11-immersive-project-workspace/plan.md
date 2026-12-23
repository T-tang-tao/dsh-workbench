---
title: Workbench 沉浸式工作区实施计划
type: archive
created: 2026-12-11
status: archived
---

# Workbench Immersive Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax.

**Goal:** Make 开发工作台 one app-level working mode, not four extra panels in the ordinary session home.

**Architecture:** Keep existing workspace, Work, Ticket, and session services. Own the mode and selection explicitly, mount existing Workbench domains and SuperAgent inside it, and embed only the session verified for the selected work.

**Tech Stack:** TypeScript, React, DSH slots, Vitest, native TT desktop.
**Spec:** ./design.md

## Global constraints
- Keep Workspace, Agent Center, Workbench settings and Project Progress inside the mode. Reuse existing modules and canvas rather than rewrite them.
- No new Worker, message, start, pause, or archive from view navigation. No history deletion or orchestration change. Do not modify other uncommitted work. No GitHub push, CI trigger, or full scripted suite.
- Verify packaged desktop on TT in the existing isolated login project.

## Review focus
- Native shell must be restored on exit and plugin disposal; rapid enter/exit and repeated entry must not leak ownership.
- Initial entry must not resurrect unrelated conversation state. Two works in a single project are distinct.
- A slow binding resolution from A must not replace B after B becomes selected. Empty binding must not fall back.
- Worker opening/closing must preserve selected graph node; a previous work's Worker must not survive work switching.
- Existing legacy/deep links must open the correct internal Workbench domain; ordinary DS-Bot and native conversations must remain intact.

## 1. Shell contract and navigation
Files: src/client/index.ts, src/client/navigation.ts, new src/client/WorkbenchMode.tsx, tests/client/workbench-mode.test.tsx (all relative to code/packages/dev-workbench).
- [ ] Write failing enter/exit, re-entry, domain navigation, and disposal tests; assert the one public entry is 开发工作台 and native session controls aren't visible within it.
- [ ] Prove the installed SDK permits temporary shell ownership using supported root/column slots and restores original registrations, without manipulating host DOM or stale session preferences. If required, isolate a small host adapter and keep existing panel entries as compatibility routes.
- [ ] Mount Workspace, Agent Center, Workbench Settings, and Project Progress in the mode; retain internal route on exit/return. Test with and without SuperAgent registered.
- [ ] Run focused shell and navigation cases; no install unless the host ownership contract passes.

## 2. Work-scoped conversation
Files: src/superagent/client/index.ts, BoardPanel.tsx, ChatTab.tsx, controlBoardScope.ts, tests/client/control-board-scope.test.ts and work-control-launch.test.ts.
- [ ] Failing cases: select A then B while A resolves last; missing B binding shows a scoped empty state; viewing existing work does not invoke create or kickoff; opening Worker displays only the selected task's Worker and close restores main chat.
- [ ] Keep Work selection and async request generation in the mode. Use exact work/session identity when embedding; host chat mounts keyed by verified session. Prefer existing session-scoped conversation rendering over native openSession, and preserve explicit handoff creation only for the action that already owns it.
- [ ] Separate phase authoring, independent review, real retry, and live execution labels. Preserve existing card/edge interactions and add responsive drawer tests.
- [ ] Run the related targeted tests and check the focused diff.

## 3. Package and desktop verification
- [ ] Build/package/check integrity. Restart only at a safe boundary; preserve existing Work and review.
- [ ] On TT enter from native navigation, visit each internal module, switch two known works, open/close one Worker, go back to DS-Bot and re-enter. Verify selected work persists, previous work chat never flashes, counts do not change, and the host restores its own navigation. Check wide/narrow widths and native back behavior.
- [ ] Record exact source/package fingerprint, findings and what was not tested; deliver only after actual UI verification.
