---
id: es-inverted
title: 倒排索引与场次检索
summary: 输入“上海 爵士”，怎样快速找到包含两个词的演出？
extra: true
---

## 本地启动单节点 Elasticsearch 与 Kibana

本模块实验均在本机 Docker 容器内完成，只绑定 `127.0.0.1` 回环地址。下面命令会创建一个专用网络，启动单节点 Elasticsearch 8（关闭安全认证以方便本地调试）以及配套的 Kibana Dev Tools 控制台。

```sh 启动本地 ES 与 Kibana
docker network create gt-es-net
docker run -d --name gt-es --network gt-es-net \
  -p 127.0.0.1:9200:9200 \
  -e "discovery.type=single-node" \
  -e "xpack.security.enabled=false" \
  -e "ES_JAVA_OPTS=-Xms512m -Xmx512m" \
  docker.elastic.co/elasticsearch/elasticsearch:8.17.0

docker run -d --name gt-kibana --network gt-es-net \
  -p 127.0.0.1:5601:5601 \
  -e "ELASTICSEARCH_HOSTS=http://gt-es:9200" \
  docker.elastic.co/kibana/kibana:8.17.0

curl -s http://127.0.0.1:9200
```

等待约 30 秒让两个容器完成初始化，浏览器打开 `http://127.0.0.1:5601`，在左侧菜单进入 **Management -> Dev Tools** 即可发送后续所有请求。练习结束用 `docker stop gt-es gt-kibana` 暂停，需要时用 `docker start gt-es gt-kibana` 恢复。

## 先理解 Index、Document 与 Shard

在关系型数据库里，一条演出记录是一行，表承载结构相似的数据。Elasticsearch 用三个核心概念组织这些数据，方便按全文检索并横向扩展：

| 概念 | 工程含义 | 类比关系型数据库 |
| --- | --- | --- |
| Document（文档） | 一条以 JSON 表示的业务记录，自带唯一 `_id` | 表中的一行记录 |
| Index（索引） | 拥有相似结构与映射规则的一组文档集合 | 一张逻辑表 |
| Shard（分片） | 索引拆分成多份后的物理存储单元，底层是一个独立 Lucene 实例 | 水平分表后的单个分片 |

一个索引可以包含一个或多个主分片（Primary Shard），每个主分片还能配置副本分片（Replica Shard）用于高可用与分担读请求。单节点本地实验默认 1 个主分片、0 或 1 个未分配副本，足够用来验证分词与倒排结构。

## 从正排索引到倒排索引

如果只有“文档编号 -> 演出标题”的正排结构，搜索“上海 爵士”必须扫描全部十万条标题并逐一做子串匹配，耗时随数据量线性增长。写入数据时先由分析器（Analyzer）把标题拆成词项（Term），构建**词项词典（Term Dictionary）**，再为每个词项维护有序文档编号列表（**倒排表 Posting List**）以及词频、位置等元数据，搜索时就能从词直接定位文档。

```text 正排索引 vs 倒排索引
正排索引（按文档号查内容）           倒排索引（按词项查文档）
┌───────┬────────────────────┐       Term Dictionary      Posting List [DocID (位置)]
│ DocID │ title              │       ┌────────┐        ┌──────────────────────────┐
├───────┼────────────────────┤       │ 上海   │ ─────► │ 7 (pos:0), 12 (pos:0), 19 (pos:0)
│   2   │ 爵士 吉他 专场     │       ├────────┤        ├──────────────────────────┤
│   7   │ 上海 夏夜 爵士     │       │ 夏夜   │ ─────► │ 7 (pos:1)
│  12   │ 上海 民谣 演出     │       ├────────┤        ├──────────────────────────┤
│  19   │ 上海 爵士 音乐会   │       │ 爵士   │ ─────► │ 2 (pos:0), 7 (pos:2), 19 (pos:1)
└───────┴────────────────────┘       └────────┘        └──────────────────────────┘
```

检索同时包含“上海”和“爵士”的演出（AND）时，只需让两条有序 Posting List 的指针齐头并进求交集：

1. “爵士”的第一项是 `2`，小于“上海”的 `7`，跳过 `2`。
2. 两条列表同时遇到 `7`，记录一次命中，两指针同步后移。
3. 接下来 `12` 只在“上海”中出现，跳过；遇到共同的 `19`，再记录一次命中。

如果查询还要求“上海 爵士”紧邻且顺序一致（短语匹配 `match_phrase`），引擎会继续检查位置信息：文档 `7` 中“上海”在位置 0、“爵士”在位置 2，中间隔了“夏夜”；只有文档 `19` 满足位置 0 与位置 1 相邻，因而只有 `19` 命中短语。

## 动手验证：用 _analyze 对比分词效果

上面的手算假设分析器恰好切出了“上海”和“爵士”两个完整中文词。实际上，Elasticsearch 默认的 `standard` 分析器对英文按空格/标点切分并转小写，对中文却**按单字切分**。先在 Dev Tools 中调用 `_analyze` 查看真实分词输出。

```text Kibana Dev Tools · 检查 standard 分词
POST _analyze
{
  "analyzer": "standard",
  "text": "上海夏夜爵士音乐会 Go Live"
}
```

返回结果中，`"Go"` 和 `"Live"` 会被转成小写的 `"go"` 与 `"live"`，而中文会被拆成 `"上"`、`"海"`、`"夏"`、`"夜"`、`"爵"`、`"士"`、`"音"`、`"乐"`、`"会"` 9 个单字词项。这意味着：

- 若用默认 `standard` 建索引，搜索 `"上海"` 时必须配合短语相邻（`"上"` 后紧跟 `"海"`）或同时包含两字才能命中；如果用户输入 `"爵士音乐"` 却遇到其他包含零散单字的标题，就容易产生无关召回。
- 在中文演出检索场景下，生产环境通常会安装 **`analysis-ik`** 插件，选用 `ik_max_word`（索引期细粒度切词，如切出 `"爵士"`、`"音乐会"`、`"音乐"`，提高召回）和 `ik_smart`（搜索期粗粒度切词，提高精度）。索引写入与搜索阶段的分析器切分口径必须兼容，否则查询词项在词典里根本找不到。

## 独立练习

对照上方倒排表手算 `上海 AND 爵士` 的文档集合，再追加“紧邻且保持顺序”的短语条件。为什么建索引前必须先用 `_analyze` 核对真实标题的分词结果？

## 参考解答

`AND` 的交集是文档 `7` 和 `19`；追加紧邻顺序约束后，只有文档 `19`（位置 0 与位置 1）保留。若索引时按单字切分、查询时按整词切分（或停用词/大小写规则不一致），查询词项在词典中不存在就会直接返回空结果。建索引前务必用同一批真实演出标题和搜索词在 `_analyze` 中比对验证。

## 官方参考

- [Elasticsearch · 文本分析与 _analyze API](https://www.elastic.co/guide/en/elasticsearch/reference/current/indices-analyze.html)
- [Elasticsearch · 索引、分片与倒排结构](https://www.elastic.co/guide/en/elasticsearch/reference/current/getting-started.html)
