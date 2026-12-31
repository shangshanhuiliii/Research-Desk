# 研读台架构导读

## v1.3.0 · 双语文献库 · 2026-12-31

论文对象保留 title 作为原文题名。titleZh 为可选中文译名，titleAliases 为可选旧题名数组。paperTitles.ts 处理修订和合并。收集箱提交时逐字段核对初始值，文献库编辑器在同一事务内检查两项题名。修改题名不更改附件路径、指纹及论文 ID。

search.ts 为本机标题、中文译名、Atlas 简称和旧名提供检索文本。界面将中英文相邻空格的紧凑写法也加入匹配。knowledgeSync.ts 投影两个可选字段，题录生成器与索引构建器保留原有主键和版本。查询旧索引时先检查列是否存在。MCP 元数据检索仍是短语匹配，重建索引后可用新字段。

## v1.2.3 · 独立阅读窗口与多窗口同步 · 2026-12-29

同源工作台按论文提供阅读数据，保留相关项目、证据和跨论文关联所需的题录。独立链接可以离线回退。文字研读推迟到首次查看原文时加载 PDF，滚动停稳后释放远离视口的已渲染画布。首次阅读状态随位置增量提交，连续修订复用已验证视图，多个窗口将镜像同步合并到可用的工作台。


## v1.2.2 · 逐页正文分离与离线检索 · 2026-12-29

IndexedDB v3 按库、附件指纹、索引代次和页块保存正文。旧库按 32 个附件暂存，每块读回比对，修订一致才切换。继续索引、笔记和原始 PDF 的存储边界保持独立。首页保留摘要、首部短摘及定位信息，正文检索在独立线程执行。按需缓存上限 12 份且按文字估算不超过 4 MiB。解析预览按指纹重新读取和校验，备份导出还原完整页文本。


## v1.2.1 · 开库与多窗口内存 · 2026-12-29

工作区写入和增量修改在同一事务提交修订号。只读视图通过弱引用复用，编辑和备份保留独立副本。聚焦合并刷新，知识同步在提交前重新核对修订，无待办时跳过恢复索引。


## v1.2.0 · 界面性能与完整交付 · 2026-12-27

方案 B 完成大库备份、编辑冲突保护、派发核对、知识库快照和列表性能优化。

文献库、Atlas、收集箱、AI 助手和解析任务每页显示至多 48 条。页码旁给出当前区间与总数。全选覆盖该操作标示的全部结果，翻页保留勾选，请在发送前核对最终数量。筛选或切换专题可能改变可选范围。普通页面切换可找回文献库滚动位置和 AI 助手、Atlas 的列表状态，浏览器刷新或切换文献库后需重新确认。阅读器按需加载并随应用一起缓存。日用更新先停止旧客户端，并单独保管调用台账和研究任务。


## v1.1.24 · 知识索引及研究快照 · 2026-12-27

同一研判版本可以区分不同的初筛进度。外编稿件可按修订同步。

在设置中点击「核对并同步磁盘稿件」，复核修改后再独立更新知识索引。MCP 续读列表及长文回传 generatedAt，任务队列和报告回传 snapshot。仅传 revision 仍查历史研判事件。重复指纹的关联保留来源 ID，比较时以 paperIds 逐一指定。


## v1.1.23 · 解析许可和尝试保护 · 2026-12-27

对账异常时暂停新请求，隔离导读原文和后续私人补充。

占位和终态分开记录。确认重发时绑定回执编号和状态，同一 PDF 由磁盘目录互斥。材料生成后再核对稿件。若留下 .dispatch- 占位、pending 或损坏记录，保留台账及网关回执，停止派发并人工对账，切勿删记录解锁。新导入的配套导读使用原始副本，旧笔记可在笔记页面明确确认，后续私改只在选择个人笔记时使用。查刊默认关闭，原来明确开启的选择保留。链接只保留定位数据，摘录经同源标签页临时传递。


## v1.1.22 · 并发编辑和人工核查 · 2026-12-27

在 B1 上为笔记与矩阵增加写入冲突提示，人工引用核验可随备份恢复。

在设置选择目录备份，大库逐份写入并校验，恢复始终新建库。保留 complete.json 和所有 part 文件。恢复后补齐并核验磁盘 PDF，另查 Agent 索引。矩阵和笔记在同一个写事务中比对编辑起点，冲突时先复制输入再加载最新版。人工引用判定写入工作区，不依赖扫描缓存，只有同版本同位置才能复用。


## 逐篇解析

[输入选择](src/analysisInput.ts) 按附件选择带页码的正文、正文加页图、PDF 或带版本的 arXiv 链接。[解析任务](src/AnalysisTasks.tsx) 独立选择生成深度、核对材料并签发预览请求。[解析服务](scripts/analysis.mjs) 限定每篇的发送方式和输出上限。具体规则见 [AI 解析流程](docs/architecture/AI解析流程.md)。

## Agent 本机知识库

从 [知识库结构](docs/architecture/本机知识库.md) 了解版本归组、同步边界和索引格式。前端 knowledgeSync 从已保存的工作空间生成投影，knowledge-mirror 按库保存。knowledge-catalog 核验附件，knowledge-build 与 knowledge-index 生成分代资料。research 命令和 knowledge-service 复用 knowledge-query 的只读查询。索引维护与查询权限分开。

## 导入题录

pdf.ts 与 abstractQuality.mjs 负责本机提取。arxiv.mjs 将完整现代编号、版本号、arXiv URL 和对应 DOI 归一为基础编号。storage.ts 按附件保存该编号。发表查询优先使用已核验的记录。知识库补全与网页写回见[本机知识库](docs/architecture/本机知识库.md)。

## 配套导读与分析范围

导入页调用 companionNotes.ts 核对配对文件和指纹。storage.ts 把副本写入当前库的 Note，使用附件和 Markdown 指纹生成稳定 ID。同一版本、同一原帖保留已存副本。相同标题、arXiv 编号或 DOI 只作版本提示，不将不同指纹的 PDF 静默合并。

noteSources.ts 仅将有拾阅标头和原帖链接的配套记录识别为第三方导读。GuidePane 显示当前附件的导读。SourcePicker 在助手和报告中复用，检索和材料预览遵守用户勾选。私人来源默认关闭，关联想法仅在选中后读取并由论文 ID 过滤。

AnalysisTasks.tsx 在轻量模式下展示文字材料，analysis.mjs 使用模式、模板与材料指纹校验预览。模型结果保留在本机调用记录，Paper.briefs 按附件和模式保存副本，支持 Markdown 导出。完整精读仍按 readings 文档流转。轻量任务不改变原稿或全文质检状态。

## 想法库

- [IdeaBank](src/IdeaBank.tsx) 由工作空间导航打开，按当前文献库加载。允许独立创建，关联本库论文后可通过已有工作区写入器复制为 ResearchQuestion。用同一 ID 识别已复制的条目。
- [ideaFiles](src/ideaFiles.ts) 使用文件头记录阶段、标签、星标、论文 ID 和时间。Markdown 分区存放原话、问题、查新、实验和笔记。只识别固定的章节标记，正文可以有自己的标题。获取列表后按库写入现有研读缓存，离线回退只读。
- [本机研读服务](scripts/readings.mjs) 提供 `/api/readings/<library>/ideas` 列表和 `ideas/<UUID>.md` 文档。首次写入防重名，更新携带文件 SHA-256 作为 If-Match，按库目录串行核对后原子替换。备份按文件校验并在新库重建。

## Atlas 发表信息

- `src/publications.ts` 管理当前文献库的查询队列。普通 PDF 导入和首次 Atlas 迁移登记新附件，全文索引完成后按指纹去重、依次查询。切库取消旧队列。打开现有库只读取本机索引，不触发外部检索。
- `src/AtlasPublication.tsx` 提供题录、筛选器和更新对话框。`src/AtlasDesk.tsx` 依据当前选定的 PDF 版本计算搜索结果与数量。手册、论文编辑字段和已确认标签独立保留。
- `scripts/publications.mjs` 同时接入开发、预览和正式服务。GET 读取当前库的 `publications.json`，POST 查询单份题录，按库串行写入临时文件后替换索引。文件以 PDF 的 SHA-256 为键，在 `YDT_PDF_ROOT` 或默认文献库下按库隔离，不纳入 Git。
- `scripts/publication-lookup.mjs` 只向预设的题录服务查询标识符或题名，在本机匹配作者、题名及出版类型。设置 `YDT_PUBLICATION_NETWORK=off` 可关闭服务端联网查询。`src/publicationData.mjs` 统一校验与合并规则，保留更强来源。每份结果先写磁盘，再分批同步至附件缓存。整库 ZIP 包含已同步的题录，旧备份仍可恢复。

## Atlas 发表统计

- `src/AtlasDesk.tsx` 将当前库或专题的文献、主方向和当前 PDF 版本的题录传给 `src/atlasStats.ts`。统计只在统计页或相关结果列表中计算，独立于文献探索的搜索框和勾选项。
- 先用标准化的正式 DOI 建立分组，再通过 arXiv 编号关联缺少 DOI 的记录。一个预印本有多个不同正式 DOI 时保留各个 DOI，避免传递合并。优先使用更强的发表证据，再比较版本号和核对时间。无标识符时按文献 ID 区分。
- `src/AtlasStatistics.tsx` 根据同一份数据绘制概况、年份、状态、渠道和研究方向。点击后把分组条件交给文献探索重新计算 ID 集合，允许进一步筛选、阅读、比较或建立专题。切换文献库或专题时重置统计范围。
- 视图不写入论文，不额外存储聚合结果，不引入图表库、模型调用或新的联网请求。

## 其他模块

参见[研读工作区](docs/architecture/论文研读工作区.md)、[磁盘稿件](docs/architecture/数据存储与版本管理.md)、[整篇精读](docs/architecture/AI解析流程.md)和[跨论文研究与迁移](docs/architecture/跨论文研究与迁移.md)。

研读台是面向个人科研者的中文桌面 Web 应用。一篇 PDF 从收集箱进入文献库后，用户可以在阅读器里把某段原文存为批注，再从项目矩阵引用这条批注。点击矩阵中的出处，会打开当时引用的 PDF 版本和原段。

## AI 助手与 Atlas

- [AssistantDesk](src/AssistantDesk.tsx) 选择论文和任务。[AssistantChat](src/AssistantChat.tsx) 在主页面及阅读侧栏共用问答预览、历史与来源。取材和服务端请求见 [AI 解析流程](docs/architecture/AI解析流程.md)。
- [全库研究分析](src/ResearchReport.tsx) 共用范围选择、进度与按章预览。[本地分析逻辑](src/libraryReport.ts) 顺序读取各篇当前附件的 Markdown，复用分类与对照规则。[模型报告](src/modelReport.ts) 规划分批与汇总，[发送预览](src/ReportPreview.tsx) 负责确认、串行请求和本次窗口内的手动重试。保存时复用专题文档存储，来源按论文 ID 和附件指纹回查。
- [AtlasDesk](src/AtlasDesk.tsx) 是当前库的工作区。[AtlasSpaceEditor](src/AtlasSpaceEditor.tsx) 管理专题成员和方向。[AtlasReports](src/AtlasReports.tsx) 展示可外部编辑的 Markdown。详见 [专题与迁移](docs/architecture/跨论文研究与迁移.md)。

## 程序在哪里运行

| 位置 | 职责 | 源码入口 |
| --- | --- | --- |
| 浏览器主线程 | React + TypeScript 界面、工作区状态、导入、PDF.js 阅读器。页面通过 `change(draft => …)` 提交用户编辑 | [App.tsx](src/App.tsx)、[model.ts](src/model.ts)、[storage.ts](src/storage.ts) |
| 浏览器 Worker | 按页内段落建立语义索引，合并关键词与向量排名，将结果按论文返回 | [ragSearch.worker.ts](src/ragSearch.worker.ts)、[ragRanking.ts](src/ragRanking.ts) |
| 本机 Node.js 服务 | 正式版提供静态资源、本地 PDF 目录和模型接口，开发版 Vite 挂载同一组处理函数 | [serve.mjs](scripts/serve.mjs)、[vite.config.ts](vite.config.ts) |
| 模型服务 | 本机 Ollama 负责向量、总结和本机回答。用户确认云端问答后，由本机 Node 服务向指定服务发送已预览的材料 | [local-ai.mjs](scripts/local-ai.mjs)、[rag-service.mjs](scripts/rag-service.mjs) |

桌面「研读台」快捷方式通过 `wscript.exe` 运行启动脚本。脚本在 Windows 临时目录持有一个独占写句柄，合并同时发起的启动，进程退出时系统释放句柄。健康检查在脚本内完成，服务尚未运行时通过 WMI 给 Node 分配隐藏的控制台，服务就绪后直接打开浏览器。项目内的 `启动研读台.cmd` 也调用同一脚本。见 [启动脚本](scripts/launch.vbs)。

工作台服务读取 `dist/`，地址为 `http://127.0.0.1:4173`。首次请求本机模型列表时，共用的 Ollama 接口先尝试现有服务，只有本机连接被拒绝时才按需启动便携版。并发请求共用启动中的进程，在有限时间内等候模型服务就绪。实现见 [模型接口](scripts/local-ai.mjs)。调试服务可用 `npm start`，开发预览用 `npm run dev`。更新前端日用版运行 `npm run build`。开发端口与日用端口各有独立的浏览器资料。启动和环境准备见 [README](README.md)。

## 一条证据怎样保存

1. **导入和入库。** 「导入 PDF」页面将选择或拖入的文件交给 `importFiles`。它按文件内容计算 SHA-256，复制 PDF，提取元数据，创建 `inbox: true` 的 `Paper`。`syncLibraryFiles` 根据现有论文与附件关系补齐本地 PDF 目录，收集箱合并同标题论文时也复用这一流程。PDF.js 按页提取正文，分批保存到 `Attachment.texts`，中断后从已保存页继续。实现见 [storage.ts](src/storage.ts)。
2. **批注和回跳。** `Paper.files` 保存附件指纹。一条 `Note` 可以独立存在，也可带有 `source: Jump`。`Jump` 绑定附件指纹和从 1 开始的页码，选区可保存页内归一化矩形。语义检索还保留原文、上下文和偏移，`offset` 指向该页原始字符串中的 UTF-16 位置。改动分段或阅读器定位时，需保留这个坐标基准。
3. **项目矩阵。** `Project.paperIds` 关联论文，同一论文可加入多个项目。`Cell` 按项目、论文和列存放结论，`sources` 保存本篇论文的笔记或批注 ID。修改笔记正文或缩放 PDF 后，矩阵仍能通过同一来源回查原段。

文献库在展示时按标题首字母排序。卡片和列表使用同一组结果，中文和英文通过拼音索引边界分入同一组 A–Z 首字母。旧库或备份中的「手动排序」回到默认排序，保留原有的论文、附件和引用。见 [文献库](src/Library.tsx) 和 [Unicode 拼音索引规则](https://www.unicode.org/reports/tr35/49/tr35-collation.html)。

「打开所在文件夹」提交文献库和论文的磁盘 ID，由本机 PDF 服务解析并核实目标目录。Windows 脚本请求资源管理器显示或恢复该目录，检查目标窗口可见后，服务才返回成功。若打开失败，前端提供已核实的目录路径。见 [本机 PDF 接口](scripts/local-pdfs.mjs) 和 [Windows 文件夹打开脚本](scripts/show-paper-folder.vbs)。

**数据落点。** IndexedDB 的 `yandutai-workspaces` 按文献库 ID 保存 `Workspace`，包含论文、页文本、笔记、项目、矩阵和阅读位置。普通磁盘目录按文献库和论文 ID 保存 PDF，同篇多个版本在同一目录。OPFS 保存可在本机服务关闭时读取的浏览器副本，阅读器在浏览器副本缺失时尝试从磁盘目录读取并核对指纹。工作台标签页用 `bindWorkspaceWriter` 绑定发起编辑的库，阅读标签页用 `modifyLibrary` 写入打开时的库。备份将 `workspace.json`、清单和 PDF 写入 ZIP，恢复时校验并切换到新库。实现见 [storage.ts](src/storage.ts)、[localFiles.ts](src/localFiles.ts) 和 [backup.ts](src/backup.ts)。

## 改功能从哪里读

| 任务 | 首先查看 | 关键联系 |
| --- | --- | --- |
| 导航、首页、设置、全局快捷键 | [App.tsx](src/App.tsx)、[Home.tsx](src/Home.tsx)、[readerNavigation.ts](src/readerNavigation.ts)、[ReaderWindow.tsx](src/ReaderWindow.tsx)、[PageRange.tsx](src/PageRange.tsx) | 工作台通过 React 状态切页。各处的 `openPaper` 在点击时打开浏览器新标签页，原标签页保留来源页面。 |
| 文献卡片、分类与标签、两种搜索 | [Library.tsx](src/Library.tsx)、[PaperCard.tsx](src/PaperCard.tsx) | 分类和标签归一化在 [organization.ts](src/organization.ts)。普通关键词查找走 [search.ts](src/search.ts)，直接匹配论文信息与逐页文本。 |
| PDF 显示、选字和本文查找 | [readerViewer.ts](src/readerViewer.ts)、[pdf.ts](src/pdf.ts) | 按附件指纹读取本机 PDF。Mozilla PDF.js 的 `PDFViewer` 管理页面、画布、文字层、缩放和链接，`PDFFindController` 返回当前附件的逐处匹配。 |
| 阅读进度、批注与检索出处 | [Reader.tsx](src/Reader.tsx)、[ReaderEvidence.tsx](src/ReaderEvidence.tsx) | `paperId` 选论文，`target?: Jump` 指定版本与原段。阅读器负责工具栏、阅读位置和写入，证据组件将已有矩形或文字摘录定位到官方页面。 |
| 收集箱、项目、矩阵、笔记页 | [Collections.tsx](src/Collections.tsx) | 四类界面在同一个文件中，按组件名找 `Inbox`、`ProjectDetail`、`MatrixEditor`、`Notes`。 |
| 卡片摘要和总结编辑 | [summaryPreview.ts](src/summaryPreview.ts)、[SummaryEditor.tsx](src/SummaryEditor.tsx) | 显示优先级为手写总结、已保存的 AI 总结、原文摘要。手写和 AI 总结分别保存。 |
| 按想法检索、综合回答 | [ragSearch.ts](src/ragSearch.ts)、[RagAnswer.tsx](src/RagAnswer.tsx) | 检索处理已入库论文，按当前筛选返回卡片。回答只引用命中的 PDF 摘录，编号由界面绑定到原段。 |

语义向量属于可重建数据，单独存入 IndexedDB 的 `yandutai-semantic-cache`。缓存按文献库、模型名称与版本指纹（`digest`）、分段策略版本隔离。修改分段或向量输入方式时要考虑旧缓存是否仍可复用。恢复备份后，向量按需重建。相关实现见 [ragVectorCache.ts](src/ragVectorCache.ts) 和 [ragSearch.worker.ts](src/ragSearch.worker.ts)。

云端密钥仅在本机 Node 服务内存中保存。改动云端问答时，界面预览和实际发送应继续共用同一份载荷构造逻辑。见 [ragPayload.mjs](src/ragPayload.mjs) 和 [rag-service.mjs](scripts/rag-service.mjs)。

## 阅读器接入约定

- 阅读标签页使用 URL 片段携带文献库 ID、论文 ID 和可选的 `Jump`。启动入口据此挂载阅读器。读取附件、重新关联和保存修改都使用传入的文献库 ID。每次 IndexedDB 事务提交后，`BroadcastChannel` 通知同库的其他标签页重读资料。工作台恢复备份或切换文献库后，已打开的论文仍可写回原库。
- 项目锁定 `pdfjs-dist@4.10.38`。阅读器使用同一发行包的官方 web 组件和样式。画布与文字层共用官方页面尺寸。批注另存入研读台，项目矩阵继续引用原笔记 ID。阅读主题作用于画布的显示效果。字体、字符映射、PDF Worker 和批注图标随正式版离线缓存。见 [阅读器样式](src/reader.css) 和 [离线构建](scripts/offline.mjs)。
- PDF 自带语言标记时由官方组件应用。未标记的 PDF 页面使用语言代码 `und`。如果页面继承工作台的中文界面语言，Edge 可能给西文文字层选择等宽字形，导致拖到屏幕上的词尾却漏掉最后一个字母。
- 已存批注的矩形以页面左上角为原点，四个数依次为位置和宽高相对于整页的比例。官方阅读器重绘或回收页面时，证据组件会重新挂载这些矩形。无需迁移旧库或重新提取论文。
- 本文查找使用 PDF.js 返回的当前文字层偏移。文献库搜索和 RAG 仍使用入库时的逐页正文，二者的偏移基准不同。打开 RAG 出处时，先核对附件、页和已存摘录的偏移，再对照文字层中的实际字形。换行、空格和兼容连字可映射回原字形，同页重句可借助前后文消歧。无法可靠定位带偏移的摘录时，在原页展示已存摘录。

## 解析质量检查

入口在 [AI 助手](src/AssistantDesk.tsx) 与 [精读任务](src/AnalysisTasks.tsx)。[检查面板](src/QualityCheck.tsx) 复用 [单版本扫描](src/qualityRunner.ts) 和 [引文及渲染检查](src/readingAudit.mjs)。[作者摘要提取](src/abstractQuality.mjs) 用于新导入 PDF 与已有稿件复核。快检、完整检查和回执的边界见 [AI 解析流程](docs/architecture/AI解析流程.md)。

## 知识卡与研究档案

AtlasDesk 接入 KnowledgeCards 和 CoveragePanel，分别查看卡片、证据、相似线索与逐篇研究任务。IdeaBank 中的 IdeaResearch 只在用户触发时读取本库索引并建立新的研究档案。查询与任务接口、库内文件布局、证据状态见[本机知识库](docs/architecture/本机知识库.md)。

## 科研 Agent 接入

设置页 KnowledgeIndex 加载 AgentDesk。knowledge-service 将本机连接请求路由到 agent-connection，按当前库生成配置并用官方 SDK Client 验证 stdio 进程。research-mcp 只注册指定范围可用的工具。agent-journal 在授权任务旁边追加研判修订与专题发现。边界与恢复方式见[本机知识库](docs/architecture/本机知识库.md)。
