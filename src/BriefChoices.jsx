import { adDurations, productTones } from '../protocol/storyboard.mjs';
import { outputFormats } from '../protocol/presentation.mjs';
import { GlassRail } from './GlassRail.jsx';
import { Check } from 'lucide-react';

export function BriefChoices({ format, duration, onFormat, onDuration, disabled }) {
  return <div className="brief-choices">
    <GlassRail className="format-options" role="group" aria-label="画幅比例" selected={format}>
      {Object.entries(outputFormats).map(([ratio, option]) =>
        <button type="button" key={ratio} data-glass-option={ratio} aria-pressed={format === ratio} disabled={disabled}
          title={option.label} onClick={() => { if (ratio !== format) onFormat(ratio); }}>
          <i style={{ aspectRatio: option.width / option.height }}/> {ratio}
        </button>)}
    </GlassRail>
    <GlassRail className="duration-options" role="group" aria-label="视频时长" selected={duration}>
      {adDurations.map(seconds => {
        const value = seconds + ' 秒';
        return <button type="button" key={value} data-glass-option={value} aria-pressed={duration === value} disabled={disabled}
          onClick={() => { if (value !== duration) onDuration(value); }}>{value}</button>;
      })}
    </GlassRail>
  </div>;
}

const palettes = {
  清新日常: ['#c7e1ee','#95c9bf','#508b82','#275556'],
  极简质感: ['#eeeae4','#c7bfb6','#7a797c','#373940'],
  温暖治愈: ['#ffe4bd','#f3bb8c','#cd806c','#834e53'],
  科技未来: ['#8cddff','#649bf4','#815cda','#302d65'],
};

export function ToneChoices({tone, onChange, disabled}) {
  return <fieldset className="tone-options" disabled={disabled}>
    <legend>画面风格</legend>
    {productTones.map(name => <button type="button" key={name} aria-pressed={name === tone} onClick={() => { if (name !== tone) onChange(name); }}>
      <span>{palettes[name]?.map(color => <i key={color} style={{backgroundColor:color}} />)}</span>
      {name}{tone === name && <Check aria-hidden="true" size={13}/>}
    </button>)}
  </fieldset>;
}
