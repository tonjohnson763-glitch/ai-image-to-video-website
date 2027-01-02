import test from "node:test";
import assert from "node:assert/strict";
import { readChat } from "../src/lib/language-stream.ts";
import { supportsFetchStream } from "../src/lib/browser-compat.ts";

function stream(source, disconnect = false) {
  const bytes = new TextEncoder().encode(source);
  let i = 0;
  return new Response(new ReadableStream({
    pull(c) {
      if (i < bytes.length) c.enqueue(bytes.slice(i, ++i));
      else if (disconnect) c.error(Error("offline"));
      else c.close();
    }
  }), {headers:{"Content-Type":"text/event-stream; charset=utf-8"}});
}
const partial = ': ping\r\n\r\ndata: {"delta":"你"}\r\n\r\ndata: {"delta":"好"}\r\n\r\n';
test("bytewise Chinese CRLF events, comments and terminal frame", async () => {
  assert.equal(supportsFetchStream(),true);
  const updates = [];
  const result = await readChat(stream(partial+'data: {"done":true}\r\n\r\n'), text => updates.push(text));
  assert.deepEqual(updates,["你","你好"]);
  assert.equal(result.text,"你好");
});
test("offline, EOF, incomplete done and invalid data leave visible text unresolved", async () => {
  for (const response of [stream(partial,true),stream(partial),stream(partial+'data: {"done":true}\n'),
    stream(partial+'data: {\n\n')]) {
    let displayed;
    await assert.rejects(readChat(response,text => { displayed = text; }));
    assert.equal(displayed,"你好");
  }
});

test("delivered pending text is displayed and returned for unlock", async () => {
  let shown="";
  const r=await readChat(new Response(JSON.stringify({error:"pending",code:"REVIEW_PENDING",text:"已送达回复",delivered:true}),{status:409,headers:{"Content-Type":"application/json"}}),t=>{shown=t;});
  assert.equal(shown,"已送达回复"); assert.equal(r.code,"REVIEW_PENDING"); assert.equal(r.text,"已送达回复");
  let shown2="";
  const r2=await readChat(stream(partial+'data: {"error":"pending","code":"REVIEW_PENDING"}\n\n'),t=>{shown2=t;});
  assert.equal(r2.text,"你好"); assert.equal(shown2,"你好");
});

test("aborting a stalled SSE read cancels its source and releases its lock", async () => {
  let cancelled=0;
  const body=new ReadableStream({cancel(){ cancelled++; }});
  const ac=new AbortController();
  const read=readChat(new Response(body,{headers:{"Content-Type":"text/event-stream"}}),()=>{},ac.signal);
  assert.ok(body.locked);
  ac.abort();
  await assert.rejects(read,/stream_interrupted/);
  assert.equal(cancelled,1);
  assert.equal(body.locked,false);
});
