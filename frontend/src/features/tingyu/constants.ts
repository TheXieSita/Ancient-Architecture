import {Calculator, ScanSearch, ShieldCheck, Workflow} from 'lucide-react';

export const ROLE_NAMES = ['勘察员', '保护顾问', '预算员', '施工协调员'] as const;
export const ROLE_ICONS = [ScanSearch, ShieldCheck, Calculator, Workflow] as const;
export const ROLE_HINTS = [
  '整理现场证据，找出仍待调查的问题。',
  '检查原有材料与历史特征的保留。',
  '调用工具核对费用、工期与约束。',
  '整合意见，保留分歧，交由你来决定。',
] as const;

export const REGION_IDS = ['roof', 'timber', 'wall'] as const;
export const REGION_NAMES = {roof: '屋面', timber: '木构架', wall: '墙体'};

export const STATE_LABELS: Record<string, string> = {
  day: '模拟天数', spent: '累计支出', reserve: '应急预算', revision: '局面版本',
  protected: '临时防护', surveyed: '调查完成', roof_fixed: '屋面处理', timber_fixed: '木构件处理',
  wall_fixed: '墙体处理', rain_damage: '降雨新增损坏', replaced: '已替换件数',
  done: '已完成行动', events: '已触发事件', evidence_ids: '已获得证据',
};

export const ACTION_NAMES: Record<string, string> = {
  protect: '临时防护', survey: '局部调查', roof: '屋面处理',
  timber_repair: '保留修补', timber_replace: '局部替换', wall: '墙体处理', 'rain-8': '预设降雨',
};

export const displayValue = (v: unknown): string =>
  typeof v === 'boolean' ? (v ? '是' : '否')
    : Array.isArray(v) ? (v.map(x => ACTION_NAMES[x] || x).join('、') || '无') : String(v);
