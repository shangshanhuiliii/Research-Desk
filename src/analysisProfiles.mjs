// One budget table for the user preview and the server-side ticket.
// The ceiling includes reasoning tokens when the provider counts them.
export const profiles = {
  digest:    {label:"导读增强", tier:"L1", cap:1500,  rank:1, hint:"作者摘要与配套导读"},
  standard:  {label:"标准解析", tier:"L2", cap:3500,  rank:2, hint:"问题、方法、对照与局限"},
  deep:      {label:"深度教学", tier:"L3", cap:8000,  rank:3, hint:"技术机制、证据与研究机会"},
  replicate: {label:"复现研读", tier:"L4", cap:15000, rank:4, hint:"复现实验、审稿与验证方案"},
  quick:     {label:"快速精读", tier:"", cap:2000, rank:1, hint:"读全文，简要判断阅读价值"},
  custom:    {label:"自定义模板", tier:"", cap:24000, rank:0, hint:"按自定义任务组织全文研读稿"},
  classify:  {label:"快速分类", tier:"", cap:2000, rank:0, hint:"只生成分类建议与依据"},
  value:     {label:"研究价值分析", tier:"", cap:6000, rank:0, hint:"根据文字材料提出可验证的研究问题"},
};
export function profileLabel(id) {
  if (!id || !Object.hasOwn(profiles,id)) return "全文解析 · 层级未记录";
  const {tier,label}=profiles[id];
  return tier ? tier+" "+label : label;
}
export function pdfProfile(id) {
  return typeof id === "string" && Object.hasOwn(profiles,id) && !["digest","classify","value"].includes(id);
}
