# auto-mas-plugin-ping

AUTO-MASC 开发契约的可运行插件示例，通过 ICMP 探测配置中的目标。WebUI、HTTP 接口和可选的自动巡检共用同一个 Cordis 服务。宿主仓库的契约位于 `.agents/skills/auto-masc-development/SKILL.md`。

插件市场从 `package.json` 的 `author.name` 显示开发者。复制示例时请替换作者名、个人主页和仓库地址。通过 GitHub Actions 发布也会保留署名。

Ping 是普通第三方开发工作区。宿主将它登记为本地插件；调试官方外仓时使用的 `MAS_OFFICIAL_PLUGIN_WORKSPACES` 只接受宿主登记的官方 ID。官方独立仓也可通过宿主检出目录的 `.mas-data/official-plugin-workspaces.json` 联调。Ping 直接从「加载插件」登记。

维护 Ping 时可单独打开 `external/plugin-ping/`。在 MASC 根目录运行 `git -C external/plugin-ping rev-parse --show-toplevel`，即可确认 Ping 的仓根。源码、依赖和提交均在这个仓内管理。

本版通过 `peerDependencies["@auto-mas/runtime"]` 声明支持 `^0.11.1`。市场安装和启动加载时，MASC 都会检查这个范围。`0.11.2` 在范围内，`0.12.0` 超出范围。开发依赖由 npm 安装，Runtime 由运行 Ping 的宿主提供。

## 在开发实例中加载

1. 将本目录放在主仓库的 `external/plugin-ping`。使用 Node.js 24 或更新版本，在插件目录运行 `npm ci`，再到主仓库根目录运行 `corepack yarn dev`。
2. 打开终端显示的 WebUI，在「插件配置 → 加载插件」选择 `auto-mas-plugin-ping`，确认信任并加载。
3. 在插件详情保存配置，再从侧栏进入「Ping 连通性」，或打开 `/plugin-ping`。点击「立即 Ping」执行探测，点击「刷新状态」读取最新结果。

| 配置键 | 默认值 | 用途 |
| --- | --- | --- |
| `target` | `127.0.0.1` | 域名、IPv4 或 IPv6。可用 `localhost` 和 `::1` 验证。 |
| `timeoutMs` | `2000` | 地址解析与 ICMP 探测共享的总超时，范围为 100 到 30,000 毫秒。 |
| `intervalSeconds` | `0` | 自动巡检间隔，范围为 0 到 86,400 秒。设为 0 时关闭。 |

探测由运行 MASC 的主机发出。页面的总耗时包含解析及进程运行时间。宿主需要具备发送 ICMP 的权限。Windows 使用系统 `PING.EXE`，Linux 使用 iputils 的 `ping`，macOS 按地址类型使用 `ping` 或 `ping6`。

## 调用 HTTP 接口

在开启 `MAS_TOKEN` 的独立实例中，使用用于启动实例的令牌。下面的地址应替换为实际的后端或 Vite 地址。

```sh
curl -X POST http://127.0.0.1:5141/api/plugins/ping/v1/run \
  -H "Authorization: Bearer $MAS_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{}'
```

路由沿用宿主会话认证和管理员权限。请求体为 `{}`，目标以保存的配置为准。接口返回当前状态和最近一次探测结果，即使没有收到回包，也可读取结果原因。

## 从示例学习插件接口

- `index.mjs` 导出 Schemastery `Config`，提供 Cordis 服务，并在依赖 `mas.ui` 的作用域中通过 `ui.client`、`ui.scope` 和 `ui.route` 注册业务页面、查询、动作和 HTTP 接口。
- `target` 同时声明 `.required()` 和 `.default('127.0.0.1')`。支持此规则的 AUTO-MASC Runtime 会在目标留空时填入默认值，再校验并启动插件。
- 后端只保留当前探测和最近一次结果。并发触发共用同一个探测。停用或重新应用配置时，插件清除定时器并取消当前探测。
- `client/index.mjs` 导出 `mount`，通过宿主的 `query` 与 `act` 调用服务，利用取消信号和 `dispose` 清理页面。CSS 限定在插件容器中。

## 扩展插件时保存文件

Ping 的最近一次结果只保存在内存中。如果扩展插件需要保存报告，在 Cordis 组件的 `inject` 中声明 `mas.files`，再使用宿主选定的数据目录。例如以下代码会创建报告目录：

```js
const files = ctx.get('mas.files').forPlugin('auto-mas-plugin-ping')
const reportsDirectory = await files.data('reports')
```

账号数据用 `await files.account(scriptId, accountId)`；单次任务用 `await files.work()`，任务结束后清理该目录。

## 打包

在插件目录运行 `npm ci` 和 `npm pack`。归档包含 JavaScript 入口、页面资源和随包携带的 Schemastery 依赖。第三方包发布后可通过市场的 npm 来源安装。市场的「从文件更换内置插件」用于内置插件归档。

在插件市场按完整包名 `auto-mas-plugin-ping` 搜索，选择版本并安装。若安装流程提示重启，重启 Runtime 后在「插件配置」启用 Ping。[npm 包](https://www.npmjs.com/package/auto-mas-plugin-ping)

从 Runtime 0.11.2 起，在「依赖管理」更新已安装的 Ping 时，宿主会卸载旧版并以现有配置加载新版。开发其他插件时，应将定时器、连接等资源绑定到 Cordis 作用域，在卸载时释放。确实需要全新进程才能切换版本的插件可在包清单声明 `"mas": { "restartRequired": true }`。用户选择稍后重启时，当前版本继续运行。

开发契约更新时，同步核对并更新本示例的说明。示例涉及的接口、命令或行为发生变化时，一并修改实现并重新验证加载、探测和打包。

## Runtime 重启

从 Runtime 0.11.3 起，需要提供重启入口的插件可以注入 Cordis 服务 `mas.runtime-control`。将 UI 查询或操作处理器收到的当前用户 `actor` 传给 `canRestart(actor)` 和 `restart(actor)`。前者供页面判断是否显示按钮，后者再次检查权限、宿主支持和正在执行的任务。系统日志插件提供了带确认的调用示例。
