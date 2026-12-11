// 目标计算（Mifflin-St Jeor）与达标状态、文案。
// 规格：docs/spec/domain.md 第 2、3 节；签名：docs/spec/architecture.md 4.1。

export const ACTIVITIES = [
  { value: 1.2, label: '久坐' },
  { value: 1.375, label: '轻度' },
  { value: 1.55, label: '中度' },
  { value: 1.725, label: '高强度' },
];

export const GOALS = [
  { value: 'cut', label: '减脂', delta: -350 },
  { value: 'maintain', label: '维持', delta: 0 },
  { value: 'bulk', label: '增肌', delta: 250 },
];

const SEX_LABELS = { male: '男', female: '女' };
const DEFAULT_PROTEIN_PER_KG = 1.5;
const SODIUM_MAX = 2000;
const KCAL_FLOOR = { male: 1400, female: 1200 };
const STATUS_CLASS = { low: 'is-low', ok: 'is-ok', high: 'is-high' };

function epsilon(value) {
  return Math.abs(value) * 1e-12;
}

export function round10(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + epsilon(value)) / 10) * 10;
}

export function round1(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + epsilon(value)) * 10) / 10;
}

function positiveNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function findGoal(value) {
  return GOALS.find((goal) => goal.value === value) || null;
}

function findActivity(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return ACTIVITIES.find((activity) => activity.value === number) || null;
}

function formatNumber(value) {
  return String(round1(value));
}

function profileFacts(profile) {
  const raw = profile && typeof profile === 'object' ? profile : {};
  const sex = raw.sex === 'male' || raw.sex === 'female' ? raw.sex : null;
  const age = positiveNumber(raw.age);
  const height = positiveNumber(raw.height_cm);
  const weight = positiveNumber(raw.weight_kg);
  const goal = findGoal(raw.goal);
  const activity = findActivity(raw.activity);
  const complete = Boolean(sex && age && height && weight && goal && activity);
  return { raw, sex, age, height, weight, goal, activity, complete };
}

export function isProfileComplete(profile) {
  return profileFacts(profile).complete;
}

function buildLabels({ sexLabel, goalLabel, activityLabel, kcalLower, kcalUpper, proteinLower }) {
  return {
    sex: sexLabel,
    goal: goalLabel,
    activity: activityLabel,
    kcal: { line: `目标 ${kcalLower}–${kcalUpper} kcal` },
    protein: { line: `蛋白质 ≥${formatNumber(proteinLower)} g` },
    sodium: { line: `钠 ≤${SODIUM_MAX} mg` },
  };
}

function buildDefaultTargets(facts) {
  const sexLabel = facts.sex ? SEX_LABELS[facts.sex] : '未填';
  const goalLabel = facts.goal ? facts.goal.label : '未填';
  const activityLabel = facts.activity ? facts.activity.label : '未填';
  return {
    source: 'default',
    profileComplete: false,
    bmr: null,
    tdee: null,
    kcal: { target: null, lower: 1800, upper: 1900 },
    protein: { target: 70, lower: 70, upper: 80.5 },
    sodium: { max: SODIUM_MAX },
    labels: buildLabels({
      sexLabel,
      goalLabel,
      activityLabel,
      kcalLower: 1800,
      kcalUpper: 1900,
      proteinLower: 70,
    }),
    formula: '默认目标 1800–1900 kcal · 去设置里填一下身高体重，目标会更准',
  };
}

function buildProfileTargets(facts) {
  const { raw, sex, age, height, weight, goal, activity } = facts;
  const bmrRaw = 10 * weight + 6.25 * height - 5 * age + (sex === 'male' ? 5 : -161);
  const bmr = round1(bmrRaw);
  const tdee = round1(bmrRaw * activity.value);
  const kcalTarget = round1(tdee + goal.delta);

  let kcalLower = round10(kcalTarget - 50);
  const floor = KCAL_FLOOR[sex];
  if (kcalLower < floor) kcalLower = floor;
  const kcalUpper = kcalLower + 100;

  const proteinPerKg = positiveNumber(raw.protein_per_kg) || DEFAULT_PROTEIN_PER_KG;
  const proteinTarget = round1(weight * proteinPerKg);
  const proteinLower = round1(proteinTarget * 0.85);
  const proteinUpper = round1(proteinTarget * 1.15);

  const labels = buildLabels({
    sexLabel: SEX_LABELS[sex],
    goalLabel: goal.label,
    activityLabel: activity.label,
    kcalLower,
    kcalUpper,
    proteinLower,
  });

  return {
    source: 'profile',
    profileComplete: true,
    bmr,
    tdee,
    kcal: { target: kcalTarget, lower: kcalLower, upper: kcalUpper },
    protein: { target: proteinTarget, lower: proteinLower, upper: proteinUpper },
    sodium: { max: SODIUM_MAX },
    labels,
    formula: `目标 ${kcalLower}–${kcalUpper} kcal · 由 体重${formatNumber(weight)}kg / 身高${formatNumber(height)}cm / ${labels.sex} / ${formatNumber(age)}岁 / ${labels.activity} / ${labels.goal} 估算，实际以身体反馈为准`,
  };
}

export function computeTargets(profile) {
  const facts = profileFacts(profile);
  return facts.complete ? buildProfileTargets(facts) : buildDefaultTargets(facts);
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function statusOf(metric, current, targets) {
  const value = numeric(current);
  if (metric === 'kcal') {
    if (value < targets.kcal.lower) return 'low';
    if (value > targets.kcal.upper) return 'high';
    return 'ok';
  }
  if (metric === 'protein') {
    return value < targets.protein.lower ? 'low' : 'ok';
  }
  if (metric === 'sodium') {
    return value > targets.sodium.max ? 'high' : 'ok';
  }
  return 'ok';
}

export function statusClass(status) {
  return STATUS_CLASS[status] || 'is-ok';
}

export function tipText(metric, current, targets) {
  const value = numeric(current);
  const status = statusOf(metric, current, targets);
  if (metric === 'kcal') {
    if (status === 'low') return `还差 ${Math.round(targets.kcal.lower - value)} 千卡`;
    if (status === 'high') return `热量已超 ${Math.round(value - targets.kcal.upper)} 千卡`;
    return '已达标';
  }
  if (metric === 'protein') {
    if (status === 'low') return `蛋白质还差 ${round1(targets.protein.lower - value)} 克`;
    return '已达标';
  }
  if (metric === 'sodium') {
    if (status === 'high') return `钠已超 ${round1(value - targets.sodium.max)} 毫克`;
    return '已达标';
  }
  return '已达标';
}
