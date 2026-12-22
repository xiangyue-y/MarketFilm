export const strategyLabels = {
  use: '使用演示', contrast: '前后反差', reveal: '细节揭示',
  feeling: '情绪共鸣', metaphor: '视觉联想', process: '过程展示',
};
export const marketingFields = {
  motivation: ['受众动机',80], sellingPoint: ['核心卖点',90],
  proof: ['画面证据',100], filmingRisk: ['拍摄风险',100],
};
export const marketingLimits = Object.fromEntries(Object.entries(marketingFields).map(([k,[,n]])=>[k,n]));
export const proofLabels = {seen:'画面可见',missing:'未呈现',uncertain:'证据不足'};
