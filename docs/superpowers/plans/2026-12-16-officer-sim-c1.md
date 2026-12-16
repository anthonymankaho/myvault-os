# Officer Sim C1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native inline; no background agents on this PC). Ledger: .superpowers/sdd/<plan>/progress.md.

**Goal:** C1 — play one officer: career stats (merit/trust), lord-issued tasks with completion/expiry, merit promotion, AI-run served state skipping the player officer, officer picker + career/task UI, career-end outcome, GAME_VERSION 3.

**Spec:** docs/superpowers/specs/2026-12-16-officer-sim-design.md

## Global Constraints
- Reuse existing engine actions; pure logic node-testable; offline; original art.
- GAME_VERSION 2→3; old saves rejected (documented).
- AI runs ALL states incl. served state but never spends the player officer's action.
- Commit messages end with Co-Authored-By: Claude Code <noreply@anthropic.com>.

## Tasks
1. **Career core**: createGame(..., playerOfficerId) default ruler; officer.merit=0/trust=60 (ruler 100); state.tasks=[]; version 3. Tests: fields, default, version.
2. **Tasks**: issueTasks (≤2 active, needs heuristic, baseline, deadline+6, merit reward), resolveTasks (complete→merit+trust+6; expired→trust−8), merit from develops/battle wins. Tests: issue caps, develop completion, expiry penalty, battle merit.
3. **Turn flow & attribution**: endTurn runs AI for all states skipping player officer; issue/resolve after AI; promoteByMerit thresholds→free slot grant; career-end outcome on dead/captured player officer. Tests: AI skip, promotion, outcome.
4. **UI**: title officer picker; 仕官 tab (career card + task progress); modals restricted to player officer (develop/recruit/search/stratagem/diplomacy envoy/military commander); tax hidden; help text. Playwright + screenshot.
5. **Docs/ship**: WARRING-STATES.md C1 section, README note, commit+push.