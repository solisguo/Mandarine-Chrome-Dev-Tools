# Mandarine 浏览器开发工具

一个轻量、离线运行的 Chromium 扩展，用来在调试环境之间搬运网站存储，并按网站管理请求头。

**网站存储 → 暂存箱 → 目标网站**，三个步骤完成环境切换。中文界面，Manifest V3，无运行时依赖，无服务端，无遥测。

## 界面预览

以下截图为本地交互演示，使用示例数据；实际扩展会读取用户授权的网站。

![网站存储与分组操作](docs/screenshots/storage.png)

<details>
<summary>查看请求头管理界面</summary>

![请求头配置与开关](docs/screenshots/headers.png)

</details>

## 功能

| 模块 | 能做什么 |
| --- | --- |
| 编辑存储 | 点击条目右侧编辑按钮或详情中的“编辑值”；网站存储直接保存到当前网站，暂存箱只编辑暂存副本。键名及 Cookie 属性保持不变。 |
| 网站存储 | 读取当前主页面的 Local Storage、Session Storage 和当前主机可用的 Cookies；搜索、查看完整值、单条复制。 |
| 分组操作 | 全部 / Local / Session / Cookies / IndexedDB 五个筛选；首次默认 Local，按网站来源（协议 + 主机 + 端口）在本机记住上次分组；全选或勾选条目，跨组选择，复制结构化 JSON 或暂存。切换分组或搜索会选择当前筛选结果。 |
| 暂存箱 | 保存一份所选存储快照，切换到其他网站后预览并写入；可以再次筛选和勾选，或清空暂存。 |
| 快速清空 | 按勾选条目清空 Local / Session / Cookies / 已读取的 IndexedDB；选择“全部”并全选可清空当前已读取的各类。点击垃圾桶后确认网站与数量，保留未选项，逐项显示失败。 |
| 安全写入 | 写入前显示来源、目标和可能覆盖数量；只设置所选的同名条目，保留其他数据；逐项报告失败。 |
| 请求头 | 按域名保存字段名和字段值；新增字段、覆盖已有同名字段、编辑和删除配置；每条独立开关，以及网站总开关。 |
| 自动读取与隐私 | 安装时统一授权 HTTP/HTTPS 网站访问，打开扩展自动读取当前网站；存储值默认显示，可手动隐藏，不在后台持续收集。暂存随浏览器退出、扩展停用或更新清除，请求头配置仅保存在本机。 |

## 安装

需要 **Chrome / Chromium 132+**。采用相近内核版本的 Edge、Brave 等可按相同方法加载，仍需在实际浏览器验证。

1. 从 GitHub Releases 下载 `Mandarine-Chrome-Dev-Tools-v版本号.zip` 并解压。
2. 打开 `chrome://extensions`（Edge 使用 `edge://extensions`）。
3. 开启「开发者模式」，点击「加载已解压的扩展程序」。
4. 选择解压后包含 `manifest.json` 的目录，将扩展固定到工具栏。

源码开发时，直接加载仓库内的 `extension/`；构建后也可加载 `dist/unpacked/`。这是开发者模式安装包，未发布至 Chrome Web Store，也不是可直接安装的签名 CRX。

### macOS 一键安装与更新

源码目录内双击 `安装与更新.command`，或在终端执行：

```bash
bash 安装与更新.command
```

后续版本的 GitHub Release 会同时附带独立的 `Mandarine-Install.command`，下载这个文件即可运行，无需下载源码；若下载文件没有执行权限，可以在终端运行 `bash ~/Downloads/Mandarine-Install.command`。从 v0.1.4 起提供独立安装脚本。

需要 macOS、Node.js 22+ 和 GitHub CLI（`gh`）。本仓库为私有仓库，请先在本机运行 `gh auth login`，使用有仓库访问权限的账号；脚本复用本机认证，不询问或保存密码、令牌。

脚本会询问：

1. **安装位置**：回车使用 `/Users/pineapple-guo/Documents/Backup/浏览器扩展`，也可以输入其他绝对路径或 `~/` 路径。实际扩展放在该位置下固定的 `Mandarine-Chrome-Dev-Tools/` 子目录。
2. **浏览器**：扫描 `/Applications` 与 `~/Applications`，包括其一级分类目录，列出已识别浏览器的编号。回车默认 Ego Lite，输入数字可选择其他受支持的 Chromium 浏览器；Safari、Firefox 等会标为不支持。没有 Ego Lite 时须手动输入支持的浏览器编号。

随后自动下载最新正式 Release、校验 SHA256、检查安装包并更新固定目录。下载或校验失败不替换旧版；同版跳过替换，较新的本地版本不会被降级；非脚本创建的同名目录会被保留并提示更换位置。更新后打开所选浏览器的扩展管理页，并在 Finder 显示安装目录。

**浏览器内的最后一步仍需手动完成**：首次启用开发者模式并加载上述子目录；后续点击扩展的“重新加载”。如果原来的加载路径不同，需要改为加载脚本管理的固定目录；原安装的数据不会自动迁移。同一路径重新加载保留请求头配置和分组偏好，临时暂存会清除。脚本不会关闭浏览器、改写浏览器配置或绕过安装确认，也不在后台定时运行。

只想核对本机浏览器时，可运行 `node scripts/install.mjs --list-browsers`；独立脚本同样支持 `bash Mandarine-Install.command --list-browsers`。

### 从旧版升级

下载新版 ZIP，关闭扩展弹窗，将新版解压内容覆盖到原来加载的扩展目录，然后在扩展管理页找到 Mandarine，点击「重新加载」，再从工具栏打开。也可以移除旧版后重新加载新版目录，但移除会清除扩展保存的请求头配置。

从 `v0.1.0` 升级会新增所有 HTTP/HTTPS 网站的访问权限。如果浏览器要求确认新增权限或重新启用扩展，确认一次即可；后续打开扩展自动读取当前网站。若在扩展设置里手动改为「点击时」访问，会再次受到浏览器的访问限制。

`v0.1.0` 若只显示品牌标题，请升级到 `v0.1.1` 或更新版本；这是已修复的弹窗固有尺寸问题，与网站存储权限无关。

## 使用

### 搬运网站存储

1. 打开来源网站，点击扩展，自动读取当前网站存储，无需逐站授权。
2. 选择分组，勾选需要搬运的条目，点击「暂存所选」。暂存箱只保留一份快照，再次暂存会询问是否替换。
3. 切换到目标网站，重新打开扩展，自动读取该网站。
4. 打开「暂存箱」，选择条目，点击「写入当前网站」，核对来源和目标后确认。
5. 按网站自身的读取逻辑刷新目标网页；部分应用只在启动时读取登录信息。

「复制 JSON」只导出选中内容：仅选 Local Storage 或 Session Storage 时，直接输出 `{"键名":"值"}`，不包含来源、时间或 `data` 外层；仅选 Cookies 时输出保留域名、路径与安全属性的条目数组，避免同名 Cookie 丢失；混合选择多类存储时输出分组快照。单条复制按钮与详情弹窗复制原始值。复制操作不会修改网站存储，暂存仍使用包含来源和格式版本的完整快照。

清空只针对“网站存储”中勾选的条目：筛选分组或搜索后可全选当前结果，再点击“清空所选”垃圾桶按钮。确认后删除，无法撤销，可能导致网站退出登录；不会清除暂存箱或请求头配置。Cookie 按域、路径和分区精确设置过期时间，保留安全属性；浏览器拒绝时逐项报告。

写入是逐项操作，不是跨类型事务；一项失败不会清除其他数据。失败原因会显示在界面上。关闭弹窗可能中断尚未完成的操作，操作完成前请保持弹窗打开。

### IndexedDB

点击 **IndexedDB** 分组后才读取当前主页面来源下的数据库；不会在后台扫描。“全部”包含已经读取的数据，未点击 IndexedDB 前不会自动把它加入搬运范围。列表键名由“数据库 / 对象仓库 / 主键”组成，可搜索、查看、复制、编辑、暂存和按选择清空。

- 值支持 JSON 对象、数组、字符串、数值、布尔和 null。编辑字符串需保留双引号；内联主键（keyPath）字段不可改变。暂存箱同样使用 JSON 编辑。
- 主键保留字符串、数值、日期、二进制与复合键的类型。仅复制 IndexedDB 时输出记录数组，包含数据库、仓库、编码主键、keyPath 和 JSON 值字符串，避免同名键覆盖。
- 跨站写入要求目标网站已经创建同名数据库和对象仓库，且 keyPath 一致；不会创建／升级／删除数据库或仓库。每项使用独立事务，事务提交后才计成功；唯一索引冲突等逐项报告。
- 每次最多扫描 1000 条记录，JSON 值总量最多 4 MiB，单条最多 256 KiB。达到上限会明确提示；删除只影响已读取并勾选的条目，不代表整库清空。
- Blob、File、Date、Map、Set、BigInt、循环引用及其他非 JSON 值不做有损转换，明确提示未读取并保留原数据。这些限制针对**值**，日期和二进制**主键**仍受支持。
- 读取后网站修改了记录时，编辑会拒绝过期覆盖；删除与写入仍需核对操作确认框。部分失败不等同于全部成功。

### 管理请求头

1. 打开目标网站，进入「请求头」。
2. 点击「添加请求头」，输入名称和值，例如 `X-Environment: staging`。
3. 打开网站总开关。HTTP / HTTPS 访问权限已在安装时声明，无需再次授权。
4. 后续请求自动设置对应字段。字段已存在时覆盖其值，不存在时添加。可编辑字段、关闭单条规则或关闭网站总开关。

请求头名称不区分大小写，不允许重复字段、换行注入或无效的 HTTP 字段名。Chrome 不接受的配置会显示错误，不会被当作保存成功。

**请求头作用域是当前域名及其子域，不区分 HTTP/HTTPS 和端口**。同时覆盖访问该域的主文档请求，以及由该域发起的后续资源、XHR/fetch 和 WebSocket 握手等网络请求，包含跨域目标。第三方 iframe 自己发起的请求按 iframe 的发起域判断。父域、子域均有配置时，同名字段优先使用更具体的子域规则。

例如在 `app.example.com` 配置 `Authorization`，它也会被加入该站发往第三方接口的请求；应只在需要的调试站点启用。关闭规则后，后续请求恢复网站原值，不会修改应用代码或 Cookie 存储本身。缓存、Service Worker 直接返回的响应、已经发出的请求和已建立的连接不受影响；修改请求头也不自动绕过 CORS。

## 数据范围与浏览器边界

- **Local Storage**：按来源（协议 + 主机 + 端口）读取、写入。
- **Session Storage**：只操作当前标签页主页面的会话存储，其他标签页各自独立。
- **Cookies**：读取当前主机及适用父域的所有路径 Cookie，包括 HttpOnly 和当前顶层站点分区中的 Partitioned Cookie；不会展示兄弟域 Cookie。不同路径、域或分区的同名 Cookie 作为不同条目。
- **跨域 Cookie**：改为目标主机的 host-only Cookie，保留路径、HttpOnly、Secure、SameSite 和有效期；分区键映射到目标顶层网站。同主机搬运保留原来的 Domain 范围。
- Secure Cookie 不会降级写入 HTTP；过期 Cookie 会跳过；浏览器拒绝的 Cookie 逐项报告。Cookie 的路径仍须匹配业务请求，复制令牌也不保证服务端接受登录。
- 不读取 iframe 内部 Web Storage、Cache Storage、浏览器密码、历史记录或其他扩展的数据。
- `chrome://`、扩展商店等浏览器保护页面不支持。无痕窗口默认禁用；如手动开启，Cookie 操作会使用该标签页对应的隔离存储区。
- 暂存内容保存在当前浏览器会话的扩展内存区，受 Chrome 配额限制（通常为 10 MB），超限会明确报错。请求头中的敏感值属于本机持久配置，未加密，也不经 `storage.sync` 同步。

## 权限说明

| 权限 | 用途 |
| --- | --- |
| `activeTab`、`scripting` | 用户打开扩展后，在当前主页面读取和设置 Web Storage。 |
| `cookies` | 读取和设置 Cookie，包括 HttpOnly；区分当前标签页的 Cookie store 和分区。 |
| `storage` | `session` 保存暂存，`local` 保存请求头配置和网站分组偏好；限制为可信扩展上下文访问。 |
| `clipboardWrite` | 用户点击复制时写入剪贴板。无剪贴板读取权限。 |
| `declarativeNetRequestWithHostAccess` | 通过浏览器声明式规则修改请求头，无需拦截或读取请求正文。 |
| HTTP/HTTPS 网站访问 | 安装时统一授予，用于打开扩展时自动读取当前网站、操作适用父域 Cookie，以及修改已启用规则的网站发出的跨域请求。不会在后台持续收集所有网站存储。 |

## 本地开发

需要 Node.js 22+，以及系统 `zip` 命令（macOS 和 GitHub Ubuntu runner 通常自带）。没有 npm 依赖，不需要 `npm install`。

```bash
npm run check       # 版本、语法、图标与离线资源检查
npm test            # 存储操作、Cookie 映射、请求头编译与后台保存测试
npm run build       # 生成可加载目录、ZIP、独立安装脚本、SHA256SUMS
npm run preview     # http://127.0.0.1:4173，可交互的示例数据界面
```

HTTP 预览模式使用 `extension/demo.mjs`，页面上明确标注「交互演示」，不会访问真实网站。演示文件不会进入发布 ZIP。预览页面可以加 `?target=1` 模拟切换到目标网站。

```text
extension/
  manifest.json     Manifest V3 权限与入口
  popup.*           中文界面和交互
  core.mjs          分组、快照、Cookie 映射、请求头校验及规则编译
  api.mjs           Chrome API 调用，主页面存储读写
  background.mjs    请求头规则更新与持久化
  demo.mjs          仅供 HTTP 演示
  fonts/、icons/    离线资源
scripts/            检查、构建、预览、版本同步
tests/              Node 内置测试
.github/workflows/  持续检查与版本发布
```

修改代码后在扩展管理页点击「重新加载」，并关闭后重新打开弹窗。更新或停用扩展会清除暂存，持久化的请求头配置会保留。

## 版本与 GitHub Release

`package.json` 为版本来源，`npm run sync-version` 同步至 `manifest.json`；弹窗直接显示 Manifest 版本。

```bash
# 工作区干净并已完成当前版本的功能开发后：
npm version patch --no-git-tag-version  # 也可选择 minor / major
npm run sync-version
# 更新 CHANGELOG.md，检查实际改动
npm run check
npm test
npm run build
git add package.json extension/manifest.json CHANGELOG.md
git commit -m "chore: release v0.1.1"
git tag -a v0.1.1 -m "Release v0.1.1"
git push origin main
git push origin v0.1.1
```

推送 `v*` 标签会触发 Release workflow：校验标签与清单版本一致、运行检查和测试、打包，然后上传 ZIP、`Mandarine-Install.command` 与 `SHA256SUMS` 到 GitHub Release。`main` 与 PR 的 CI 会保留构建产物，但不自动发布新版本。私有仓库的 Release 仅有仓库权限的人能访问；需要仓库允许 GitHub Actions 运行。

首个版本同理使用 `v0.1.0` 标签。仓库所有者可在 GitHub Actions 查看运行日志。发布凭据使用 Actions 自带的 `GITHUB_TOKEN`，不需要在源码或聊天中保存个人令牌。

## 验证范围

自动测试覆盖数据处理和模拟 Chrome API；HTTP 演示用于界面验证。真实扩展的浏览器授权提示、跨站业务登录和具体站点的请求限制仍需要在目标浏览器验证。建议用两个自建调试站点核对四类存储、HttpOnly/分区 Cookie 和每条请求头的开关，不直接用生产账号验收。

## License

项目使用 MIT License；内置 IBM Plex 字体使用 SIL Open Font License，见 `extension/fonts/OFL.txt`。字体随包提供，不依赖 Google Fonts 网络服务。
