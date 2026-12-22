import sharp from 'sharp';

export function createPlannerClient({ baseUrl, modelId, reasoningEffort, token }) {
  async function request(route, timeout, body) {
    if (!token) throw new Error('请在 .env 中设置 PLANNER_API_KEY。');
    const send = () => fetch(new URL(route, baseUrl), {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
      redirect: 'error',
    });
    const started=Date.now();
    let response;
    try {
      response = await send();
    } catch (error) {
      if (!(error instanceof TypeError) || error.message !== 'fetch failed') throw error;
    }
    // Retry a transient gateway/connection failure once, never a refusal or a client error.
    if (!response || [502, 503, 504].includes(response.status)) {
      await response?.body?.cancel();
      if(Date.now()-started>timeout/2) throw new DOMException('GPT 响应超时，请稍后重试。','TimeoutError');
      await new Promise(resolve => setTimeout(resolve, 1200));
      response = await send();
    }
    if (!response.ok) throw new Error(`GPT 接口返回 HTTP ${response.status}。`);
    return response.json();
  }

  async function probe() {
    const models = await request('models', 8000);
    if (!models.data?.some((model) => model.id === modelId)) {
      throw new Error(`当前 GPT 接口未列出模型 ${modelId}。`);
    }
  }

  async function ask({ system, prompt, imagePaths = [], maxTokens = 1200, schema }) {
    const content = [{ type: 'input_text', text: prompt }];
    for (const image of imagePaths) {
      const { path: imagePath, label, maxEdge = 512 } = typeof image === 'string' ? { path: image } : image;
      if (label) content.push({ type: 'input_text', text: label });
      const buffer = await sharp(imagePath).rotate().resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true }).jpeg().toBuffer();
      content.push({ type: 'input_image', image_url: `data:image/jpeg;base64,${buffer.toString('base64')}`, detail: 'auto' });
    }
    const response = await request('responses', 150_000, {
      model: modelId,
      instructions: system,
      input: [{ role: 'user', content }],
      reasoning: { effort: reasoningEffort },
      store: false,
      // The Responses budget covers hidden reasoning as well as the JSON output.
      max_output_tokens: maxTokens + 4096,
      text: { format: { type: 'json_schema', name: 'market_film', strict: true, schema } },
    });
    if (response.status === 'incomplete') throw new Error('GPT 未完成本次输出。');
    if (response.status !== 'completed') throw new Error('GPT 未返回已完成的响应。');
    const parts = response.output?.filter((item) => item.type === 'message').flatMap((item) => item.content || []) || [];
    if (parts.some((part) => part.type === 'refusal')) throw new Error('GPT 拒绝处理本次输入。');
    const output = parts.filter((part) => part.type === 'output_text').map((part) => part.text).join('');
    try {
      const value = JSON.parse(output);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* Report an invalid result without logging the model output. */ }
    throw new Error('GPT 未返回有效的 JSON 对象。');
  }

  // Stateless Responses requests keep each role's transcript isolated.
  async function choose({system,context,tools,images=[]}) {
    const content=[{type:'input_text',text:JSON.stringify(context)}];
    for(const file of images){
      const jpeg=await sharp(file).rotate().resize({width:1024,height:1024,fit:'inside',withoutEnlargement:true}).jpeg().toBuffer();
      content.push({type:'input_image',image_url:'data:image/jpeg;base64,'+jpeg.toString('base64'),detail:'auto'});
    }
    const response=await request('responses',150000,{
      model:modelId,instructions:system,reasoning:{effort:reasoningEffort},store:false,
      input:[{role:'user',content}],tools,tool_choice:'required',parallel_tool_calls:false,max_output_tokens:5000
    });
    const calls=response.output?.filter(x=>x.type==='function_call')||[];
    if(response.status!=='completed'||calls.length!==1)throw Error('本次没有返回唯一的工具调用。');
    return {name:calls[0].name,args:JSON.parse(calls[0].arguments)};
  }
  return { ask, probe, choose };
}
