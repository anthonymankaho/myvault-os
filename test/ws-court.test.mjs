import { test } from "node:test";
import assert from "node:assert/strict";
import { RANKS, RANK_ORDER, OFFICES, OFFICE_BY_KEY, officeName, affinityOf, tierOf, INITIAL_RANKS } from "../games/ws-court.mjs";

test("affinityOf maps internal relation value to 0-100", () => {
  assert.equal(affinityOf({ value: -100 }), 0);
  assert.equal(affinityOf({ value: 100 }), 100);
  assert.equal(affinityOf({ value: 0 }), 50);
  assert.equal(affinityOf({ value: -80 }), 10);
  assert.equal(affinityOf({ value: 61 }), 81);
});

test("tierOf boundaries match spec: 同盟>80 普通>50 險惡>30 敵對>10 ≤10戰爭", () => {
  assert.equal(tierOf(81).key, "alliance");
  assert.equal(tierOf(80).key, "normal");
  assert.equal(tierOf(51).key, "normal");
  assert.equal(tierOf(50).key, "tense");
  assert.equal(tierOf(31).key, "tense");
  assert.equal(tierOf(30).key, "hostile");
  assert.equal(tierOf(11).key, "hostile");
  assert.equal(tierOf(10).key, "war");
  assert.equal(tierOf(0).key, "war");
  assert.equal(tierOf(81).name, "同盟");
  assert.equal(tierOf(10).name, "戰爭");
});

test("RANKS bonuses: 王+10 公+7 伯+5 侯+3", () => {
  assert.equal(RANKS.wang.bonus, 10);
  assert.equal(RANKS.gong.bonus, 7);
  assert.equal(RANKS.bo.bonus, 5);
  assert.equal(RANKS.hou.bonus, 3);
  assert.deepEqual(RANK_ORDER, ["hou", "bo", "gong", "wang"]);
});

test("OFFICES: 10 grades, bonuses 10 down to 1, slots and fees", () => {
  assert.equal(OFFICES.length, 10);
  assert.deepEqual(OFFICES.map((o) => o.bonus), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.equal(OFFICE_BY_KEY.chancellor.slots, 1);
  assert.equal(OFFICE_BY_KEY.generalissimo.slots, 1);
  assert.equal(OFFICE_BY_KEY.shangqing.slots, 2);
  assert.equal(OFFICE_BY_KEY.yaqing.slots, 2);
  assert.equal(OFFICE_BY_KEY.qing.slots, 3);
  assert.equal(OFFICE_BY_KEY.wudafu.slots, 4);
  assert.equal(OFFICE_BY_KEY.shangdafu.slots, null);
  assert.equal(OFFICE_BY_KEY.chancellor.fee, 500);
  assert.equal(OFFICE_BY_KEY.langzhong.fee, 100);
});

test("officeName: Chu chancellor displays as 令尹", () => {
  assert.equal(officeName("chancellor", "chu"), "令尹");
  assert.equal(officeName("chancellor", "qin"), "相國");
  assert.equal(officeName("shangqing", "chu"), "上卿");
});

test("INITIAL_RANKS historical defaults", () => {
  assert.equal(INITIAL_RANKS.zhou, "wang");
  assert.equal(INITIAL_RANKS.chu, "wang");
  assert.equal(INITIAL_RANKS.wu, "wang");
  assert.equal(INITIAL_RANKS.yue, "wang");
  assert.equal(INITIAL_RANKS.song, "gong");
  assert.equal(INITIAL_RANKS.qin, "bo");
  assert.equal(INITIAL_RANKS.zheng, "bo");
  assert.equal(INITIAL_RANKS.qi, "hou");
  assert.equal(INITIAL_RANKS.zhao, "hou");
});