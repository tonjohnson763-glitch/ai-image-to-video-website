// Seedance 2.5 适配层（火山方舟 Volcano Ark，未实测 stub）
// 环境变量：ARK_API_KEY（火山方舟 API Key，实名后在控制台创建）、
// ARK_SEEDANCE_MODEL 默认 doubao-seedance-2-5-260628、
// ARK_SEEDANCE_FLASH_MODEL 可选覆盖 Flash 模型 ID、
// ARK_API_BASE_URL 默认 https://ark.cn-beijing.volces.com/api/v3
// 开通条件（2026-12-11 核查）：实名认证 + 账户余额/节省计划/资源包任一满 ¥200。
// 官方价参考：720p 约 ¥1.51/秒，Flash 约 ¥0.99/秒，以控制台为准。
// 没配 ARK_API_KEY 时不调用，自动走演示模式。密钥只放服务端环境变量，勿提交 Git。

export function isSeedanceConfigured(): boolean {
  return Boolean(process.env.ARK_API_KEY?.trim());
}
function cfg(flash:boolean){
  return {
    key: process.env.ARK_API_KEY?.trim() ?? "",
    base: (process.env.ARK_API_BASE_URL?.trim() || "https://ark.cn-beijing.volces.com/api/v3").replace(/\/$/,""),
    model: flash
      ? (process.env.ARK_SEEDANCE_FLASH_MODEL?.trim() || process.env.ARK_SEEDANCE_MODEL?.trim() || "doubao-seedance-2-5-260628")
      : (process.env.ARK_SEEDANCE_MODEL?.trim() || "doubao-seedance-2-5-260628"),
  };
}
export async function submitSeedance(input:{
  imageBase64:string; imageMime:string; prompt:string;
  duration:5|10; aspect:"9:16"|"16:9"; flash:boolean;
}): Promise<string> {
  const c=cfg(input.flash);
  const res=await fetch(`${c.base}/contents/generations/tasks`,{
    method:"POST",
    headers:{Authorization:`Bearer ${c.key}`,"Content-Type":"application/json"},
    body:JSON.stringify({
      model:c.model,
      content:[
        {type:"text",text:input.prompt},
        {type:"image_url",image_url:{url:`data:${input.imageMime};base64,${input.imageBase64}`}},
      ],
      ratio:input.aspect, duration:input.duration,
      resolution:"720p", generate_audio:true, watermark:false,
    }),
  });
  const json=(await res.json().catch(()=>({}))) as {id?:string;error?:{message?:string};message?:string};
  if(!res.ok||!json.id) throw new Error(`Seedance 提交失败：${json.error?.message??json.message??res.statusText}`);
  return json.id;
}
export async function querySeedanceTask(providerTaskId:string, flash=false): Promise<{
  status:"processing"|"completed"|"failed"; videoUrl:string|null; error?:string;
}> {
  const c=cfg(flash);
  const res=await fetch(`${c.base}/contents/generations/tasks/${providerTaskId}`,{
    headers:{Authorization:`Bearer ${c.key}`},
  });
  const json=(await res.json().catch(()=>({}))) as {
    status?:string; content?:{video_url?:string};
    error?:{message?:string}; message?:string;
  };
  if(!res.ok) throw new Error(`Seedance 查询失败：${json.error?.message??json.message??res.statusText}`);
  if(json.status==="succeeded") return {status:"completed",videoUrl:json.content?.video_url??null};
  if(json.status==="failed"||json.status==="cancelled")
    return {status:"failed",videoUrl:null,error:json.error?.message??"Seedance 侧生成失败"};
  return {status:"processing",videoUrl:null};
}
