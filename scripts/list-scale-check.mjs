import assert from "node:assert/strict";
import {join} from "node:path";
import {chromium} from "playwright-core";

const old=process.argv.includes("--baseline");
const browser=await chromium.launch({channel:"msedge"});
try{
  const origin="http://127.0.0.1:38479";
  const page=await browser.newPage({serviceWorkers:"block",viewport:{width:1480,height:920}});
  await page.route("**/*",route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin||!/^\/(?:index\.html|assets\/[^/]+\.(?:css|js|woff2)|mark\.svg)$/.test(u.pathname))return route.abort();
    return route.fulfill({path:join("dist",u.pathname)});
  });
  await page.addInitScript(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(ws,key){
      if(this.name==="workspaces"){
        for(let i=0;i<1000;i++){
          const hash=(i+1).toString(16).padStart(64,"0");
          const title="Study "+String(i).padStart(4,"0");
          ws.files[hash]={hash,name:title+".pdf",pages:1,texts:["page "+i],indexing:"ready"};
          ws.papers.push({id:crypto.randomUUID(),title,authors:"Lab",year:"2026",abstract:"Synthetic",
            status:"待读",added:i,inbox:false,favorite:false,tags:[],files:[hash]});
        }
      }
      return add.call(this,ws,key);
    };
  });
  await page.goto(origin+"/index.html");
  const nav=name=>page.getByRole("navigation",{name:"工作空间"}).getByRole("button",{name,exact:true}).click();
  await nav("文献库");
  await page.locator(".paper-card").first().waitFor();
  const total=await page.locator(".selection-total").first().textContent();
  assert.match(total,/1000/);
  const metrics=await page.evaluate(()=>[document.querySelectorAll("*").length,document.querySelectorAll(".library-page *").length,document.querySelectorAll(".paper-card").length]);
  console.log("Full page, library, cards",metrics);
  if(!old){
    assert(metrics[0] < 39443 * 0.30, "DOM reduction below 70%");
    assert(metrics[2]<=48 && metrics[2]>0);
    const pager=page.getByRole("navigation",{name:"文献库分页"});
    await page.getByLabel("全选当前结果",{exact:true}).check();
    await pager.getByLabel("页码").selectOption("20");
    await page.locator(".library-page .paper-card").filter({hasText:"Study 0999"}).waitFor();
    assert.equal(await page.locator(".paper-card").count(),40);
    assert(await page.getByLabel("全选当前结果",{exact:true}).isChecked());
    await nav("AI 助手");
    assert.equal(await page.locator(".paper-card").count(),0);
    assert.equal(await page.locator(".ai-paper").count(),48);
    await page.getByLabel("选中全部筛选文献").check();
    const ai=page.getByRole("navigation",{name:"AI 文献分页"}).getByLabel("页码");
    await ai.selectOption("20");
    assert.equal(await page.locator(".ai-paper").count(),40);
    await nav("文献库");
    assert.equal(await pager.getByLabel("页码").inputValue(),"20");
    assert(await page.getByLabel("全选当前结果",{exact:true}).isChecked());
    const start=performance.now();
    await page.getByRole("textbox",{name:"搜索文献",exact:true}).fill("Study 0567");
    await page.waitForFunction(()=>document.querySelectorAll(".paper-card").length===1);
    console.log("Keyword filtered ms",Math.round(performance.now()-start));
    await nav("Atlas");
    await page.locator(".ga-card").first().waitFor();
    assert((await page.locator(".ga-card").count())<=48);
    await page.getByLabel("全选筛选结果",{exact:true}).check();
    await page.getByRole("navigation",{name:"Atlas 分页"}).getByLabel("页码").selectOption("20");
    assert.equal(await page.locator(".ga-card").count(),40);
    assert(await page.getByLabel("全选筛选结果",{exact:true}).isChecked());
    await nav("AI 助手");
    assert.equal(await ai.inputValue(),"20");
    assert(await page.getByLabel("选中全部筛选文献").isChecked());
    await nav("Atlas");
    assert.equal(await page.getByRole("navigation",{name:"Atlas 分页"}).getByLabel("页码").inputValue(),"20");
    assert(await page.getByLabel("全选筛选结果",{exact:true}).isChecked());
    await nav("文献库");
    assert.equal(await page.locator(".paper-card").count(),1);
    console.log("OK: 1000 records, last page, all selection, hidden cards, search, navigation and Atlas");
  }
}finally{await browser.close();}
