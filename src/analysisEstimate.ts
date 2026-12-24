import type {Receipt} from "./analysisClient";
import {pdfProfile,profiles,type Profile} from "./analysisProfiles.mjs";

function duration(seconds:number) {
  const min=Math.ceil(seconds/60);
  return seconds<60 ? Math.ceil(seconds)+" 秒" : min<60 ? min+" 分钟" :
    Math.floor(min/60)+" 小时"+(min%60?" "+min%60+" 分钟":"");
}
function tokens(n:number) { return Math.round(n).toLocaleString(); }

// Keep full-PDF and text-only traffic separate. Prefer the exact template,
// then the same preset. Never treat the maximum output as measured usage.
export function estimate(history:Receipt[], model:string, profile:Profile, version:string, count:number, concurrency:number) {
  if (!count) return "";
  const cap=profiles[profile].cap;
  const budget="本轮最多输出 "+tokens(count*cap)+" Token";
  const valid=history.filter(r=>r.status==="completed" && r.seconds>0 && r.model===model &&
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
  const pdf=valid.filter(r=>!r.mode).slice(0,60);
  if (pdfProfile(profile) && pdf.length>=3) {
    return "此层级样本不足。同模型最近 "+pdf.length+" 次全文请求平均 "+Math.round(mean(pdf,r=>r.seconds))+
      " 秒/篇。按原速度约 "+duration(mean(pdf,r=>r.seconds)*Math.ceil(count/parallel))+
      "，输入约 "+tokens(count*mean(pdf,r=>r.usage!.input_tokens!))+" Token。仅作参照，未计入层级差异。"+budget+"。";
  }
  return budget+"。同模型同层级至少需要 3 次有用量的成功记录才能估算耗时。";
}
