# 方案 B 验收记录

临时库与合成资料，模型响应仅模拟。时间取本机时钟。

## B0 · 隔离基线

npm run build、npm run test:isolated 通过。共 36 项入口（含浏览器冒烟与 35 项专项）。单独无地址运行和未知专项均按预期退出 1，临时测试根数量前后均为 0。

边界与回退。发布副本未包含未完成的连接实验，未接触正式服务。可通过 v1.1.21 查看基线。

## B1 · 目录备份与恢复

构建和 Chrome、Edge 冒烟，reading-files、publications-ui、cards、organization、assistant-ui 通过。node scripts/reading-files-check.mjs --large 使用独立 Edge 配置往返 192 × 32 MiB 合成附件及 1 份小附件，拒绝单 ZIP，导出 43.63 秒，恢复 43.77 秒。另测离线、稿件错版、目录两轮往返、缺标记、损坏件、65535 条目及旧 ZIP。

边界与回退。首次临时隐私会话配额不足，改为一次性独立配置。负载为浏览器私有目录，不代表实际外置设备。目录含 complete.json 才可恢复。核对后再清理未完成的新目录。服务台账和 Agent 档案单独保管。

## B2 · 并发编辑和人工核查

构建、Chrome 和 Edge 冒烟、matrix、analysis-ui、analysis-quality、reading-files 通过。双页写同笔记保留先提交值，同格基线冲突拒绝，清缓存、换稿及 ZIP 恢复核对人工判定。

边界与回退。双页用例覆盖存储写入及同格比较函数，未穷举浏览器调度时序。未提交的标签页草稿不属于已保存备份。回退前保留新版目录和判定字段。

## B3 · 解析许可和尝试保护

构建、analysis、analysis-ui、assistant、assistant-ui、matrix、publications-ui 通过。模拟 286 次派发，另覆盖占位冲突、同号状态变化、无效 JSON、身份不匹配、终态故障首项后停领、私改不外发、查刊默认关闭和回跳地址无摘录。

边界与回退。用预置占位模拟跨进程冲突，未模拟断电。旧版没有可信导读原文的需人工确认。保留旧回执和未决占位，回退时停发。

## B4 · 知识索引及研究快照

构建、agent-journal、research-mcp、knowledge-evidence、knowledge-query、agent-desk-ui、knowledge-ideas、coverage、knowledge-cards、knowledge-index、reading-files 通过。覆盖同号不同进度，错误索引时间、长文续读、重复副本比较、800 篇冻结任务和单份稿件外部修改。

边界与回退。既有任务和真实知识库未重建。旧客户端续页改为携带首段返回的时间或快照，更新客户端前可保留旧索引只读。

## B5 · 大库数据访问和预览

构建、双浏览器冒烟、matrix、knowledge-query、research-mcp、knowledge-ui、analysis、analysis-ui、reading-files、research、refactor-scale 通过。knowledge-mirror-check --large 验证 65 MiB 快照。Edge 下 100 / 1000 / 5000 / 10000 篇合成库分别为 246802 / 2469802 / 12361802 / 24726802 字节，首次笔记写入 2 / 8 / 24 / 47 ms，各 30 次连续写入，位置 p95 为 0.6 / 0.5 / 0.7 / 0.5 ms，正文 p95 为 0.8 / 0.6 / 0.6 / 0.5 ms。双窗冲突、增量合并、快照、位置单独写入额外镜像请求 0。万篇限额 1 的预览选择 1，待下轮 9999。内存 SQLite 千篇 50 页同 ID 和指纹遍历由 652 ms 到 19 ms。

边界与回退。合成测量，不含真实库渲染、文件打开和传输。首笔写入和一般编辑仍读取工作区。镜像仍是有界单文件，超过 128 MiB 会拒绝更新。大批预览最多核对 512 项，未覆盖项需下轮重选或预览。见[数据保护与回退](../architecture/方案B数据保护与回退.md)。

## B6 · 界面性能与完整交付

npm run build 与 npm run test:isolated 全部通过，共 38 个入口（浏览器冒烟与 37 个专项）。旧知识卡检查曾期望网址携带原文，现同时断言网址不含摘录和临时槽位可取回原文，已复跑全套。Edge 千篇库分页前后整页节点 39443 → 2324，首屏挂载 48 张、末页 40 张。选择、切换、查询和分页通过。另测 1440 与 420 像素界面分页无溢出，离开文献库返回恢复 420 像素滚动位置。node scripts/batch-memory-check.mjs 290 模拟 290 篇全部保存，回收后末次采样 JS 堆 43 MiB，存活工作区最多 3 份。node scripts/reading-files-check.mjs --large 复测 6 GiB 与 1 小附件往返，node scripts/knowledge-mirror-check.mjs --large 复测 65 MiB 持久化通过。更多实测见[交付报告](../development/方案B交付报告.md)。

边界与回退。仅在隔离环境使用合成材料和模拟响应。构建保留大资源包提示。未切换日用服务、迁移正式资料、测试真实模型或部署常驻任务。切换前保留增量，任务及台账另存，见[回退说明](../architecture/方案B数据保护与回退.md)。
