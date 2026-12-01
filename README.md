这是复刻 AlecaFrame 的非官方中文版。


从 0.1.6 起，已安装客户端使用签名文件清单检查更新，只下载哈希发生变化的文件数据；OCR、ONNX Runtime 等未变化依赖会跳过。文件替换前备份，启动未确认或更新中断时可回滚。首次安装仍使用完整安装包；0.1.5 及更早版本需要一次完整包迁移。

软件同时提供 **NSIS 安装版**（`TennoLedger_<version>_x64-setup.exe`）与 **Windows 便携版**（`TennoLedger_<version>_x64-portable.zip`）：
- 便携版通过程序同级目录中的 `portable` 标记文件（或启动参数 `--portable`）启用自包含模式，所有数据库、日志、主题、缓存、通知组件及 WebView2 本地存储均保存在同级 `data/` 目录中，不写入 `%APPDATA%`、`%LOCALAPPDATA%` 或 `%USERPROFILE%\.myframe`。
- 便携版支持原地增量更新（复用同一套 `incremental.json` 与 `incremental.bin`），升级时仅替换 `myframe-desktop.exe`、`collector/` 与 `helper/`，保留 `portable` 标记与 `data/`，且禁用 NSIS 安装包回退。新版便携压缩包不包含 `data/`，手动覆盖解压同样保留既有数据；删除整个便携目录即彻底卸载。

构建仍运行 tools/build-update.ps1。产物除完整安装包外还包括 `TennoLedger_<version>_x64-portable.zip`、`incremental.json`、`incremental.json.sig` 与 `incremental.bin`；所有资产与 `SHA256SUMS.txt` 必须同一 Release 发布。更新清单使用既有 Tauri 私钥签名，下载源必须支持 HTTP Range。tools/test_incremental_update.py 在隔离目录验证更新、占用、篡改、启动失败、中断恢复与便携数据保留。

下载与更新镜像：
- GitHub Releases（主源）：https://github.com/SevenThRe/TennoLedger-Releases/releases/latest
- GitLab Releases（国内镜像源）：https://gitlab.com/SevenThRe/TennoLedger-Releases/-/releases
- 客户端会自动进行网络连通性检查，默认优先使用 GitHub，GitHub 不可达或下载失败时自动回退至 GitLab 镜像；也可以在“帮助”页手动运行“网络检查”并查看各源状态与延迟。`tools/publish-update.ps1 -Publish` 会同步发布至 GitHub 与 GitLab（也可单独运行 `tools/publish-gitlab-release.ps1`）。
