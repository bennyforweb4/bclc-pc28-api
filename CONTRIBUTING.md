# Contributing

欢迎提交 Issue / PR 来改进这个独立 BCLC PC28 API。

## 开发

```bash
npm test
node --check src/server.js
node --check src/bclc.js
node --check src/proxy.js
node --check src/schedule.js
node --check src/time.js
```

## 代码约定

- 不引入不必要依赖；当前项目只使用 Node.js 标准库。
- 不提交 `.env`、代理账号、Token、Cookie、服务器 IP 白名单等敏感信息。
- 修改 PC28 算法、BCLC 解析、维护窗口、代理逻辑时必须补测试。
- API 返回字段尽量保持向后兼容，特别是 `/api/result`。

## 主要接口契约

`GET /api/result` 是最稳定的业务接口，只返回：

```json
{
  "issue": "3462474",
  "num1": 4,
  "num2": 6,
  "num3": 0,
  "sum": 10
}
```
