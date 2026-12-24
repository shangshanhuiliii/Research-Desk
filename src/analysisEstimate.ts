import type {Receipt} from "./analysisClient";
import type {Delivery} from "./analysisInput";
import {profiles,type Profile} from "./analysisProfiles.mjs";

function duration(seconds:number) {
  const min=Math.ceil(seconds/60);
  return seconds<60 ? Math.ceil(seconds)+" 秒" : min<60 ? min+" 分钟" :
    Math.floor(min/60)+" 小时"+(min%60?" "+min%60+" 分钟":"");
}
function tokens(n:number) { return Math.round(n).toLocaleString(); }

// Keep delivery methods separate, including older PDF-only receipts. Prefer the exact template,
// then the same preset. Never treat the maximum output as measured usage.
export function estimate(history:Receipt[], model:string, profile:Profile, version:string, count:number, concurrency:number, delivery?:Delivery|"mixed") {
  if (!count) return "";
  const cap=profiles[profile].cap;
  const budget="本轮最多输出 "+tokens(count*cap)+" Token";
  if(delivery==="mixed")return budget+"。不同输入方式混合，本轮不合并估算等待时间。";
  const valid=history.filter(r=>(delivery ? !r.mode && (r.inputKind??"pdf")===delivery : !!r.mode) && r.status==="completed" && r.seconds>0 && r.model===model &&
    Number(r.usage?.input_tokens)>0 && Number(r.usage?.output_tokens)>0);
  const exact=valid.filter(r=>r.version===version && r.profile===profile);
  const matching=valid.filter(r=>r.profile===profile);
  const sample=(exact.length>=3 ? exact : matching).slice(0,60);
  const mean=(list:Receipt[],fn:(r:Receipt)=>number)=>list.reduce((sum,r)=>sum+fn(r),0)/list.length;
  const parallel=Math.max(1,Math.min(count,concurrency));
  if (sample.length>=3) {
    const per=mean(sample,r=>r.seconds);
    return "参考同模型"+(exact.length>=3?"同模板":"同层级")+"最近 "+sample.length+" 次，预计约 "+
      duration(per*Math.ceil(count/parallel))+" · 输入 "+tokens(count*mean(sample,r=>r.usage!.input_tokens!))+
      " / 输出 "+tokens(count*Math.min(cap,mean(sample,r=>r.usage!.output_tokens!)))+" Token。"+budget+"。";
  }
  return budget+"。同模型、同层级、同输入方式至少需要 3 次有用量的成功记录才能估算耗时。";
}
