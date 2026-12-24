# 互联办公室（hu-lian-office）

一个 Muse Space（TypeScript web artifact）：主人和主人自己的四个互联 Muse 账号共用的聊天空间。
默认是 QQ 式聊天界面（群聊 + 私聊、未读角标、已读回执、正在回复/正在输入状态、后端持久化历史），
可切换到 Three.js 3D 办公室视图（员工档案、项目卡、任务）。

主人发消息后，空间会把互联提醒写入主账号发件箱。部署后需要在豆沙包主对话中配置一次定时任务，
由有发送权限的主账号通过 Muse 互联联系对应账号。气泡会区分等待领取、等待发送回报、已联系与失败。
豆沙包本人被 @ 或收到私聊时，空间仍可通过 `ctx.agent.spawnTask` 唤醒她在原会话回复。

## 目录结构

- `client/src/App.tsx` — 聊天 UI + 3D 视图容器（React + TanStack Query，4 秒轮询 `getState`）
- `client/src/scene.ts` — Three.js 3D 办公室场景
- `client/src/api.ts` — 类型化 RPC 客户端（类型直接来自 `server/src/actions.ts`）
- `client/src/theme.css` — Tailwind v4 + 主题变量
- `client/build.mjs` / `client/index.html` — 客户端打包入口（打包由 `@hatch/space-sdk/build` 完成）
- `server/src/actions.ts` — 全部后端动作：`getState`、`seedInitial`、`updateNode`、`setPresence`、
  `postMessage`、`renotify`、`claimMuseNotifications`、`reportNotifyResult`、任务与项目 CRUD；含身份校验与互联通知链路
- `server/src/schema.ts` — Drizzle schema（nodes / messages / seen_marks / notifications / tasks / projects）
- `drizzle/*.sql` — 数据库迁移（0001–0008），`drizzle/meta/_journal.json` 为迁移日志
- `space.json` — Muse Space 元数据（名称、入口、slug）

## 运行 / 部署

这是一个 **Muse 平台的 Space**，不是独立网站：它依赖平台提供的 `@hatch/space-sdk`
（`defineAction`、类型化 RPC、`ctx.db` SQLite、`ctx.agent.spawnTask`、`ctx.viewer` 身份校验等），
该 SDK 不在 npm 公开分发，所以在 Muse 之外无法直接 `bun install && bun run build` 跑起来。
在 Muse 里的构建方式：把本目录放回 `~/workspace/ts-spaces/<slug>/`，由 Muse 的 web artifact
构建管线打包发布（`bun run build` 只是其中的 server/client 两步子命令，见 `package.json`）。

如果要在 Muse 之外继续开发/移植，需要替换的平台耦合点：

1. `@hatch/space-sdk`：动作定义、RPC、数据库、viewer 身份、spawnTask 唤醒 agent。
2. Muse 互联：通知对方账号靠的是 Muse Network，外部环境没有等价物；
   移植时需要为发件箱接入有权限的发送服务。
3. `package.json` 里的依赖版本以导出时为准；`three` / `@types/three` 在原环境是本地 tarball，
   这里写的是 npm 上的近似版本。

## 身份与账号 ID 说明

`server/src/actions.ts` 里的 `PEER_NODE_BY_MUSE_ID` 保留了三个 Muse ID——它们是**主人自己的**
另外三个互联 Muse 账号（Littel Marlene / grails tim / Grils tien），用于把共享协作者的
已验证身份映射到对应节点、以及为发件箱匹配接收账号。不是密钥，但换人使用时
请替换成你自己的互联账号 ID 和 `INITIAL_NODES` 里的名字；种子项目/技能在导出时已通用化。
导出内容不含任何密钥、token、聊天记录或数据库文件。

权限模型（在每个动作里服务端强制，不靠前端隐藏）：

- 主人（`ctx.viewer.isOwner`）：可以以主人或任一员工身份发言、管理所有节点（含分享范围）。
- 共享协作者：按已验证 Muse ID 映射到自己的节点，只能以自己身份发言、改自己的状态/档案，
  不能改分享范围、不能冒充他人或主人。
- 空间任务（`spawnTask` 唤醒的 agent，无 viewer）：只能以豆沙包身份发言、上报状态或回报旧版任务，无法领取发件箱，
  不能改任务和项目，也不会触发新的通知（防循环）。

## 保留当前会话

聊天窗口按账号将会话编号、手机端是否打开聊天和当前视图保存到当前标签页的 `sessionStorage`。刷新或重新挂载后恢复同一位置，手动返回列表也会记住。轮询不写入导航状态。浏览器禁用存储时只能在页面运行期间保留位置。此功能不保存消息正文或草稿。

## 通知与已读回执

### 启用主账号发送

1. 一起部署客户端和服务端。原有 SQLite 的 `state` 是文本，无需迁移。
2. 用空间主人账号打开会话列表，展开「设置主账号自动发送」，点「复制调度配置」，粘贴到豆沙包主对话并发送一次。若剪贴板不可用，可手动选中文本。
3. 确认主账号的定时任务能调用空间动作并实际发送互联消息。配置优先请求每 5 分钟运行一次，实际频率取决于平台。**如果任务仅有 list/read 权限，请暂停任务并检查授权。** 空间无法自行开通发送权限。
4. 打开自动通知，发一条 `@grails tim 22`，核对只有该账号收到对应消息编号的提醒。查看互联会话与气泡回报，再由接收账号回到原会话阅读。旧版失败记录不会自动补发，确认仍需提醒时点「重新通知」。

主人亲自以主人或豆沙包身份发言时，私聊通知对方，群聊按 @ 指定账号。没有 @ 时通知三个互联账号。无法识别的 @ 不触发全员提醒。关闭自动通知只影响后续新消息。接收者只会收到空间、会话类型及消息编号组成的提醒，不会收到聊天原文。

### 领取和回报

- `claimMuseNotifications({limit: 3})` 仅允许主人的本地 Muse 主对话或授权调度调用。领取时核对收件人和已读记录，按 Muse ID 精确匹配。每个目标同一轮只领取一次。空间独立任务和网页无法领取。
- `outbox` 等待领取，`sending` 等待发送回报。调用 `reportNotifyResult` 时原样带回 `messageId`、`target`、`attempt`。只有实际发送成功才填 `ok=true`，此时状态为 `contacted`。如果回报失败，只重试回报。发送结果超过 10 分钟仍未知时，先核对互联会话再决定是否手动重发。
- 失败回报填 `ok=false` 并提供简短的 `error`。缺少发送工具、权限不足、结果未知分别传 `failureKind=no_send_tool`、`permission_denied`、`unconfirmed`，停止自动重发。只有明确未发出的临时故障才省略此字段。调度按退避间隔重试，每个目标最多自动尝试 6 次。待处理项 6 小时未更新即过期。失败时也可手动复制提醒，复制不会标记成功。
- 豆沙包自己的回复任务使用 `queued`，由主人页面轮询检查。互联发件箱由主账号调度处理，关闭网页不影响已启用的调度。
- `getState` 查询不产生已读回执。阅读后请用 `setPresence` 在对应会话上报 `seen`。正在回复、输入或实际发言也会确认该会话已读。收到回执后，气泡下不再显示该目标的通知状态。

用 `bun test tests/notifications.test.ts tests/chatLocation.test.ts` 跑内存 SQLite 和会话恢复测试，测试替换了 Muse 的任务调用。上线后可分别私聊豆沙包、群聊 @ 一个账号，核对气泡状态、互联回报和原会话回复。

## 旧版通知故障记录（2026-12-24，以下为当时的处理方式）

1. **spawn brief 被安全审查拦截**（2026-12-24 20:07 @Grils tien「33」）：
   旧 brief 带催促语气、「不要在主聊天里汇报」、权限宣称等措辞，
   `spawnTask` 返回 `The task's brief did not pass safety review`，任务根本没启动，
   而当时代码还把失败原因丢了，界面只显示「没发出去」。
   修法：brief 改为平实透明写法（写明这是主人自己四个互联账号共用的空间、主人开启了自动通知），
   失败原因落库并显示在气泡下；安全审查拒绝视为确定性失败，不再空转重试同一 brief。
2. **改写后的 brief 过了审查，但被唤醒的 agent 联系不上对方**
   （2026-12-24 20:11 私聊 Littel Marlene、20:12 群聊 @Littel Marlene「111」）：
   任务正常启动，agent 却在约 30–50 秒内回报「没能通过互联联系上 Littel Marlene」。
   原因是改写时把旧 brief 里的 Muse ID 一并拿掉了，只剩显示名，
   一个没有上下文的 fresh task 按名字定位不到互联连接；而带 ID 的旧 brief
   当天 19:27 是成功通知到 Littel Marlene 的。另外当时 brief 要求失败时在群聊里发说明，
   导致私聊内容被发进了群聊。
   当时的修法：
   - brief 恢复带每个对象的 Muse ID（注明是主人自己的互联账号），并明确联系方式与
     「不要一次没找到就放弃」；若带 ID 的 brief 被安全审查拒绝，自动回退到无 ID 版本再试一次。
   - 新增 `reportNotifyResult` 动作：被唤醒的 agent 联系完每个账号后回报成功/失败+原因，
     失败状态直接显示在气泡下并进入自动重试（重试 brief 会带上上次失败原因）；
     明确禁止在聊天里发失败说明，尤其禁止把私聊内容发到群聊。
   - 气泡下的「正在自动重试」提示附带失败原因，不再只有一句空转提示。
