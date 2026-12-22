// Adapted for our local workflow from MiniMax-H3's minimalist-product-ad-generator
// and brand-promo-video-generator guides: https://github.com/MiniMax-AI/MiniMax-H3/tree/main/skills
const minimalist = {
  creative: '以商品为主角。围绕实际可见的结构、材质或用户确认的交互设计创意，用主视角、细节和收束构图推进节奏。只有用户提供多个款式时才做多款展示。避免用抽象粒子、假界面或空镜填充时间。',
  shot: '描述商品如何移动、被操作或从新视角揭示细节。用轮廓、真实动作或材质高光衔接镜头，保留参考图能确认的颜色、形状和材质。每张参考图作为独立视觉参考，画面铺满且保持单一构图。片尾让商品稳定入镜，附近保留干净布景。',
};

const brand = {
  creative: '围绕该商品在具体场景中的作用安排故事，让观众看到人物动作、产品参与和可观察结果之间的因果关系。开场交代处境，结尾落在可看见的变化。卖点与品牌信息以用户资料为准。',
  shot: '每镜写出一个主要动作及其可见结果。交代景别、机位、运镜和动作起止，靠动作、视线或同一件道具承接相邻镜头。景别服务于动作和结果，避免抽象特效替代产品展示。用画面中能发生的声音配合动作。',
};

export function h3PromptSkill(tone) {
  const style = tone === '极简质感' ? minimalist : brand;
  return {
    ...style,
    shot: style.shot + '对手部特写，用具体动作呈现情绪。按实际创意明确几只手、从哪侧入画、可见衣袖的颜色、接触位置和运动方向。若仅一只手完成动作，英文指令明确只让该手与衣袖入镜。开头交代相机高度与视角，运镜用可观察的主体位置变化描述。'
  };
}
