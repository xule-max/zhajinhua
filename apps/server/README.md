# @zhajinhua/server

轻量 Express + Socket.IO 游戏服务器。游戏逻辑位于 `packages/shared`，服务器采用服务器权威模式，客户端只能提交动作请求。第一阶段先用轻量 HTTP/WebSocket 层跑通玩法，接口边界保持模块化，后续可迁移到 NestJS。

## 本地运行

在仓库根目录安装 workspace 依赖后：

```bash
pnpm --filter @zhajinhua/shared build
pnpm --filter @zhajinhua/server dev
```

健康检查：`GET /health`。

## Socket 事件

- `room:create` `{ name }` → 创建房间并返回 `roomId`、`playerId`
- `room:join` `{ roomId, name, playerId? }` → 加入/重连
- `room:ready` `{ ready }`
- `room:start` → 房主开始一局
- `game:action` `{ type: 'see' | 'follow' | 'raise' | 'compare' | 'fold', amount?, targetId? }`
- `room:reset` → 房主重置积分（仅非进行中）
- `room:state` → 针对每个玩家发送的脱敏状态
- `compare:start` → 比牌动画所需的胜负、亮牌顺序，以及已看牌玩家的公开牌面
- `compare:reveal-card` → 服务器按顺序发送一张需要亮出的牌
- `compare:finished` → 逐张亮牌完成，胜者恢复操作

房间状态暂存内存，适合朋友小规模私房。后续如需多实例部署，可把房间状态迁移到 Redis。
