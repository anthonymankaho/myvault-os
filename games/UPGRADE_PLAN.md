# Warring States upgrade & Codex handoff / 春秋戰國升級及交接

## Prompt for Codex / 可直接貼給 Codex
Continue work in C:/Users/User/Desktop/GitHub-Clones/myvault-os. Read games/UPGRADE_PLAN.md and games/WARRING-STATES.md, check git status and diff for parallel edits, then continue from Next step. Preserve other work. Update this file immediately after EACH planning, implementation and verification section, before starting the next. Record files, evidence, gaps and the new next step. Never mark a proposal as tested. Do not push or publish without approval.

## Scope / 範圍
2026-12-17 · baseline main ed8dba5, C1 career system. A gameplay first, then B visuals. Keep original assets, static GitHub Pages, no CDN, preserve version 3 saves. Neon Apex and hub excluded. Paths relative to repo root.

## A · Gameplay / 玩法規劃
- C2a First independent decision / 自主選擇：allow a serving non-ruler to decline one active order at a time from 仕官, confirm cost −4 trust (half expiry penalty), no merit, no action spent. Remove only that order. Test rejection, duplicates, trust floor, save reload and normal expiry.
- C2b Agency / 自主權：audit officer-only command limits and AI task credit before adding transfer requests. Design resignation and allegiance changes separately; test ownership, offices, tasks and saves after each transition.
- C3 Career setbacks / 仕途挫折：design alternatives to immediate capture defeat; test release, death and turn progression.
- C4 Court / 朝廷：model lord trust, rivals and personal goals; show consequences before choices. Test promotion and dismissal boundaries.
- C5 Balance / 平衡：compare seeded campaigns across scenarios for task completion, promotion pace and AI behaviour. Tune only after collecting results.
- Later proposals / 後續提案：relationships, succession, ruler personalities, branching events and save slots. Specify each with fixtures and migration tests before coding.

## B · Visuals / 介面規劃
- B1 Career panel / 仕官：surface remaining turns, rewards, action availability and consequences; check long names and keyboard focus.
- B2 Map / 地圖：improve terrain and city labels, then optional movement transitions with reduced-motion fallback. Preserve selection and zoom.
- B3 Art / 美術：original portraits with text fallbacks. Check mobile and desktop layout, load times and offline asset paths.

## Verification / 驗收
Run node --test test/ws-*.test.mjs from repo root. Serve over HTTP; check games/warring-states.html and hub /#games, ruler and officer flows, cancellation and reload. Separate automated checks from manual checks. Update games/WARRING-STATES.md after verified changes.

## Progress / 工作進度
- A planning / 玩法規劃完成 · implementation pending. Existing C1 reviewed in games/ws-engine.mjs, games/ws-ui.mjs, test/ws-officer.test.mjs.

- B planning and verification gates / 介面及驗收規劃完成 · no visual changes yet.

- C2a design / 拒令設計完成 · games/ws-court.mjs issueTasks may reissue a similar order next turn. Reject stale, expired, completed and ruler requests. Existing games/ws-save.mjs already supports slots; defer any slot expansion.

- C2a logic VERIFIED / 拒令邏輯已驗證 · games/ws-court.mjs declineTask; node --test test/ws-officer.test.mjs 8/8 including v3 reload, duplicate, trust floor and expiry.

- C2a UI written / 已加入拒令確認視窗 · games/ws-ui.mjs parses; node --test test/ws-*.test.mjs 121/121. Browser pending.

- C2a standalone VERIFIED / 單機流程已驗證 · fixed event handler scope. Chrome via HTTP, Changping → Qin → Bai Qi → end turn → 仕官: cancel kept 2 orders; confirm left 1, trust 60 → 56. Final WS suite 121/121. Updated games/WARRING-STATES.md. Pre-commit checks / 提交前驗證：121/121 tests passed again, UI syntax and git diff checks clean. Hub, mobile, browser save reload and ruler UI not tested.

Next step / 下一步: Check ruler and officer flows via /#games and browser save/reload, then C2b: trace games/ws-engine.mjs develop and games/ws-court.mjs resolveTasks against games/ws-ai.mjs. Add a regression fixture for AI progress before changing credit rules.
