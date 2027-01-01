import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { EVA_LLM_CATALOG, EVA_IMAGE_CATALOG } from '../src/lib/eva-llm-catalog.ts'
import { EVA_LLM_PUBLIC, EVA_IMAGE_PUBLIC } from '../src/lib/eva-public-catalog.ts'
import { EVA_CATALOG } from '../src/lib/eva-catalog.ts'
import { EVA_REQUEST_CATALOG } from '../src/lib/eva-request-catalog.ts'
import * as audio from '../src/lib/eva-audio.ts'
import { quoteFromCostMicro, yuanToMicro } from '../src/lib/money.ts'

export const rows = []
function add(category, m, unit, costs, source, sale = {}, status = '目录开放') {
  const format = fn => Object.entries(costs).map(([key,cost]) => {
    const value = fn(cost,key)
    return (key ? key+' ' : '') + value
  }).join(' / ')
  rows.push({
    category, upstream:m.upstream, id:m.id, status, unit,
    cost:format(x=>x), exact:format(x=>yuanToMicro(x)*18/1e6),
    credits:format((x,k)=>sale[k] ?? quoteFromCostMicro(yuanToMicro(x)).credits),
    source
  })
}
for (const m of EVA_LLM_CATALOG) {
  const p = EVA_LLM_PUBLIC.find(x=>x.id===m.id)
  const call = m.yuanPerCall !== null
  add('语言',m,call?'次':'百万 token',
    call?{'':m.yuanPerCall}:{入:m.inputYuanPerM,出:m.outputYuanPerM},'L',
    call?{'':p.creditsPerCall}:{入:p.inputCreditsPerM,出:p.outputCreditsPerM},
    p.available ? undefined : m.upstream==='gpt-6.1-terra'?'暂停·历史缺组':'暂停·历史移除')
}
for (const m of EVA_IMAGE_CATALOG) {
  const p = EVA_IMAGE_PUBLIC.find(x=>x.id===m.id)
  add('图片',m,'张',{'':m.yuanPerImage},'L',{'':p.creditsPerImage},p.available===false?'暂停':undefined)
}
const removed = ['eva-kling-4-5-preview-a','eva-seedance-2-0-mini-second-special','eva-magi-2']
for (const m of EVA_CATALOG) {
  const sale = ['eva-wan3-0-video','eva-wan3-0-video-prime'].includes(m.id)
    ? Object.fromEntries(Object.entries(m.rates).map(([k,v])=>[k,Math.round(v*180)/10])) : {}
  add('视频',m,'秒',m.rates,'S',sale,removed.includes(m.id)?'暂停·历史移除':undefined)
}
for (const m of EVA_REQUEST_CATALOG)
  add('视频',m,'次',m.prices,'R',{},m.unavailable?'暂停':m.upstream==='wan3-720p-ac'?'基线移除·待 Jordan':undefined)
add('音频',{id:audio.EVA_AUDIO_MODEL_ID,upstream:audio.EVA_AUDIO_UPSTREAM},'秒',
  {'':audio.EVA_AUDIO_COST_YUAN_PER_SEC},'A',{'':audio.EVA_AUDIO_CREDITS_PER_SEC})

export function compare(data) {
  const index = new Map(data.map(m=>[m.model_name,m]))
  if (!data.length || index.size!==data.length || data.some(m=>typeof m.model_name!=='string'||!m.model_name.trim()))
    throw Error('目录为空、ID 重复或缺失')
  const matched=[], absent=[]
  for (const row of rows) {
    if (!index.has(row.upstream)) absent.push(row.upstream)
    else {
      matched.push(index.get(row.upstream))
      index.delete(row.upstream)
    }
  }
  return {matched,absent,pending:[...index.values()].map(m=>({
    upstream:m.model_name,enable_groups:m.enable_groups??null,reason:'待核文档、分组和结算单价'
  }))}
}
export function table() {
  return ['|板块|upstream ID|站内 ID|站内状态或历史记录|单位|进货 ¥|理论积分|目录积分|enable_groups|出处|',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(r=>'|'+[r.category,r.upstream,r.id,r.status,r.unit,r.cost,r.exact,r.credits,'待核',r.source].join('|')+'|')
  ].join('\n')+'\n'
}
if (import.meta.main) {
  const {positionals:[file]} = parseArgs({allowPositionals:true})
  process.stdout.write(file ? JSON.stringify(compare(JSON.parse(readFileSync(file,'utf8')).data),null,2)+'\n' : table())
}
