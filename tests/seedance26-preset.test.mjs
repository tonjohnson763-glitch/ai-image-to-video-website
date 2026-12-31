import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=p=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("seedance26 preset batch1",()=>{
  const lib=read("src/lib/seedance26-preset.ts"),route=read("src/app/api/eva-assistant/chat/route.ts"),page=read("src/app/language/page.tsx");
  for(const s of ["【时长画幅】","【参考绑定】","【主体状态】","【分时节拍】","【光线】","【机位终点】","【声音排除】"]) assert.ok(lib.includes(s),s);
  assert.match(lib,/4-30秒/); assert.match(lib,/0-3s建立面部/); assert.match(lib,/validateSeedance26/);
  assert.match(route,/seedance26Preset\(body\.presetId\)/); assert.match(route,/role: "system", content: preset\.system/);
  assert.match(page,/Seedance 2\.6 提示词/); assert.match(page,/seedance26-lock15/); assert.match(page,/validateSeedance26\(m\.content\)/);
  assert.match(lib,/happywan-general/); assert.match(lib,/kling45-general/);
  assert.match(lib,/HappyWan 视频提示词/); assert.match(lib,/Kling 4\.5/); assert.match(lib,/4-45秒/);
  assert.match(page,/HappyWan 提示词/); assert.match(page,/Kling 4\.5 提示词/);
});
