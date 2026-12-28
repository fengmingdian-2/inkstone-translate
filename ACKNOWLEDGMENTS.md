# 来源、引用与致谢

## 项目沿革

Inkstone Translate（砚台译稿）由 [fengmingdian-2](https://github.com/fengmingdian-2) 发起和维护。它从 AT02 全文工作台原型演进而来。项目发起人提出将识别和填写分离、允许用户与模型自由编辑整页、让译稿在确认前持续可改，以及将工作台封装为单个 HTML 的设计要求。

感谢 [Aster Translate](https://github.com/fengmingdian-2/aster-translate) 及早期协作助手 Aster（Astra 6.3）。Aster 在原版的命名、翻译工具设计、可复核样稿与连续沟通流程上做了先行工作。原项目采用 AGPL-3.0-only，保留原许可。砚青是本轮协作助手 OpenAI Codex 的项目署名，参与 AT02 的工程实现、测试、文档和命名。软件维护与发布由项目发起人负责。

Inkstone 整合了同一工作区的轻量版 C# 通信桥、API 适配、单文件启动模板和 AT02 的工作台模块。保留 AT-MARKDOWN 标记以读取旧稿。运行不加载 Aster 的 Python 排版引擎、Node 中继、OnePagent 页面或 Marked 库。提及相关项目是为了说明来源与设计背景，不表示上游认可本项目。

## 技术参考

- [OnePagent](https://github.com/sligter/OnePagent) 提供了早期浏览器智能体工作台的设计参考。Aster 原版使用其 MIT 许可的实现。
- Doc2X 的 [版面 JSON](https://doc2x.noedgeai.com/help/zh-cn/api/doc2x-api-v3-json.html) 与 [文档翻译接口](https://doc2x.noedgeai.com/help/zh-cn/api/doc2x-api-v2-pdf-translation.html) 帮助我们研究页面位置、阅读顺序与上下文组织。Inkstone 使用自己的数据结构，运行时不需要 Doc2X 服务。
- Microsoft 的 [Windows.Data.Pdf](https://learn.microsoft.com/en-us/uwp/api/windows.data.pdf)、[Windows.Media.Ocr](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr) 及 Edge 的打印能力承担本机渲染、OCR 和浏览器打印。Windows、Edge 和 .NET Framework 使用各自的许可，不随项目分发。
- [Node.js](https://nodejs.org/)、[Python](https://www.python.org/)、[PyMuPDF](https://github.com/pymupdf/PyMuPDF) 和 [Pillow](https://github.com/python-pillow/Pillow) 用于开发、生成合成样例与验证 PDF，按各自许可另行安装。PyMuPDF 的 AGPL 或商业授权适用范围请参阅其上游说明。

## 建议引用

fengmingdian-2. *Inkstone Translate（砚台译稿）*. Version 0.1.0-beta.1, 2026. [GitHub Release](https://github.com/fengmingdian-2/inkstone-translate/releases/tag/v0.1.0-beta.1).

机器可读引用见 [CITATION.cff](https://github.com/fengmingdian-2/inkstone-translate/blob/v0.1.0-beta.1/CITATION.cff)。软件使用范围见 [LICENSE](https://github.com/fengmingdian-2/inkstone-translate/blob/v0.1.0-beta.1/LICENSE)。引用建议与软件许可分列。
