# 咖啡素材入口(coffee-material-ingress)

## 目的

把咖啡素材(手动链接 / 既有历史素材)以幂等方式送入 Coffee Catalog,
并让 Wave 审核流程消费,最终经人工决定发布到正式档案。

## 接口

`POST /v1/review-materials`(Coffee Catalog,仅 127.0.0.1)

```json
{
  "sourceType": "manual_link | legacy_material",
  "sourceUrl": "https://...",        // manual_link 必填
  "sourceRef": "taobao/evidence/...", // legacy_material 必填,须为 raw 目录下相对路径
  "title": "可选",
  "content": "可选"
}
```

响应:`{ materialId, created, candidateIds }`。
- 相同内容哈希重复提交返回同一 materialId(created=false),不重复入库。
- `candidateIds` 为按 sourceUrl/title 匹配既有渠道得到的最佳候选(可能为空)。
- 绝对路径 / raw 目录外的引用一律拒绝。

## Wave 侧接入

Taskboard 的 `coffee-catalog` 扩展适配器新增 `ingestMaterial(input)`:
调用上述端点,把返回的 materialId 记录到 Wave Ingress 元数据
(`metadata.materialId`),随后由现有 coffee-review Wave 流程把素材上下文
交给 Codex 分析、人工决定,成功回写后进入正式档案。

## 未来适配器

RSS / 社交 / 电商适配器只需构造同一个素材信封
(`{sourceType, sourceUrl, title, content}`)调用该端点即可,
本阶段不新增这些适配器。

## 闭环验证(2026-08-23)

- legacy_material:`raw/taobao/evidence/590782956404__6183325919894/ocr.txt`
- manual_link:左转咖啡既有渠道 URL(与实体 0501ba75 关联)
- 两者 POST 后均返回 materialId;manual_link 匹配到候选实体。
- Wave 运行 → 候选 Artifact → 人工 verify 决定 → Coffee 侧 verified →
  `/v1/public/bean-entities` 可见 → 小程序正式档案页可读。
