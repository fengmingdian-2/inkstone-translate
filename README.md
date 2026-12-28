# Inkstone Translate · 砚台译稿

在 Windows 上打开 PDF，查看 OCR 结果，在页面任意位置写字、画线，和翻译员一起修改译稿。可以先导出样稿，确认后再结束对话。

[下载单文件 HTML](https://github.com/fengmingdian-2/inkstone-translate/releases/download/v0.1.0-beta.1/Inkstone-Translate.html) · [发行记录和校验值](https://github.com/fengmingdian-2/inkstone-translate/releases/tag/v0.1.0-beta.1) · [npm](https://www.npmjs.com/package/inkstone-translate) · [引用和致谢](https://github.com/fengmingdian-2/inkstone-translate/blob/v0.1.0-beta.1/ACKNOWLEDGMENTS.md)

Windows x64 · 公开测试版 0.1.0-beta.1 · 自带模型密钥 · 仅限非商业使用

![砚台译稿工作台，图片中的用量来自合成样例和本机模拟服务](https://raw.githubusercontent.com/fengmingdian-2/inkstone-translate/v0.1.0-beta.1/docs/workbench.png)

## 打开工作台

1. 建议使用 Windows 11 x64、Edge、.NET Framework 4.8 和英文 OCR 组件。直接下载约 238 KB 的 HTML，保存到本机后用浏览器打开。此途径无需安装 Python 或 Node。
2. 点击“保存通信桥”，在页面上校验得到的 `Inkstone-Bridge.exe`。文件未做代码签名。Windows 可能限制从本地网页保存的程序。请独立确认发布来源，遵循设备安全策略；若组织策略禁止执行，请联系管理员。文件校验只能证明内容是否匹配。
3. 手动运行通信桥，浏览器将打开随机本机地址。仅在可信的本机工作台填写服务地址和密钥，不要分享该地址。解析、手动编辑和打印无需密钥。
4. 选择 PDF，填写兼容的 API 基址、密钥、模型名和协议。支持 Responses 和 Chat Completions，远端地址使用 HTTPS，本机回环地址可使用 HTTP。默认无指定供应商。图像辅助需要支持图片输入的模型。
5. 在对话框输入翻译要求，点“开始翻译”。同一个框可以继续提问或要求修改。左侧展开“断点续传”查看历史。右栏显示翻译员动态和供应商返回的缓存计数。命中占比不能直接解释为折扣。
6. 出稿后系统等待复核。导出全文 HTML，在 Edge 打开后点击“打印或另存 PDF”。关闭前保存需要的资料，再点击“关闭服务”。只关标签页不会停止本机程序。

## 通过 npm 使用

已安装 Node.js 20+ 的 Windows x64 用户可选择下列任一命令。npm 包提供同一份 HTML。启动器只打开网页，通信桥由用户核对后手动运行。

```powershell
npx --yes inkstone-translate@0.1.0-beta.1
npx --yes inkstone-translate@0.1.0-beta.1 --verify
npx --yes inkstone-translate@0.1.0-beta.1 --export
```

`--verify` 校验包内的 HTML，`--export` 将其复制到当前目录，遇到重名文件会停止。

## 工作方式和隐私

- 识别框、填写框和笔画独立。可以补画 OCR 框，也可以不依赖识别结果直接写画。翻译期间仍可编辑。若回复与手工修改冲突，工作台会保留待核对的回复。
- 请求模型会将相关文字、上下文、词表、对话、画布及选定的页图发给所选服务。请只处理有权外发的文档。翻译、重试和并行对话可能计费，停止不能撤回已发送的请求。
- 按需启用“自动保存进度”。工作稿在 `%LOCALAPPDATA%\InkstoneTranslate\工作稿` 下以明文保存，含识别文字、填写、笔画、术语表和近期对话。原 PDF 和密钥字段不写入工作稿。不要把密钥写在翻译要求或文稿中。
- 重新打开相同 PDF 后可恢复工作稿并继续未完成页。旧 AT02 的本地目录不会自动导入，可尝试从原程序导出 Markdown 后回填。OCR 版本变化可能导致校验不通过。

## 已知限制

- 彩色表格或标题栏的填写框可能显示白底，浅色文字可能看不清。请在打印前核对，按需使用透明底或手动调整。首版保留此已知问题。
- 打印结果由页图、文字和笔画组成，原始图像可恢复，不能用于脱敏。书签、链接、表单和矢量对象不会完整保留。极窄框可能导致文字很小。
- 目前一次只处理一份 PDF，最大 128 MiB。彩色长文档可能占用大量内存。手填模型名。复杂双栏、数值、负号、表格和公式需要人工复核。
- 测试使用合成样页和本机模拟供应商。未经全部 Windows 环境与真实模型组合验证。

## 从源码构建

在 Windows x64 仓库根目录运行以下命令。构建使用 Python 3.10+ 和系统 C# 编译器。完整回归测试还需 Node 24+、Edge、PyMuPDF 和 Pillow。测试通过后会更新本地发布 HTML 和合成样例。编译结果可能因工具链及生成标识而有不同的哈希，发行校验文件只适用于对应发行产物。

```powershell
node --test .\测试\*.test.mjs
python -B -X utf8 .\测试\bridge_monitor.py
python -B -X utf8 .\源码\build.py --check
python -B -X utf8 .\测试\verify.py
```

## 许可

本项目原创部分按 [自定义 MIT-NC 条款](https://github.com/fengmingdian-2/inkstone-translate/blob/v0.1.0-beta.1/LICENSE) 公开源码，允许非商业使用、修改和再分发。商业使用需另获书面授权。该许可与标准 MIT 不同，未获 OSI 批准。第三方材料保留各自许可。

由 fengmingdian-2 发起和维护。感谢 Aster 的早期工作流设计，以及协作助手砚青（OpenAI Codex）参与 AT02 与砚台译稿的设计、实现和测试。
