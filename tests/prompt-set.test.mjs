import test from "node:test";
import assert from "node:assert/strict";
import { buildPromptSet } from "../src/lib/prompt-set.ts";

test("每种范围均有六个不同镜头，每份可单独复制且保留场景限制", () => {
  for (const scope of [undefined, "只拍外观", "只拍内饰"]) {
    const prompts = buildPromptSet("海边停车，咖啡杯留在车内，不出现人物", scope);
    assert.equal(prompts.length, 6);
    const views = prompts.map(({ text }) => {
      assert.match(text, /海边停车，咖啡杯留在车内，不出现人物/);
      assert.match(text, /理想 L6/);
      assert.doesNotMatch(text, /同上|上一张/);
      const shot = text.match(/取景：(.+)/)[1];
      if (scope === "只拍外观") assert.doesNotMatch(shot, /杯架|后座|座垫|椅背/);
      if (scope === "只拍内饰") assert.doesNotMatch(shot, /轮毂|轮拱|车尾|车头/);
      return shot;
    });
    assert.equal(new Set(views).size, 6);
  }
});

test("无效描述不生成空模板，最大长度描述不截断", () => {
  assert.throws(() => buildPromptSet(" \n\t"), /画面描述/);
  const limit = "雨".repeat(1999) + "晴";
  assert.ok(buildPromptSet(limit).every(p => p.text.includes(limit)));
  assert.throws(() => buildPromptSet(limit + "天"), /画面描述/);
});
