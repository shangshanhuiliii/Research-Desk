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
