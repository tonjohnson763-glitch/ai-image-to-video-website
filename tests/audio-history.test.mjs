import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { historySql, audioItem } from "../src/lib/audio-history.ts";

test("audio history isolates account and business, orders ties and checks refund ledger", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE eva_calls(id INTEGER,user_id,business,created_at,state,error,result_json,duration,billed_credits,credits,held_credits);
    CREATE TABLE credit_ledger(user_id,amount,kind,ref);
    INSERT INTO credit_ledger VALUES ('other',2,'refund',11),('me',2,'refund',10),('me',1,'refund',9);`);
  const insert = db.prepare("INSERT INTO eva_calls VALUES (?,?,?,1,'failed_refunded','audio_submit_failed',NULL,4,0,2,2)");
  for (let i = 0; i < 12; i++) insert.run(i,"me","audio");
  insert.run(12,"other","audio");
  insert.run(13,"me","image");
  const list = db.prepare(historySql);
  const first = list.all("me",0).map(audioItem);
  assert.equal(first.length,11);
  assert.equal(first[0].id,"11");
  assert.equal(first[0].refund,"退款待确认");
  assert.equal(first[1].refund,"已退积分");
  assert.equal(first[2].refund,"退款待确认");
  assert.deepEqual(list.all("me",10).map(r=>r.id),[1,0]);
  db.close();
});

test("only successful HTTPS media is exposed", () => {
  const row = {state:"succeeded",result_json:'{"audioUrl":"https://example.org/a","durationSec":3}'};
  assert.equal(audioItem(row).url,"https://example.org/a");
  assert.equal(audioItem(row).seconds,3);
  for (const result_json of ["{", '{"audioUrl":"javascript:void(0)"}'])
    assert.equal(audioItem({...row,result_json}).url,null);
  const pending = audioItem({...row,state:"refund_pending",error:"private upstream error"});
  assert.equal(pending.url,null);
  assert.equal(pending.refund,"退款处理中");
  assert.equal(pending.status,"生成失败");
});
