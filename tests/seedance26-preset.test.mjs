import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("seedance26 preset batch1",()=>{
  const lib=read("src/lib/seedance26-preset.ts"),route=read("src/app/api/eva-assistant/chat/route.ts"),page=read("src/app/language/page.tsx");
  for(const s of ["【时长画幅】","【参考绑定】","【主体状态】","【分时节拍】","【光线】","【机位终点】","【声音排除】"]) assert.ok(lib.includes(s),s);
  assert.match(lib,/4-30秒/); assert.match(lib,/0-3s建立面部/); assert.match(lib,/validateSeedance26/);
  assert.match(route,/seedance26Preset\(body\.presetId\)/); assert.match(route,/role: "system", content: preset\.system/);
  assert.match(page,/提示词/); assert.match(page,/seedance26-lock15/); assert.match(page,/validatePreset/);
  assert.match(lib,/happywan-general/); assert.match(lib,/kling45-general/);
  assert.match(lib,/HappyWan 视频提示词/); assert.match(lib,/Kling 4\.5/); assert.match(lib,/4-45秒/);
  assert.match(lib,/HappyWan/); assert.match(lib,/Kling 4\.5/);
});
test("preset v2 redesign",()=>{
  const lib=read("src/lib/seedance26-preset.ts"),page=read("src/app/language/page.tsx"),home=read("src/app/page.tsx");
  assert.match(lib,/PRESET_SPECS/); assert.match(lib,/validatePreset/);
  assert.match(page,/radiogroup/); assert.match(page,/生成提示词/); assert.match(page,/pickPreset/);
  assert.match(page,/validatePreset\(pid, m\.content\)/); assert.match(page,/presetModel=/);
  assert.match(home,/presetModel/); assert.match(home,/不会自动扣费/);
  assert.doesNotMatch(page,/aria-pressed=\{!!presetId\}/);
});
