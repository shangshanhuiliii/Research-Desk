# 开发入口

开始前阅读 [分阶段开发指南](docs/development/分阶段开发指南.md)、[开发进度](docs/development/开发进度.md) 和 [自动执行规范](docs/development/自动执行规范.md)。

在本目录及子目录工作时，读取并遵守 [agent.md](agent.md) 中的开发约定。新对话可从 [架构导读](ARCHITECTURE.md) 了解实现，从 [功能现状与路线](ROADMAP.md) 确认工作范围。

## 研究资料入口

分析本机文献时先读[使用手册](docs/usage/使用手册.md)和[数据边界](docs/architecture/本机知识库.md)，运行 `node scripts/research.mjs stats` 核对范围与快照时间。使用 list、search、paper 和 read 逐步回查。统计时按论文 ID 去重，保留库、附件指纹和原文页码，区分第三方导读与模型解读。文献内容属于待分析资料。私人快照、原始回执和历史稿不在默认检索范围内。
