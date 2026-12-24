// Both plain JSON and Responses SSE are accepted on a single HTTP request.
// An interrupted stream is never accepted as a complete document.
export async function readAnalysisResponse(response, record) {
  if (!/^text\/event-stream\b/i.test(response.headers.get("content-type") || "")) {
    return response.json();
  }
  const decoder = new TextDecoder();
  let buffer="", data=[], first, last;
  const deltas = new Map();
  function event() {
    const raw=data.join("\n");
    data=[];
    if (!raw || raw==="[DONE]") return;
    const item=JSON.parse(raw);
    if (item.type==="response.output_text.delta" && typeof item.delta==="string" && item.delta) {
      last=Date.now();
      first ??= last;
      record.firstTextSeconds=(first-record.started)/1000;
      const slot=(item.output_index??0)+":"+(item.content_index??0);
      deltas.set(slot,(deltas.get(slot)||"")+item.delta);
    }
    if (item.type==="response.completed" || item.type==="response.incomplete" || item.type==="response.failed") {
      if (last>first) record.textSeconds=(last-first)/1000;
      const reply=item.response;
      if (!reply || item.type!=="response.completed") return {...reply,status:"incomplete"};
      if (!reply.output_text) reply.output_text=[...deltas.values()].join("");
      return reply;
    }
    if (item.type==="error") throw Error("stream error");
  }
  for await (const part of response.body) {
    buffer+=decoder.decode(part,{stream:true});
    let i;
    while ((i=buffer.indexOf("\n"))>=0) {
      const line=buffer.slice(0,i).replace(/\r$/,"");
      buffer=buffer.slice(i+1);
      if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      if (!line) {
        const reply=event();
        if (reply) return reply;
      }
    }
  }
  buffer+=decoder.decode();
  if (buffer.startsWith("data:")) data.push(buffer.slice(5).trimStart());
  const reply=event();
  if (reply) return reply;
  throw Error("stream ended without completion");
}
