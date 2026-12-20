import { queryIndex } from "./knowledge-query.mjs";

const help = [
  "Research Desk · 本机 Agent 知识库（默认 JSON，所有范围均仅限本机）",
  "  stats                                  全库或指定库统计",
  "  list [--category 值] [--tag 值] [--year 年份] [--venue 名称] [--source 来源] [--missing 来源]",
  "  search 关键词 [--source 来源] [--category 值] [--tag 值] [--year 年份] [--venue 名称] [--hash 指纹]",
  "  paper 论文ID或指纹 [--hash 指纹]          库内版本及材料覆盖",
  "  read 论文ID或指纹 --source 来源 [--page 页码] [--hash 指纹]",
  "  duplicates [--kind exact|title|doi|arxiv]    重复线索",
  "  issues                                 核查异常",
  "  rebuild                                本地更新全库索引，唯一写操作",
  "  来源为 abstract、overview、analysis、guide、pdf、classify、value；search 可用 metadata。",
  "  查询可加 --library 库ID；列表加 --offset 0 --limit 20 翻页；read 默认 1 项，上限 10。",
].join("\n");
const [action,...argv] = process.argv.slice(2);
try {
  if (!action || ["--help","help","-h"].includes(action)) console.log(help);
  else if (action === "rebuild") {
    if (argv.length) throw Error("rebuild 始终按全库更新，不接受额外参数。");
    const { rebuild } = await import("./knowledge-build.mjs");
    console.log(JSON.stringify(await rebuild()));
  } else {
    const params = Object.create(null);
    if (action === "search") params.q = argv.shift();
    if (action === "paper" || action === "read") params.id = argv.shift();
    while (argv.length) {
      const flag = argv.shift();
      if (flag === "--json") continue;
      const key = flag.slice(2);
      if (!/^--[a-z]+$/.test(flag) || !argv.length || key in params || argv[0].startsWith("--")) throw Error("查询参数有误，请运行 help。");
      params[key] = argv.shift();
    }
    console.log(JSON.stringify(await queryIndex(action,params)));
  }
} catch (e) {
  console.error(JSON.stringify({error:e.message}));
  process.exitCode = 1;
}
