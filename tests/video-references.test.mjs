import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { referenceLimit, referenceError, validateReferences } from "../src/lib/video-references.ts";
import { trimExtras } from "../src/lib/reference-draft.ts";
import { frameMime } from "../src/lib/frame.ts";
registerHooks({ resolve(name, ctx, next) {
  return next(name.startsWith("./") && !name.endsWith(".ts") ? name + ".ts" : name, ctx);
}});
const { evaVideoBody } = await import("../src/lib/eva.ts");
const input = { imageUrl: "https://example.invalid/1", prompt: "test", duration: 5, resolution: "720P" };
for (const [id, max] of [
  ["happywan-nv", 50],
  ["magi-2", 10],
  ["h3-20s-landscape", 9],
  ["h3-20s-portrait", 9],
  ["h3-30s-landscape", 9],
  ["h3-30s-portrait", 9],
  ["h3-action", 9],
  ["h3-atmosphere", 9],
  ["h3-dialogue", 9],
  ["h3-reference", 8],
  ["happywan-720p", 50],
  ["happywan-nv-request-line-l", 50],
  ["happywan-request", 50],
  ["o-magi-2", 10],
  ["seedance-2-5-request-line-p", 30],
  ["seedance-2-6-request-line-p", 30],
  ["veo3.1-lite", 3],
  ["veo3.1-lite-hd", 3],
  ["seedance-2-0-fast-second-line-l", 9],
  ["seedance-2-0-mini-second-line-l", 9],
  ["seedance-2-0-mini-second-special", 9],
  ["seedance-2-0-second-line-l", 9],
  ["seedance-2-5-flash-second-line-js", 10],
  ["seedance-2-5-flash-second-line-l", 10],
  ["seedance-2-5-second-line-js", 30],
  ["seedance-2-5-second-line-l", 30],
  ["kling-4.5-preview", 9],
]) test(id + " boundary and ordered fields", () => {
  assert.equal(referenceLimit(id), max);
  const extraImageUrls = Array.from({length:max-1}, (_,i) => "https://example.invalid/"+(i+2));
  const body = evaVideoBody({...input,extraImageUrls}, id);
  assert.deepEqual(id.endsWith("-l") ? body.reference_assets.map(a=>a.url) : body.reference_images,
    [input.imageUrl,...extraImageUrls]);
  assert.equal(body.prompt, input.prompt);
  assert.equal(body.first_frame, undefined);
  assert.equal(body.first_frame_image, undefined);
  assert.throws(()=>evaVideoBody({...input,extraImageUrls:[...extraImageUrls,"overflow"]},id),/最多/);
  assert.throws(()=>evaVideoBody({...input,extraImageUrls,lastImageUrl:"tail"},id),/互斥/);
});
test("unconfirmed siblings remain single", () => {
  for (const id of ["happywan-prime","happywan-request-line-p","kling-4.5-preview-A","seedance-2-6-second-line-l","seedance-2-5-second-line-j","h3-video","seedance-2-0-second-line-j",undefined]) {
    assert.equal(referenceError(id,1,false),null);
    assert.match(referenceError(id,2,false),/最多支持 1/);
  }
});
test("switch retains ordered prefix and counts primary",()=>{
  assert.deepEqual(trimExtras([2,3,4],3),[2,3]);
  assert.deepEqual(trimExtras([2,3],1),[]);
});
test("server rejects mixed inputs, overflow, invalid content, oversize and unpriced requests",async()=>{
  const check = (file, key, id="happywan-nv")=>{
    const form = new FormData();
    form.append("referenceImage",file);
    if(key) form.append(key,"x");
    return validateReferences(form,id,frameMime);
  };
  assert.match(await check("x","lastImage"),/互斥/);
  assert.match(await check("x","referenceVideo"),/视频/);
  assert.match(await check("x",null,"happywan-prime"),/最多/);
  assert.match(await check(new File(["junk"],"fake.png")),/JPG/);
  assert.match(await check(new File([new Uint8Array(10485761)],"big.png")),/10MB/);
  const png = Buffer.from("89504e470d0a1a0a0000000d494844520000020000000200000000000049454e4400000000","hex");
  assert.match(await check(new File([png],"image.png")),/收费待确认/);
});
