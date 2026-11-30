# OpenCode Go HTTP 400

用 deepseek-v4.1-flash 和测试消息复现了 HTTP 400 MissingSessionID。Go 推理接口要求客户端标识和会话头。生成窗口和简答题渲染器现在各自持有会话 ID，同一窗口的重试复用该 ID。自定义服务沿用原有请求头。

同一条无密钥请求补齐请求头后，官方接口返回 HTTP 401 authentication_error，说明请求已进入鉴权阶段。本次未使用用户的密钥或笔记。回归测试覆盖客户端标识、重试、会话隔离和自定义连接。
