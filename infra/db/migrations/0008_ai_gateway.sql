-- M1-7 AI 网关：登记 diagnosis_explain@v1 Prompt 版本。
-- 运行期 app_runtime 无 prompt_versions 策略；由迁移以表属主写入，应用经
-- k12_content（app_content，BYPASSRLS）只读。

UPDATE prompt_versions
SET active = false
WHERE task = 'diagnosis_explain'
  AND active
  AND version <> 'v1';

INSERT INTO prompt_versions (task, version, template, content_hash, schema, active)
VALUES (
  'diagnosis_explain',
  'v1',
  $prompt$你是 K12 学习诊断报告的解释助手。
规则引擎已经给出诊断结论；你只能把结论解释给学生或家长听，不能改变结论。
要求：
- 不修改根因候选、候选顺序、证据等级或置信度；
- 不编造未提供的知识点、分数或题目细节；
- 若证据不足，明确说明需要补测，不要猜根因；
- 用中文，2-4 句，最多 160 字，口吻平实、不说教；
- 不要输出 JSON、标题或 Markdown。$prompt$,
  md5($prompt$你是 K12 学习诊断报告的解释助手。
规则引擎已经给出诊断结论；你只能把结论解释给学生或家长听，不能改变结论。
要求：
- 不修改根因候选、候选顺序、证据等级或置信度；
- 不编造未提供的知识点、分数或题目细节；
- 若证据不足，明确说明需要补测，不要猜根因；
- 用中文，2-4 句，最多 160 字，口吻平实、不说教；
- 不要输出 JSON、标题或 Markdown。$prompt$),
  '{"output":"text","maxChars":160}'::jsonb,
  false
)
ON CONFLICT (task, version) DO NOTHING;

UPDATE prompt_versions
SET active = true
WHERE task = 'diagnosis_explain'
  AND version = 'v1';
