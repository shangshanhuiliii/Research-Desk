// Exercises the real HTTP handler. The only real transport is to this ephemeral loopback server.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

const root=await mkdtemp(join(tmpdir(),"desk-publication-service-"));
const transport=globalThis.fetch;
const library=randomUUID(), other=randomUUID();
const file=join(root,library,"publications.json");
const input={hash:"a".repeat(64),title:"A Synthetic Study of Interface Recovery",authors:"Ada Test",
  doi:"10.9999/fixture",arxiv:""};
const weak={...input,doi:"",arxiv:"2601.12345"};
const requests=[];
let server, outage=false;
try {
  process.env.YDT_PDF_ROOT=root;
  process.env.YDT_PUBLICATION_NETWORK="off";
  globalThis.fetch=async address=>{
    const url=new URL(address);
    requests.push(url);
    if (url.hostname==="export.arxiv.org")
      return new Response(`<feed><entry><id>https://arxiv.org/abs/${weak.arxiv}v1</id>
        <title>${input.title}</title><author><name>Ada Test</name></author></entry></feed>`);
    if(url.hostname==="api2.openreview.net")return Response.json({notes:[]});
    if(url.hostname!=="api.crossref.org")throw Error("Unexpected request");
    if(outage)return new Response(null,{status:503});
    if(url.search)return Response.json({message:{items:[]}});
    return Response.json({message:{DOI:input.doi,title:[input.title],author:[{given:"Ada",family:"Test"}],
      type:"proceedings-article","container-title":["International Conference on Learning Representations 2026"],
      published:{"date-parts":[[2026]]}}});
  };
  const {handlePublications}=await import("./publications.mjs");
  server=createServer((req,res)=>handlePublications(req,res,()=>res.writeHead(404).end()));
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  const base="http://127.0.0.1:"+server.address().port+"/api/publications/";
  async function call(id,body,expected=200,headers={}) {
    const result=await transport(base+id,{method:body?"POST":"GET",redirect:"error",
      headers:{"X-Research-Workspace":"publications","Content-Type":"application/json",...headers},
      body:JSON.stringify(body)});
    const reply=await result.json();
    assert.equal(result.status,expected,JSON.stringify(reply));
    assert.match(result.headers.get("cache-control"),/no-store/);
    return reply;
  }
  await call(library,undefined,403,{"X-Research-Workspace":""});
  await call(library,input,403,{Origin:"https://example.org"});
  await call(library+"/bad",undefined,400);
  await call(library,input,503);
  delete process.env.YDT_PUBLICATION_NETWORK;
  await call(library,{...input,hash:"bad"},400);
  await call(library,{...input,previous:{status:"已出版",source:"javascript:void(0)"}},400);
  assert.deepEqual(await call(library),{});
  assert.deepEqual(await readdir(root),[]);
  assert.equal(requests.length,0);

  const confirmed=await call(library,input);
  assert.deepEqual([confirmed.status,confirmed.venue,confirmed.year,confirmed.doi],["已出版","ICLR",2026,input.doi]);
  assert.deepEqual(JSON.parse(await readFile(file,"utf8")),{[input.hash]:confirmed});
  assert.deepEqual(await call(other),{});
  const weaker=await call(other,weak);
  assert.equal(weaker.status,"仅查到预印本");
  const retained=await call(library,weak);
  assert.deepEqual(retained,{...confirmed,checkedAt:retained.checkedAt});
  assert(retained.checkedAt>=confirmed.checkedAt);
  assert.deepEqual(await call(other),{[input.hash]:weaker});
  assert.deepEqual(await call(library),{[input.hash]:retained});

  outage=true;
  await call(library,input,502);
  assert.deepEqual(await call(library),{[input.hash]:retained});
  outage=false;
  const invalid=JSON.stringify({[input.hash]:{...confirmed,source:"javascript:void(0)"}});
  await writeFile(file,invalid);
  await call(library,undefined,409);
  await call(library,input,409);
  assert.equal(await readFile(file,"utf8"),invalid);
  assert.deepEqual(await readdir(join(root,library)),["publications.json"]);
  assert(requests.every(u=>u.protocol==="https:" &&
    ["api.crossref.org","export.arxiv.org","api2.openreview.net"].includes(u.hostname) &&
    !u.href.includes(input.hash) && !u.href.includes(library)));
  console.log("OK: publication access, offline guard, local persistence, library isolation, weaker results, outage and bad index");
} finally {
  server?.closeAllConnections();
  if(server?.listening)await new Promise(resolve=>server.close(resolve));
  globalThis.fetch=transport;
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
