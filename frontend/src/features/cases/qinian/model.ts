import type {Box as NormBox} from '../../../lib/photo';

export type PhotoSlot = {
  role: string;
  short_label: string;
  year_note: string;
  photo_id: string;
  original: string;
  crop: string;
  thumbnail?: string;
  box: NormBox;
  pixels: number[];
  width: number;
  height: number;
  crop_size: [number, number];
};

export type QuoteRef = {
  id: string;
  stage: string;
  role: string;
  model: string;
  call_id: string;
  claim_id: string;
  json_path: string;
  verdict_path?: string;
  status_path?: string;
  clarity_path?: string;
  evidence_side: 'before' | 'after' | 'both';
};

export type CheckpointOption = {id: string; label: string};
export type Checkpoint = {
  prompt: string;
  hint?: string;
  options: CheckpointOption[];
  expected_option_id: string;
};

export type HumanAnnotation = {
  id: string;
  source: string;
  claim_id: string;
  call_id?: string;
  evidence_side: 'before' | 'after' | 'both';
  title: string;
  detail: string;
};

export type MisjudgmentAnchor = {
  id: string;
  claim_id: string;
  before_call_ids: string[];
  after_call_id: string;
  verbatim_matches: {before_path: string; after_path: string; label: string}[];
  contradictory_reason_path: string;
  status_flip: {from: string; to: string; clarity: string};
};

export type GuidedCaseData = {
  name: string;
  photo: string;
  region: number;
  source: import("../../desk/FollowupPanel").Source;
  survey: import('../CaseDetail').Survey;
  follow: {versions: import("../../desk/FollowupPanel").Version[]; requests?: unknown[]};
  retake_calls?: {id?: string; response?: unknown}[][];
  edition?: {
    method: string;
    supported: string[];
    open: string[];
    annotations?: HumanAnnotation[];
  };
  credits?: {credit: string; source: string}[];
  overview?: {
    building_name: string;
    era_and_type: string;
    intro: string;
    original: string;
    crop: string;
    box: NormBox;
    pixels: number[];
    width: number;
    height: number;
    credit: string;
    source: string;
    derived_note: string;
    detail_guide: {title: string; summary: string; watch_points: string[]};
  };
  guided?: {
    version: number;
    duration_minutes: number;
    disclosure_rule: string;
    case_summary_neutral: string;
    photo_pair: {before: PhotoSlot; after: PhotoSlot};
    ai_quote_refs: QuoteRef[];
    misjudgment_anchors: MisjudgmentAnchor[];
    checkpoints: {
      observe_detail: Checkpoint;
      spot_ai_error: Checkpoint;
    };
    related_examples: {
      gray_house_3d: {title: string; href: string; preview: string; note: string};
      song_hall_3d: {title: string; href: string; preview: string};
      tingyu_scene: {title: string; href: string};
      raw_archive: {title: string; href: string};
    };
  };
};

export type ZoomTarget = {
  side: 'overview' | 'before' | 'after';
  mode: 'crop' | 'full';
};

export const STORY_STEPS = [
  {id: 0, short: '认识祈年殿'},
  {id: 1, short: '局部先判断'},
  {id: 2, short: '对照找误判'},
  {id: 3, short: '揭晓人工校注'},
  {id: 4, short: '保护启示'},
] as const;

/** 严格按契约 JSON 路径读取真实调用响应里的模型原话，不做改写。 */
export function resolvePath(root: unknown, path?: string): string {
  if (!root || !path) return '';
  const tokens = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: unknown = root;
  for (const key of tokens) {
    if (cur == null || typeof cur !== 'object') return '';
    if (!Object.hasOwn(cur, key)) return '';
    cur = (cur as Record<string, unknown>)[key];
  }
  return typeof cur === 'string' ? cur : '';
}

export function resolveGuidedCase(data: GuidedCaseData) {
  const v2 = data.follow?.versions?.find(v => v.version === 2);
  const v2Before = v2?.images?.[0] || data.source;
  const v2After = v2?.images?.[1];

  const overview = data.overview ?? {
    building_name: '北京天坛 · 祈年殿',
    era_and_type: '明清皇家祭坛 · 三重檐攒尖顶圆形木构殿堂',
    intro: '先从下往上看。三层汉白玉圆坛托起圆形殿身，三重蓝色琉璃瓦屋檐层层收小。找到最上层屋檐，再把视线移到檐下正中，那里挂着一块竖匾。',
    original: '/examples/qinian/wide.jpg',
    crop: '/examples/qinian/wide-crop.png',
    box: v2Before.box,
    pixels: v2Before.pixels,
    width: 3000,
    height: 2000,
    credit: 'Fong Chen（Charlie fong），2010，公有领域',
    source: 'https://commons.wikimedia.org/wiki/File:Hall_of_Prayer_for_Good_Harvest.JPG',
    derived_note: '初图由 2010 年远景加工而成，匾额选区被人为覆上灰块用于模拟遮挡测试；补图是 2008 年另一机位实拍。两图对照同一块匾额。',
    detail_guide: {
      title: '观察部位：上层檐下竖匾（R-01）',
      summary: '在全景中定位竖匾，再用框内的局部图观察匾面和周围构件。',
      watch_points: [
        '沿殿身中线向上找，辨认竖匾上方的屋檐。',
        '沿匾额两侧看，找出边框与檐下彩画相接的位置。',
        '从上到下看匾面，留意哪些笔画能辨清。',
      ],
    },
  };

  const before: PhotoSlot = data.guided?.photo_pair?.before ?? {
    role: '初图',
    short_label: '初图选区',
    year_note: '底图摄于 2010 年，经教学加工。',
    photo_id: v2Before.photo_id,
    original: v2Before.original,
    crop: v2Before.crop,
    thumbnail: v2Before.thumbnail,
    box: v2Before.box,
    pixels: v2Before.pixels,
    width: 3000,
    height: 2000,
    crop_size: [519, 232],
  };

  const after: PhotoSlot = data.guided?.photo_pair?.after ?? {
    role: '补图',
    short_label: '补图选区',
    year_note: '2008 年另一机位实拍，作为第二份证据提交。',
    photo_id: v2After?.photo_id || '',
    original: v2After?.original || '/examples/retake/cb0560d46e5200cf4547.jpg',
    crop: v2After?.crop || '/examples/retake/354a5c85faef934a3958.png',
    thumbnail: v2After?.thumbnail,
    box: v2After?.box || {left: 0.375, top: 0.097, right: 0.65, bottom: 0.322},
    pixels: v2After?.pixels || [1458, 251, 2528, 835],
    width: 3888,
    height: 2592,
    crop_size: [1070, 584],
  };

  const quoteRefs = data.guided?.ai_quote_refs ?? [];
  const findRef = (id: string) => quoteRefs.find(r => r.id === id);

  const v1ObserverRef = findRef('v1_observer_f1');
  const v1ReviewerRef = findRef('v1_reviewer_f1');
  const v2JudgmentRef = findRef('v2_followup_judgment');
  const v2EvidenceRef = findRef('v2_followup_evidence');
  const v2ReasonRef = findRef('v2_followup_reason');

  const quotes = {
    model: v2JudgmentRef?.model || data.survey?.calls?.[0]?.model || 'qwen3vl-2b-local',
    v1ObserverCallId: v1ObserverRef?.call_id || data.survey?.calls?.[0]?.id || '',
    v1ReviewerCallId: v1ReviewerRef?.call_id || data.survey?.calls?.[1]?.id || '',
    v2CallId: v2JudgmentRef?.call_id || data.retake_calls?.[0]?.[1]?.id || '',
    v1Fact: resolvePath(data, v1ObserverRef?.json_path || 'survey.calls[0].response.facts[0]'),
    v1Verdict: resolvePath(data, v1ReviewerRef?.verdict_path || 'survey.calls[1].response.checks[0].verdict'),
    v1Basis: resolvePath(data, v1ReviewerRef?.json_path || 'survey.calls[1].response.checks[0].basis'),
    v2Status: resolvePath(data, v2JudgmentRef?.status_path || 'retake_calls[0][1].response.changes.F1.status'),
    v2Clarity: resolvePath(data, v2JudgmentRef?.clarity_path || 'retake_calls[0][1].response.changes.F1.clarity'),
    v2Judgment: resolvePath(data, v2JudgmentRef?.json_path || 'retake_calls[0][1].response.changes.F1.judgment'),
    v2Evidence: resolvePath(data, v2EvidenceRef?.json_path || 'retake_calls[0][1].response.changes.F1.evidence'),
    v2Reason: resolvePath(data, v2ReasonRef?.json_path || 'retake_calls[0][1].response.changes.F1.reason'),
  };

  const anchor = data.guided?.misjudgment_anchors?.[0];
  const verbatimChecks = (anchor?.verbatim_matches ?? [
    {
      before_path: 'survey.calls[0].response.facts[0]',
      after_path: 'retake_calls[0][1].response.changes.F1.judgment',
      label: '初审观察与补图判断',
    },
    {
      before_path: 'survey.calls[1].response.checks[0].basis',
      after_path: 'retake_calls[0][1].response.changes.F1.evidence',
      label: '初审复核依据与补图证据',
    },
  ]).map(m => {
    const beforeText = resolvePath(data, m.before_path);
    const afterText = resolvePath(data, m.after_path);
    return {...m, beforeText, afterText, isExactMatch: beforeText !== '' && beforeText === afterText};
  });

  const contradictoryReasonText = resolvePath(
    data,
    anchor?.contradictory_reason_path || 'retake_calls[0][1].response.changes.F1.reason',
  );
  const statusFlip = anchor?.status_flip ?? {
    from: quotes.v1Verdict,
    to: quotes.v2Status,
    clarity: quotes.v2Clarity,
  };

  const observeCheckpoint: Checkpoint = data.guided?.checkpoints?.observe_detail ?? {
    prompt: '只看初图的局部，你能辨认出匾面上的字吗？',
    hint: '看一看框内，只选你眼前能确认的情况。',
    options: [
      {id: 'all_legible', label: '三个字都能读出。'},
      {id: 'cant_tell_occluded', label: '匾面被遮住，无法辨认字样。'},
      {id: 'partly_legible', label: '只能辨认出其中一部分字。'},
    ],
    expected_option_id: 'cant_tell_occluded',
  };

  const errorCheckpoint: Checkpoint = data.guided?.checkpoints?.spot_ai_error ?? {
    prompt: '把两张局部图与模型原话放在一起看，补图复核的哪一处判断与画面矛盾？',
    options: [
      {id: 'different_plaque', label: '模型把两张图中的竖匾当成了两块不同的匾。'},
      {id: 'incorrect_letters', label: '模型辨认了补图中的匾字，却把字的顺序读反了。'},
      {id: 'reused_old_occlusion', label: '补图已能看见匾面，模型却沿用初图对灰色遮挡的描述。'},
    ],
    expected_option_id: 'reused_old_occlusion',
  };

  const related = data.guided?.related_examples ?? {
    gray_house_3d: {
      title: '灰瓦屋 · 原创 3D 教学模型',
      href: '/?viewer=sample&revision=refined',
      preview: '/examples/gray-house-preview.png',
      note: '独立原创 3D 教学示例，非祈年殿案例生成',
    },
    song_hall_3d: {
      title: '听雨轩 · 宋式歇山 3D 展厅',
      href: '/?viewer=sample',
      preview: '/examples/song-hall-preview.png',
    },
    tingyu_scene: {title: '听雨书院 · 勘察会商沙盘', href: '/?scene=tingyu'},
    raw_archive: {title: '查看本案完整技术档案与时间线', href: '/?case=retake-clear'},
  };

  return {
    overview,
    before,
    after,
    quotes,
    verbatimChecks,
    contradictoryReasonText,
    statusFlip,
    observeCheckpoint,
    errorCheckpoint,
    annotations: data.edition?.annotations ?? [],
    related,
    disclosureRule: data.guided?.disclosure_rule ?? 'before_reveal_hide_annotations',
    durationMinutes: data.guided?.duration_minutes ?? 3,
    neutralSummary:
      data.guided?.case_summary_neutral ??
      '试着给上层檐下的竖匾做一次看图记录。先根据初图独立判断，再把两次提交的局部照片与模型的记录逐项对照。',
  };
}
