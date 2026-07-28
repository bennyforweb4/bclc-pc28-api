# BCLC PC28 Result API

一个可独立部署、可开源发布的 Node.js API 服务，用于从 BCLC Keno 官方接口采集开奖数据，并按加拿大 PC28 算法输出最后一期开奖结果。

核心接口非常简单：

```http
GET /api/result
```

返回：

```json
{
  "issue": "3462474",
  "num1": 4,
  "num2": 6,
  "num3": 0,
  "sum": 10
}
```

> 说明：本项目只负责采集公开开奖结果并计算 PC28 数字，不包含投注、支付、用户账户、资金、奖品兑换等业务。

## 功能特性

- 采集 BCLC Keno nextdraw 接口：`https://www.bclc.com/services2/keno/nextdraw/`
- 按加拿大 PC28 算法计算三球和总和
- 提供极简开奖结果接口 `/api/result`
- 支持夏令时 / 冬令时自动维护暂停
- 支持动态代理 IP 提取
- 无第三方 npm 依赖，只需要 Node.js
- 本地 JSON 缓存最后开奖结果和历史记录

## 快速开始

要求：Node.js `>=20`

```bash
git clone <your-repo-url>
cd bclc-pc28-api
cp .env.example .env
npm start
```

默认监听：

```txt
http://127.0.0.1:4310
```

查看最后一期 PC28 结果：

```bash
curl http://127.0.0.1:4310/api/result
```

强制先刷新 BCLC 再返回：

```bash
curl 'http://127.0.0.1:4310/api/result?refresh=1'
```

## API

### 1. 极简开奖结果

```http
GET /api/result
```

返回字段：

| 字段 | 说明 |
|---|---|
| `issue` | BCLC 期号 |
| `num1` | PC28 第一球 |
| `num2` | PC28 第二球 |
| `num3` | PC28 第三球 |
| `sum` | 三球总和 |

示例：

```json
{
  "issue": "3462474",
  "num1": 4,
  "num2": 6,
  "num3": 0,
  "sum": 10
}
```

### 2. 完整最新结果

```http
GET /api/latest
GET /api/latest?refresh=1
```

返回原始 20 个 Keno 号码、排序号码、分组、时区、代理状态等完整调试信息。

### 3. 采集状态

```http
GET /api/status
```

返回：

- 当前是否正常采集
- 是否处于 BCLC 官方维护窗口
- 当前是夏令时还是冬令时
- 当前动态代理状态
- 上游 BCLC 请求状态

### 4. 历史缓存

```http
GET /api/history?limit=50
```

### 5. 本地计算

不请求 BCLC，只用传入的 20 个 Keno 号码计算 PC28：

```bash
curl 'http://127.0.0.1:4310/api/calc?numbers=48,1,72,44,22,63,32,6,16,54,68,57,30,33,67,13,41,75,76,38'
```

## PC28 算法

BCLC 每期开奖 20 个 Keno 数字。算法如下：

1. 将 20 个号码从小到大排序。
2. 取第 `2/5/8/11/14/17` 位相加，和值个位为第一球。
3. 取第 `3/6/9/12/15/18` 位相加，和值个位为第二球。
4. 取第 `4/7/10/13/16/19` 位相加，和值个位为第三球。
5. 三球相加得到 `sum`，范围 `0-27`。

## 夏令时 / 冬令时维护暂停

BCLC Keno 每天有维护/暂停窗口。不要硬编码北京时间，因为夏令时和冬令时会差 1 小时。

本项目使用 BCLC 本地时区判断：

```txt
BCLC_TZ=America/Vancouver
MAINTENANCE_START=04:00
MAINTENANCE_END=04:30
```

自动换算结果：

- 夏令时 PDT：BCLC `04:00-04:30`，北京时间约 `19:00-19:30`
- 冬令时 PST：BCLC `04:00-04:30`，北京时间约 `20:00-20:30`

状态说明：

| 状态 | 说明 |
|---|---|
| `active` | 正常采集 |
| `maintenance` | BCLC 官方维护窗口，默认跳过请求 |
| `stale` | 非维护时间但最新开奖超过 `STALE_AFTER_MS` 未更新 |
| `no_data` | 服务启动后还没有开奖结果 |

## 代理 IP 配置

BCLC 可能对地区或机房 IP 返回 `403 Access Denied`。建议部署时配置美国动态代理。

### 推荐代理购买链接

NovProxy：

```txt
https://m.novproxy.com/invite/11v567cvj
```

购买后，需要在 NovProxy 后台把服务器出口 IP 加入白名单，然后使用“提取模式”的 API。

默认提取接口：

```txt
https://white.novproxy.com/white/api?region=US&num=1&time=10&format=1&type=txt
```

该接口应返回类似：

```txt
1.2.3.4:8080
```

### 默认动态代理模式

`.env`：

```bash
PROXY_MODE=dynamic
PROXY_PROVIDER_URL=https://m.novproxy.com/invite/11v567cvj
PROXY_API_URL=https://white.novproxy.com/white/api?region=US&num=1&time=10&format=1&type=txt
PROXY_TTL_MS=540000
PROXY_DIRECT_FALLBACK=1
```

逻辑：

1. 请求 `PROXY_API_URL` 提取一条代理 IP。
2. 通过 HTTP `CONNECT` 隧道请求 BCLC HTTPS 接口。
3. 代理默认缓存 9 分钟，低于提取接口 `time=10`。
4. 代理失败会重新提取一次再试。
5. 如果仍失败，默认直连兜底；生产严格走代理可设置 `PROXY_DIRECT_FALLBACK=0`。

### 固定代理

```bash
PROXY_MODE=static
STATIC_PROXY=http://1.2.3.4:8080
```

### 关闭代理

```bash
PROXY_MODE=direct
```

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `4310` | API 端口 |
| `BIND_ADDR` | `127.0.0.1` | 监听地址 |
| `BCLC_URL` | BCLC nextdraw URL | 开奖源地址 |
| `BCLC_TZ` | `America/Vancouver` | BCLC 本地时区 |
| `OUTPUT_TZ` | `Asia/Shanghai` | 输出时间时区 |
| `AUTO_POLL` | `1` | 是否后台轮询 |
| `POLL_INTERVAL_MS` | `30000` | 后台采集间隔 |
| `REQUEST_TIMEOUT_MS` | `10000` | BCLC 请求超时 |
| `DRAW_INTERVAL_MS` | `210000` | BCLC Keno 周期，默认 3.5 分钟 |
| `STALE_AFTER_MS` | `420000` | 超过该时间未更新标记 stale |
| `MAINTENANCE_START` | `04:00` | BCLC 本地维护开始 |
| `MAINTENANCE_END` | `04:30` | BCLC 本地维护结束 |
| `SKIP_MAINTENANCE_FETCH` | `1` | 维护窗口内跳过请求 |
| `PROXY_MODE` | `dynamic` | `dynamic` / `static` / `direct` |
| `PROXY_PROVIDER_URL` | NovProxy 邀请链接 | 代理购买推荐链接 |
| `PROXY_API_URL` | NovProxy 提取接口 | 动态代理提取 URL |
| `STATIC_PROXY` | 空 | 固定代理地址 |
| `PROXY_TTL_MS` | `540000` | 动态代理缓存时间 |
| `PROXY_TIMEOUT_MS` | `10000` | 提取代理超时 |
| `PROXY_DIRECT_FALLBACK` | `1` | 代理失败后是否直连兜底 |
| `DATA_FILE` | `./data/draws.json` | 本地缓存文件 |

## 运行测试

```bash
npm test
```

语法检查：

```bash
node --check src/server.js
node --check src/bclc.js
node --check src/proxy.js
node --check src/schedule.js
node --check src/time.js
```

## 部署建议

生产环境建议：

```bash
BIND_ADDR=0.0.0.0
PORT=4310
PROXY_MODE=dynamic
PROXY_DIRECT_FALLBACK=0
npm start
```

如果前面有 Nginx，可反向代理到：

```txt
http://127.0.0.1:4310/api/result
```

只暴露 `/api/result` 即可满足“最后一期开奖结果”的使用场景。

## License

MIT
