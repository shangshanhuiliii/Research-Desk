import { queryIndex } from "./knowledge-query.mjs";

const help = [
  "Research Desk · 本机 Agent 知识库（默认 JSON，所有范围均仅限本机）",
  "  coverage create --library 库ID --topic 题目 [--terms 词1,词2] [--hashes 指纹1,指纹2]",
  "  coverage list --library 库ID          查看任务",
  "  coverage step|run --library 库ID --task 任务ID [--batch 20]   推进一批或续跑至完成",
  "  coverage status|items|report --library 库ID --task 任务ID   逐篇结果用 items，报告可加 --markdown",
  "  related --library 库ID --hash 指纹      查看论文相似线索",
  "  compare --library 库ID --hashes 指纹1,指纹2 [--markdown]   按版本比较",
  "  evidence [--topic 主题] [--kind experiment] [--verification matched] [--benchmark 基准] [--method 方法]",
  "  search --method 方法                    按方法检索证据",
  "  cards [--id 论文ID] [--q 关键词] [--source 来源] [--category 方向]    查找按版本生成的知识卡",
  "  paper 论文ID --card | --analysis          查看知识卡或精读稿",
  "  stats                                  全库或指定库统计",
  "  list [--category 值] [--tag 值] [--year 年份] [--venue 名称] [--source 来源] [--missing 来源]",
  "  search 关键词 [--source 来源] [--category 值] [--tag 值] [--year 年份] [--venue 名称] [--hash 指纹]",
  "  paper 论文ID或指纹 [--hash 指纹]          库内版本及材料覆盖",
  "  read 论文ID或指纹 --source 来源 [--page 页码] [--hash 指纹]",
  "  duplicates [--kind exact|title|doi|arxiv]    重复线索",
  "  issues                                 核查异常",
  "  rebuild                                本地更新全库索引",
  "  来源为 abstract、overview、analysis、guide、pdf、classify、value、digest；search 可用 metadata。",
  "  查询可加 --library 库ID；列表加 --offset 0 --limit 20 翻页；read 默认 1 项，上限 10。",
].join("\n");
let [action,...argv] = process.argv.slice(2);
try {
  if (!action || ["--help","help","-h"].includes(action)) console.log(help);
  else if (action === "rebuild") {
    if (argv.length) throw Error("rebuild 始终按全库更新，不接受额外参数。");
    const { rebuild } = await import("./knowledge-build.mjs");
    console.log(JSON.stringify(await rebuild()));
  } else {
    const params = Object.create(null);
    const taskAction=action==="coverage" ? argv.shift() || "" : undefined;
    const markdown=(action==="compare" || taskAction==="report") && argv.includes("--markdown");
    if (markdown) argv.splice(argv.indexOf("--markdown"),1);
    if (action === "search" && argv.includes("--method")) action="evidence";
    if (action === "search" || (action==="evidence" && argv[0] && !argv[0].startsWith("--"))) params.q = argv.shift();
    if (action === "paper" || action === "read") params.id = argv.shift();
    if (action==="paper" && argv.includes("--card")) {
      action="cards";
      argv.splice(argv.indexOf("--card"),1);
    } else if (action==="paper" && argv.includes("--analysis")) {
      action="read";
      params.source="analysis";
      argv.splice(argv.indexOf("--analysis"),1);
    }
    while (argv.length) {
      const flag = argv.shift();
      if (flag === "--json") continue;
      const key = flag.slice(2);
      if (!/^--[a-z]+$/.test(flag) || !argv.length || key in params || argv[0].startsWith("--")) throw Error("查询参数有误，请运行 help。");
      params[key] = argv.shift();
    }
    if (taskAction !== undefined) {
      const permitted={
        create:["topic","hashes","terms"], list:[], status:["task"], step:["task","batch"],
        run:["task","batch"], report:["task"], items:["task","limit","offset","filter"]
      };
      if (!Object.hasOwn(permitted,taskAction) ||
          Object.keys(params).some(k=>k!=="library" && !permitted[taskAction].includes(k)))
        throw Error("研究任务参数无效，请运行 help。");
      for (const key of ["terms","hashes"]) if (key in params)
        params[key]=params[key].split(/[,，、;；]/u).map(s=>s.trim());
      for (const key of ["batch","limit","offset"]) if (key in params) {
        if (!/^\d+$/.test(params[key])) throw Error("批次和分页参数必须为整数。");
        params[key]=Number(params[key]);
      }
      const {coverage}=await import("./coverage.mjs");
      let task;
      do {
        task=await coverage(taskAction==="run" ? "step" : taskAction,params);
      } while (taskAction==="run" && !task.completed);
      console.log(markdown ? task.markdown : JSON.stringify(task));
    } else {
      const result=await queryIndex(action,params);
      console.log(markdown ? result.markdown : JSON.stringify(result));
    }
  }
} catch (e) {
  console.error(JSON.stringify({error:e.message}));
  process.exitCode = 1;
}
