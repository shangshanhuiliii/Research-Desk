import assert from "node:assert/strict";
import {lookupPublication} from "./publication-lookup.mjs";

const title="Measuring progress in a mock graphical user interface", author="Amy Example", paper={title,authors:author};
const arxiv="2601.12345", doi="10.1234/mock.1";
const formal={DOI:doi,type:"proceedings-article",title:[title],author:[{given:"Amy",family:"Example"}],
  "container-title":["Findings of the Association for Computational Linguistics: EMNLP 2026"],published:{"date-parts":[[2026]]}};
const listing=(venue,venueid)=>({id:"mock123",content:{
  title:{value:title},authors:{value:[author]},venue:{value:venue},venueid:{value:venueid},
}});
const submitted=listing("ICLR 2027 Conference Submission","ICLR.cc/2027/Conference/Submission");
const atom=(comment="")=>`<feed><entry><id>http://arxiv.org/abs/${arxiv}v2</id><title>${title}</title>
  <author><name>${author}</name></author><summary>Accepted at ACL 2027</summary>
  <arxiv:comment>${comment}</arxiv:comment></entry></feed>`;
const seen=[];
function mock({feed="<feed></feed>",items=[],notes=[]}={}) {
  return async (url,options)=>{
    seen.push([url,options]);
    const {hostname,pathname}=new URL(url);
    if (hostname==="export.arxiv.org") return new Response(feed);
    if (hostname==="api.crossref.org") return Response.json({message:pathname==="/works"?{items}:items[0]});
    if (hostname==="api2.openreview.net") return Response.json({notes});
    throw new Error("Unexpected destination");
  };
}

// Advance only this isolated test's clock to skip real inter-request waits.
const now=Date.now;
let time=now();
Date.now=()=>time+=4000;
try {
  const found=await lookupPublication({...paper,doi},mock({items:[formal]}));
  assert.deepEqual([found.status,found.venue,found.year,found.source],["已出版","Findings of EMNLP",2026,"https://doi.org/"+doi]);
  assert.equal(seen.length,1);
  const viaBoth=await lookupPublication({...paper,arxiv,doi},mock({items:[formal]}));
  assert.equal(viaBoth.doi,doi);
  assert.equal(seen.length,2);
  const fallback=await lookupPublication({...paper,arxiv},mock({feed:"unavailable",items:[formal]}));
  assert.equal(fallback.doi,doi);
  assert.match(fallback.note,/arXiv/);
  const chapter={...formal,type:"book-chapter","container-title":["An Example Book Series"]};
  const linked=atom().replace("</entry>","<arxiv:doi>"+doi+"</arxiv:doi><arxiv:journal_ref>ECAI 2026</arxiv:journal_ref></entry>");
  const book=await lookupPublication({...paper,doi},mock({items:[chapter],feed:linked}));
  assert.equal(book.venue,"ECAI");
  const other=await lookupPublication({...paper,doi},mock({items:[chapter],feed:linked.replace(doi,"10.1111/different")}));
  assert.equal(other.type,"书籍章节");
  assert.equal(await lookupPublication({...paper,doi:"10.1234/different"},mock({items:[formal]})),null);
  assert.equal(await lookupPublication(paper,mock({items:[formal,{...formal,DOI:"10.1234/mock.2"}]})),null);
  assert.equal((await lookupPublication({title},mock({items:[formal]}))).doi,doi);
  assert.equal(await lookupPublication({title},mock({items:[formal,{...formal,DOI:"10.1234/mock.2"}]})),null);
  assert.equal(await lookupPublication(paper,mock({items:[{...formal,author:[{given:"Other",family:"Example"}]}]})),null);
  assert.equal(await lookupPublication({...paper,arxiv:"2601.99999"},mock({feed:atom()})),null);
  const pre=await lookupPublication({...paper,arxiv},mock({feed:atom("Submitted to ACL 2027"),notes:[submitted]}));
  assert.deepEqual([pre.status,pre.year,pre.arxiv],["仅查到预印本",null,arxiv]);
  const claim=await lookupPublication(paper,mock({feed:atom("Accepted to EACL 2027 Findings.")}));
  assert.deepEqual([claim.status,claim.venue],["作者自述","Findings of EACL"]);
  const workshop=listing("ICML 2026 AIWILD","ICML.cc/2026/Workshop/AIWILD");
  const work=await lookupPublication(paper,mock({notes:[workshop,submitted]}));
  assert.deepEqual([work.status,work.venue],["工作坊已列出","ICML · AIWILD"]);
  const colm=listing("COLM 2026 Efficient Reasoning","colmweb.org/COLM/2026/Workshop/Efficient_Reasoning");
  assert.equal((await lookupPublication({title},mock({notes:[colm]}))).venue,"COLM · Efficient Reasoning");
  const main=listing("NeurIPS 2026 Evaluations and Datasets Track poster","NeurIPS.cc/2026/Evaluations_and_Datasets_Track");
  const list=await lookupPublication(paper,mock({notes:[workshop,main]}));
  assert.deepEqual([list.status,list.venue,list.type],["会议已列出","NeurIPS","评测与数据集赛道"]);
  await assert.rejects(lookupPublication({...paper,doi},async()=>new Response("",{status:503})),/Crossref.*503/);
  assert.ok(seen.every(([url,options])=>!decodeURIComponent(url).includes("Example") &&
    options.redirect==="error" && options.signal instanceof AbortSignal));
} finally {
  Date.now=now;
}
console.log("Publication lookup: identity, ambiguity, acceptance, workshops and HTTP failures passed.");
