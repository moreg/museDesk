# Muse Desk

[Windows 下载](https://github.com/moreg/museDesk/releases/latest) · [构建记录](https://github.com/moreg/museDesk/actions/workflows/windows.yml)

Windows x64：选择 Setup EXE 安装，或完整解压 ZIP 运行 MuseDesk.exe。无需安装 Node.js。构建未配置代码签名，可在 PowerShell 用 `Get-FileHash 文件名 -Algorithm SHA256` 对照发布页的 SHA256SUMS.txt。

## 自动构建和发布

推送 main 或在 Actions 的 Windows x64 页面选 Run workflow 只构建测试包，不发布。构建成功后从 Artifacts 下载。推送与 package.json 版本一致的 vX.Y.Z 标签时，工作流才创建 GitHub Release，并附安装包、免安装包和校验文件。首次发布当前 1.0.0（先确保 main 构建成功）：

```bash
git switch main
git pull --ff-only
git tag v1.0.0
git push origin v1.0.0
```

后续补丁版本在干净、已同步的 main 上执行 `npm version patch`，再 `git push origin main --follow-tags`。不要覆盖已发布的标签。Windows 本地打包：`npm ci`、`npm test`、`npm run dist:win`，输出到 dist。

## 保护设置

- 首次升级清空批量勾选，不删除账号。新增账号默认不勾选，重启、修改勾选或保存设置后定时检查关闭。批量执行和启用定时都需确认总数（包含搜索隐藏项）。
- 批量检查遇到 401 或疑似登录页取消该账号勾选，403 或识别到人工验证提示也会停止整批和本机 API，429 停止整批和本机 API。提示仅按部分页面文字识别。请人工检查后再勾选。
- 本机 API 每天默认允许 50 次 POST，可在齿轮设置中调整。两个模式共用本机计数，按本机日期重置，已尝试发送的失败请求也计数。GET 和批量检查不计入。上游转发返回 401/403/429 后暂停接受后续调用，排查后手动停止并重新启动。
- “停止检查和 API”取消本机检查、定时器和 API 连接，不会撤回已提交给网站的任务。限额是本地保护设置，不是平台配额或不封号承诺。

## 使用说明

本机 API：点击左上 API。默认地址 http://127.0.0.1:18611/v1 。启动后复制本机密钥，每次启动重新生成，仅供本机桌面客户端，不接受浏览器 Origin。应用退出服务停止。
网页模式（实验）：先登录并选中一个账号。启动后在弹出的专用网页窗口确认登录并新建空白会话，再用 OpenAI Chat Completions 客户端选 muse-web。仅文本、单并发，支持 SSE。请求会真实发送到网站，可能触发任务。不同请求共用网页上下文，切换用途前请手动新建对话。不要同时手动输入。关闭专用窗口停止 API。网页结构变化、回复重排、长停顿可能导致失败或截断，重试前检查网页。
上游模式：需另有运行中的 muse2api，填其 /v1 地址及密钥（仅内存保存），本机客户端使用独立密钥。支持 models、chat/completions、responses、messages、images/generations、images/edits、images/tasks、videos 等转发，不转发管理接口，媒体直链仍由上游给出。上游账号由上游管理。

Windows x64：完整解压后双击 MuseDesk.exe，不能单独移动 exe。无需安装 Node.js。
导入仅限可信清单，UTF-8 TXT 每行一个名称；CSV 或 XLSX 读取第一列（首张表），首行可用“账号”。不要填密码。2 MB 以内，每次最多新增 1000 条，按名称忽略大小写去重。导入后选择账号登录，再勾选参与保活。
最多保留三个账号主页面，切换到第四个时会关闭最久未使用的页面及其弹窗，请先保存草稿。

## 源码运行说明
在带图形桌面的 Windows、macOS 或 Linux 上安装 Node.js 22.22+ 和 npm。在解压目录执行：

    npm ci
    npm start

首次使用需联网下载 Electron。使用普通桌面用户运行。首次启动默认使用 https://muse.ai/，升级时保留已有网址。直接创建账号备注，再逐个在网页中登录。点左侧账号切换，齿轮修改间隔。浏览器会话仍会随使用账号数增加而占用资源。更改网址前请保存草稿。

勾选账号，点击立即执行，或打开自动。默认每 30 分钟用各自浏览器会话 GET 一次首页，串行间隔 2 秒，单次超时 15 秒，不跟随跳转，不刷新聊天窗口。收到 429 后停止本轮和自动任务。关闭应用后不保活。检测到 Muse 英文登录表单文案时显示“疑似登录页”，动态渲染或其他语言的页面可能无法识别。网页可访问不代表登录有效；若站点只通过交互或专门接口续期，访问首页不会延长登录。网站强制到期后需重新登录。

账号备注和配置保存在 Electron 用户数据目录，持久 Cookie 及网页存储由 Chromium 分区管理；不保证会话型 Cookie 在重启后保留。共享电脑请使用独立系统账户。删除仅清理本机对应分区，不注销远端账号。第三方登录提供商可能不支持嵌入式浏览器。默认禁用摄像头、麦克风等权限。

测试：npm test；有桌面的普通用户可执行 npx electron smoke.js 在临时配置目录运行模拟站点测试。
