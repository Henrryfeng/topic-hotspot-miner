# 题材雷达

本地 A 股题材看板。Python 提供同源行情接口、SQLite 缓存和分钟记录，前端使用原生 JavaScript 和随库分发的 ECharts。

## 本地运行

在仓库根目录使用 Python 3.12 运行：

~~~shell
python serve.py
~~~

打开 [题材雷达](http://127.0.0.1:18766/)。Windows 也可以双击「启动服务.cmd」。[健康页](http://127.0.0.1:18766/api/health) 可查看数据源、最近更新时间、交易时段和妙想额度。

公共行情可直接使用。妙想读取 MX_APIKEY，DeepSeek 读取 DEEPSEEK_API_KEY，也支持应用设置中的 DeepSeek Key。妙想巡航默认开启，已配置密钥的用户可在顶栏切换。运行数据默认写入用户目录下的 .topic-radar，可通过 RADAR_STORE 指定隔离数据目录。

## 开发与验证

- serve.py 是 HTTP 入口，server/ 包含行情、缓存、持仓和研判逻辑。
- index.html、app.js 和 assets/ 包含布局、交互与图表。
- 在根目录运行以下回归测试。已实测的功能和上游数据限制见[整合验收报告](整合验收报告.md)。

~~~shell
python -m unittest server.test_integration -v
~~~
