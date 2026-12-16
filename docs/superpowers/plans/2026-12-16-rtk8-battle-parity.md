# RTK8 Battle Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (user ordered 照優先序全部做,開工 — native inline; no background agents on this PC).

**Goal:** Four battle upgrades in priority order: (1) per-general units with vice-generals, (2) interactive duels, (3) pre-battle council deployment + policy, (4) ambush + co-op attacks.

**Architecture:** All tactical logic stays in `games/ws-hexbattle.mjs` (pure, node-testable); UI in `ws-ui.mjs` renderHexModal. Strategic layer (ws-battle.mjs) unchanged except comp rebuild via syncAggregates. User opted out of further questions; design calls below are mine.

**Spec:** conversation 2026-12-16 (comparison table vs RTK8 manual) + this plan.

## Global Constraints
- Original code/art only; no KOEI assets. Stats cap 100. Effective stats = baseStats + rank(ruler) + office.
- syncAggregates must rebuild army.comp/city.comp from unit troops so strategic layer stays consistent.
- Saves: hex battle is transient (stripped on serialize) — new hb fields need no save migration.
- Commit messages end with Co-Authored-By: Claude Code <noreply@anthropic.com>.

## Design calls
1. **Units**: keep troop-type chunks (composition conserved); assign officers as mains by lead desc to chunks desc by troops; leftover officers become vices (≤2/unit, round-robin). No officers → anonymous chunk units. `unitStats(state,u)` = main + round(sum(vices)/4) per lead/war/int; `unitOfficer(state,u)` pseudo-officer {stats, traits: union} for traitMult.
2. **Duels**: `startDuel(state,hb,u,target)` needs both mains, unitStats.war>70, adjacency; AI accept by personality. `duelRound(state,hb,pick)`: stances 猛攻>佯攻>固守>猛攻; dmg 25+war/4 ±jitter, loser stance deals 40%, tie 60%; HP 100; KO → loser unit troops 0, officer wounded 3, side morale −10; 3 rounds no KO → higher HP wins, loser morale −12 wounded 1. hb.duel pauses hex phase; AI may propose during its phase (chance 0.1, war>80).
3. **Council**: hb.phase="council" for player battles; zones att cols 0–2 / def cols 10–12; reposition own units free within zone; policy assault(+8% dmg dealt)/hold(−8% dmg taken)/stratagem(enemy morale −8 at start); 開戰 → phase player.
4. **Ambush/co-op**: hide on forest/mountain consumes action; hidden excluded from enemy targets/ZOC/render; reveal on attack (×1.3 first strike) or enemy adjacency; AI def hides chance 0.3. Co-op: +15% per adjacent ally of target (max 2), logged 連攜.

## Tasks
1. Units+vice+comp rebuild (+tests: mains/vices assignment, unitStats, comp conservation).
2. Council phase (+tests: zone validation, policy, start).
3. Duels (+tests: gate, stance matrix, KO rout, 3-round decision).
4. Ambush+co-op (+tests: hidden targeting exclusion, reveal bonus, coopBonus).
5. UI: council/duel renders, 單挑/埋伏 buttons, vice pips, help text; screenshot verify; commit+push.