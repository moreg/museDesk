# Muse Desk · Muse 多账号桌面管理器

**Muse Desk 是一款为 [Muse.ai](https://muse.ai/) 用户开发的第三方桌面应用。** 它把多个账号的聊天网页放进一个窗口：左侧选账号，右侧直接用 Muse 官网聊天，不用每次切换都先退出再登录。

比如，你可以把两个账号分别命名为「工作」和「个人」。在「工作」里处理完项目，点左侧「个人」就能切换到另一个账号的网页。两个账号各自保存浏览器数据。**只想切换账号和聊天，不需要配置 API，也不用部署服务器。**

[下载 Windows 版](https://github.com/moreg/museDesk/releases/latest) · [快速上手](#快速上手) · [本机 API](#本机-api) · [调用记录](#api-调用记录) · [反馈问题](https://github.com/moreg/museDesk/issues)

## 能做什么？

| 你想做的事 | 在 Muse Desk 里怎么做 |
| --- | --- |
| 切换不同账号聊天 | 每个账号使用独立的 Cookie 和网页存储，点击左侧名称切换。 |
| 整理一批账号 | 从 TXT、CSV 或 Excel 导入清单，按名称去重、搜索、分页查看。 |
| 减少同时打开的网页 | 按需加载，最多保留 3 个账号主页面，不会导入多少账号就打开多少网页。 |
| 检查哪些账号需要重新登录 | 勾选账号，手动或定时访问首页，查看异常提示。检查不会发送聊天消息。 |
| 查看账号额度 | 顶部「额度」按钮读取当前账号；批量检查时自动顺带读取可访问账号。显示周用量、重置时间和额外剩余，悬停可看原始面板。 |
| 在其他桌面客户端使用对话 | 使用内置 API 将文本请求发送到已登录的 Muse 聊天窗口。 |
| 查一条 API 请求用了哪个账号 | 打开「调用记录」，按账号或请求 ID 查询状态和耗时，也可以导出 CSV。 |

Muse Desk 不是 Muse 官方客户端，也不提供账号或模型额度。聊天仍由网站处理，不是在本机运行模型。

## 快速上手

### 1. 下载并打开

前往 [最新正式版](https://github.com/moreg/museDesk/releases/latest)，展开 **Assets**，在 Windows 10/11 x64 上任选一种：

- **安装版**：下载名称含 `Setup` 的 `.exe`，双击安装。普通用户推荐选这个。
- **免安装版**：下载名称含 `win-x64` 的 `.zip`，完整解压后运行 `MuseDesk.exe`，不要单独移动它。

两个版本都不需要安装 Node.js 或 Python。GitHub 自动提供的 `Source code` 是源码，不是安装包。当前构建未签名，可在 PowerShell 运行 `Get-FileHash 文件名 -Algorithm SHA256`，与发布页的 `SHA256SUMS.txt` 对照。

### 2. 添加并切换账号

1. 点击「添加账号」，输入便于识别的备注，例如「工作」。
2. 点击「打开登录页」，在右侧 Muse 官网完成登录。
3. 再添加「个人」，登录另一个账号。以后点击侧栏名称切换即可。

> 切换到第 4 个不同账号时，程序会关闭最久未使用的账号主页面和相关弹窗。请先保存草稿。重新打开时是否仍保持登录取决于网站会话。

### 3. 批量导入（可选）

点击「导入 TXT / CSV / XLSX」。UTF-8 TXT 每行一个名称；CSV 和 XLSX 读取第一列，XLSX 仅读取首张工作表。可参考[示例清单](./example.csv)：

```text
账号
工作账号01
工作账号02
个人账号
```

只导入可信文件，大小不超过 2 MB，每次最多新增 1,000 条，按名称忽略大小写去重。**导入的是账号名称，不是登录状态。不要填写密码、验证码或 Cookie。** 首次使用仍需逐个登录。

### 4. 检查账号状态（可选）

勾选需要检查的账号，点「立即执行」或开启「自动」。默认每轮结束 30 分钟后开始下一轮，可在齿轮设置中调整。程序用各自的浏览器会话依次访问首页，间隔 2 秒，单次超时 15 秒，不跟随跳转，不刷新聊天窗口。退出程序后不再检查。

**“可访问”只表示首页请求成功，不代表账号一定在线。** 登录页识别依赖部分页面文字，可能漏判。访问首页也不保证延长会话，到期后需重新登录。

## 本机 API

桌面端内置 HTTP 服务和网页适配器，无需额外部署中转服务。先登录并选中账号，点击「API」→「启动本机 API」，在专用窗口确认登录，然后配置桌面客户端：

| 设置项 | 填写内容 |
| --- | --- |
| 服务类型 | OpenAI 兼容 |
| Base URL | `http://127.0.0.1:18611/v1`（默认端口） |
| API Key | 点「复制本机密钥」获取，Windows 下固定使用，重启后不变 |
| 模型 | `muse-web` |

**固定密钥**：升级后首次启动 API 需要复制一次新密钥。Windows 下，各接口共用相同的本机密钥，使用系统用户级加密存储在应用数据目录，停止服务、重启电脑或切换账号都不会更换。请勿分享密钥。需要更换时，点「停止服务」→「重置本机密钥」→确认，再启动并更新客户端。清除应用数据或换系统用户后需要重新配置。其他系统缺少安全存储时不明文落盘。

**网页模式**：在弹出的专用窗口确认登录并新建空白会话。不同请求共用此会话，切换用途前请手动新建对话。请求会真实发送到网站，生成时不要同时手动输入。网页改版或长时间停顿可能导致失败或截断，重试前先检查网页。关闭专用窗口会停止 API。

**内置文本接口（实验）**：`GET /v1/models`，`POST /v1/chat/completions`、`POST /v1/responses` 和 `POST /v1/messages`。支持 JSON 和 SSE；鉴权用 `Authorization: Bearer …` 或 `x-api-key`。只处理纯文本，历史消息按角色拼接后发送，文本接口不支持工具、附件、服务端历史 ID 或精确 token 计量。Messages 的用量字段为占位 0。不同协议共享同一个窗口，忙时返回 409。

本机 API 只监听 `127.0.0.1`，不接受带 `Origin` 的浏览器请求。退出应用后服务停止。

## 图片和视频 API（实验）

从 1.2.0 起内置媒体适配器。先在 API 专用窗口登录并新建空白对话。通过已登录网页发送提示词，**不需要另装中转服务**。模型名是本机路由别名，实际能力、尺寸和时长取决于 Muse 网页及账号权限。三种功能与文本共享一个窗口，生成时不要手动输入或切换会话。

| 接口 | 用法 |
| --- | --- |
| `POST /v1/images/generations` | JSON：`prompt`、可选 `size` 和 `response_format`，一次一张。 |
| `POST /v1/images/edits` | multipart：`prompt` + `image` 文件；也可用 JSON 的 `image` 传 Base64 或 Data URL。不支持蒙版。 |
| `POST /v1/videos` | JSON 或 multipart，`prompt`、`seconds`（4–30，默认 8）、`size`，可选 `input_reference` 单张首帧。返回 HTTP 202 和任务 ID。 |
| `GET /v1/videos/{id}` | 查询 `in_progress`、`completed` 或 `failed`。202 是已受理，不是生成成功。 |
| `GET /v1/videos/{id}/content` | 取回 MP4 或 WebM，支持 HEAD 和单段 Range。 |

### Windows PowerShell 示例

先复制本机密钥，运行以下初始化命令，再按需逐段执行。示例会向网站提交真实生成请求。

```powershell
$base = 'http://127.0.0.1:18611/v1'
$key = (Get-Clipboard -Raw).Trim()
$headers = @{ Authorization = "Bearer $key" }
function Submit-Muse($path, $body) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress))
  Invoke-RestMethod -Uri "$base/$path" -Headers $headers -Method Post -ContentType 'application/json' -Body $bytes -TimeoutSec 360
}
```

**生成图片**（默认 `b64_json`，此例请求临时下载地址）：

```powershell
$r = Submit-Muse 'images/generations' @{model='muse-image'; prompt='雨后的山谷，水彩画'; size='1:1'; response_format='url'}
$ext = $r.content_type.Split('/')[1]
Invoke-WebRequest -UseBasicParsing -Headers $headers -Uri $r.data[0].url -OutFile "result.$ext"
```

**编辑图片**（替换为自己的本地图片路径）：

```powershell
$img = [Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\Pictures\input.png'))
$r = Submit-Muse 'images/edits' @{model='muse-image'; image=$img; prompt='把背景换成雪山'}
$ext = $r.content_type.Split('/')[1]
[IO.File]::WriteAllBytes((Join-Path $PWD "edited.$ext"),[Convert]::FromBase64String($r.data[0].b64_json))
```

图片内容可能是 PNG、JPEG 或 WebP，示例根据 `content_type` 自动选择扩展名。

**生成视频并下载**：

```powershell
$v = Submit-Muse 'videos' @{model='muse-video'; prompt='一艘小船驶过平静湖面'; seconds=8; size='16:9'}
while ($v.status -eq 'in_progress') {
  Start-Sleep -Seconds 5
  $v = Invoke-RestMethod -Headers $headers -Uri "$base/videos/$($v.id)"
}
if ($v.status -ne 'completed') { throw $v.error.message }
$ext = if ($v.content_type -eq 'video/webm') { 'webm' } else { 'mp4' }
Invoke-WebRequest -UseBasicParsing -Headers $headers -Uri $v.url -OutFile "video.$ext"
```

所有下载都要带本机密钥。参考图限一张 PNG、JPEG、WebP（最多 10 MiB），不接受远程 URL 或本地路径。输出图片最多 20 MiB，视频最多 96 MiB。临时结果仅在当前服务内存中保留约 30 分钟，最多 16 项、192 MiB，容量不足会提前移除；停止服务将清空。POST 计入本机每日限额，轮询和下载不计入。

适配器识别本次新增的助手回复中的图片或视频。网页改版、仅有缩略图、需要手动确认、媒体源不允许读取等情况可能导致失败或只能获取预览。图片等待约 4 分钟，视频约 10 分钟。出现错误先检查专用窗口，避免重复提交。当前通过模拟网页测试，尚未验证真实账号的生成效果。

## API 调用记录

在顶部“调用记录”查看通过鉴权、命中接口的请求（包含本地拒绝和 GET），按账号、日期、类型、状态或完整请求 ID 筛选。导出 CSV 包含全部筛选页，仅含编号，不导出账号备注。左栏按账号统计实际进入网页调用的 POST，包含尝试后失败的请求。记录从升级后开始，不回填历史。

- 网页模式绑定启动 API 时选中的本地档案。切换侧栏不改变绑定，换号需停止再启动。这个编号不是网站实名身份；同一档案重新登录其他用户不会改变编号。
- 响应头 `X-Muse-Request-ID` 关联本机记录。`X-Muse-Account-ID` 在网页调用时为本地档案 UUID。本地校验未通过或查询本机模型列表不归属任何账号。
- 耗时统计到 HTTP 响应结束。失败或中断单独标注，202 仅表明请求受理。异常退出时未结束记录在重启后标记中断。
- 数据存放在本机用户数据目录 calls.sqlite，不记录请求内容、回复正文、Cookie、API 密钥。删除账号不会清除历史，旧编号显示为“已移除”。请保护本地数据及导出文件。

## 保护设置

- 首次升级清空批量勾选，不删除账号。新增账号默认不勾选，重启、修改勾选或保存设置后定时检查关闭。批量执行和启用定时都需确认总数（包含搜索隐藏项）。
- 批量检查遇到 401 或疑似登录页取消该账号勾选，403 或识别到人工验证提示也会停止整批和本机 API，429 停止整批和本机 API。提示仅按部分页面文字识别。请人工检查后再勾选。
- 本机 API 每天默认允许 50 次 POST，可在齿轮设置中调整。各接口共用本机计数，按本机日期重置，已尝试发送的失败请求也计数。GET 和批量检查不计入。
- “停止检查和 API”取消本机检查、定时器和 API 连接，不会撤回已提交给网站的任务。限额是本地保护设置，不是平台配额或不封号承诺。

## 常见问题

**切换了左侧账号，为什么 API 还在使用原来的账号？**

网页 API 固定使用启动时选中的本地档案。要换号，请停止 API，选中目标账号，再启动。

**删除本地账号会注销网站账号吗？**

不会。删除操作清理本机对应的浏览器分区，不注销网站账号。历史调用记录仍会保留，但显示为“已移除”。

**账号数据存在哪里？**

配置和备注保存在本机 Electron 用户数据目录，网页数据由 Chromium 分区管理。免安装不代表数据跟随程序目录移动。共享电脑建议使用独立的系统用户。第三方登录可能不支持嵌入式浏览器，摄像头和麦克风等权限默认关闭。

## 开发与构建

普通用户直接[下载 Windows 版](https://github.com/moreg/museDesk/releases/latest)即可。开发者可在有图形桌面的 Windows、macOS 或 Linux 上安装 Node.js 22.22+ 和 npm，然后运行：

```bash
git clone https://github.com/moreg/museDesk.git
cd museDesk
npm ci
npm test
npm start
```

首次安装需要联网下载 Electron。使用普通桌面用户运行 `npx electron smoke.js` 可在临时配置目录测试模拟网页。Windows 本地执行 `npm run dist:win`，产物位于 `dist`。

推送 `main` 或手动运行 [Windows x64 工作流](https://github.com/moreg/museDesk/actions/workflows/windows.yml)只生成测试包。推送与项目版本一致的 `vX.Y.Z` 标签才会创建正式 Release。发布补丁版本时，在干净且已同步的 `main` 上执行 `npm version patch`，再执行 `git push origin main --follow-tags`。不要覆盖已发布的标签。
