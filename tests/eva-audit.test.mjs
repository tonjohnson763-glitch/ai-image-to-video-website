import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {rows,table,compare} from '../scripts/eva-audit.mjs'

test('0102 站内两种 ID 唯一，四个板块和计费单位闭合',()=>{
  assert.equal(new Set(rows.map(r=>r.id)).size,162)
  assert.equal(new Set(rows.map(r=>r.upstream)).size,162)
  const counts = Object.groupBy(rows,r=>r.category+r.unit)
  assert.deepEqual(Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v.length])),
    {语言次:13,'语言百万 token':31,图片张:27,视频秒:53,视频次:37,音频秒:1})
  assert.equal(rows.filter(r=>r.status.startsWith('暂停')).length,6)
})
test('理论售价及音频取整',()=>{
  for(const row of rows){
    const values = str=>str.split(' / ').map(v=>Number(v.split(' ').at(-1)))
    assert.deepEqual(values(row.exact),values(row.cost).map(x=>Number((x*18).toFixed(6))))
  }
  assert.equal(rows.find(r=>r.category==='音频').credits,'0.3')
})
test('模拟上游增减，双边闭合，缺资料只进待确认',()=>{
  const fixture = rows.slice(1).map(r=>({model_name:r.upstream}))
  fixture.push({model_name:'unknown-test'})
  const {matched,absent,pending} = compare(fixture)
  assert.equal(matched.length+absent.length,rows.length)
  assert.equal(matched.length+pending.length,fixture.length)
  assert.deepEqual(absent,[rows[0].upstream])
  assert.deepEqual(pending.map(r=>r.upstream),['unknown-test'])
  assert.ok(!rows.some(r=>r.upstream==='unknown-test'))
  assert.throws(()=>compare([]))
  assert.throws(()=>compare([...fixture,fixture[0]]))
})
test('对账表与目录一致',()=>{
  assert.equal(table(),readFileSync('docs/eva-0102-table.md','utf8'))
})
