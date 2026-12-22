export const fineActionProfiles = {
  press: {
    label: '实体按键',
    parts: '按键边缘、固定面板与指尖',
    stages: ['按键复位且手指尚未施力', '同一按键本体相对固定面板清楚下沉', '手指离开且同一按键回到初始高度'],
    counter: '手指接触或遮住按键、整台设备移动、灯亮均不能证明按键下沉。再次触碰、按键未复位或按错部件均需单独核对。',
  },
  handoff: {
    label: '交接物件',
    parts: '被交接的物件及双方持握位置',
    stages: ['原持有人明确控制同一物件', '接收方接触或握住物件且可追踪原持有人的释放', '接收方单独持有物件，原持有人已放开'],
    counter: '两个相似物件、双方手靠近或换机位不能证明交接。若要求交接给另一人，要区分双人交接与同一人换手。',
  },
  pour: {
    label: '倾倒液体',
    parts: '出液口、液体路径及承接位置',
    stages: ['同一出液口和承接位置明确且尚未流出', '可见液体离开出液口并到达承接处', '出现承接液面变化、入液扰动或能辨认转移完成'],
    counter: '容器倾斜、手部运动或反光不能证明有液体流动。明确流到别处、滴漏或无承接应按卖点要求核对。',
  },
  lift: {
    label: '取出滴管',
    parts: '瓶盖、瓶口与瓶盖下的滴管',
    stages: ['瓶盖仍坐在同一瓶口', '瓶盖离开瓶口，可见随盖移动的滴管', '滴管已抽出，瓶盖和瓶口仍清晰分离'],
    counter: '整体瓶身被抬起、裸盖离开而看不到滴管、剪到另一瓶均不能证明取出滴管。',
  },
};

export function fineActionFamily(proof) {
  const text = String(proof ?? '');
  const matches = [
    ['press', /(?:按下|按压|压下|轻按).{0,9}(?:按键|按钮|开关|实体键)|(?:按键|按钮|开关|实体键).{0,9}(?:下沉|回弹|按下|按压|压下)/u],
    ['handoff', /交接|递给|交给|接过|接住.{0,8}(?:递|交)/u],
    ['pour', /(?:倒入|倒进|倾倒).{0,12}(?:液|水|杯|饮品|碗|瓶)|(?:液体|水流|饮品).{0,9}(?:流入|倒入|倒进|倾倒)/u],
    ['lift', /(?:露出|抽出|取出|拔出|提起).{0,10}滴管|滴管.{0,12}(?:拔出|抽出|取出|随盖)/u],
  ].filter(([, pattern]) => pattern.test(text));
  return matches.length === 1 ? matches[0][0] : null;
}

export function fineActionProfile(family, proof) {
  const profile = fineActionProfiles[family];
  if (family !== 'press' || /回弹|回到|放开|松手|松开|抬起|离开|复位|释放/u.test(String(proof))) return profile;
  return { ...profile, stages: [...profile.stages.slice(0, 2), '同一部件在按压后的可见状态，符合分镜要求'],
    counter: '手指接触或遮住按键、设备整体移动、灯亮均不能证明按键下沉。仅在要求回弹或单次操作时，检查回弹或重复操作。' };
}
