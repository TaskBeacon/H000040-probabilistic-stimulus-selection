import { PythonRandom } from "psyflow-web";
import type { TaskSettings } from "psyflow-web";

export const ROLE_ORDER = ["A", "B", "C", "D", "E", "F"] as const;
export type Role = (typeof ROLE_ORDER)[number];

export const LEARNING_PAIR_ORDER = ["train_ab", "train_cd", "train_ef"] as const;
export const TRANSFER_PAIR_ORDER = [
  "test_ab",
  "test_ac",
  "test_ad",
  "test_ae",
  "test_af",
  "test_bc",
  "test_bd",
  "test_be",
  "test_bf",
  "test_cd",
  "test_ce",
  "test_cf",
  "test_de",
  "test_df",
  "test_ef"
] as const;

export const PAIR_ROLE_MAP: Record<string, [Role, Role]> = {
  train_ab: ["A", "B"],
  train_cd: ["C", "D"],
  train_ef: ["E", "F"],
  test_ab: ["A", "B"],
  test_ac: ["A", "C"],
  test_ad: ["A", "D"],
  test_ae: ["A", "E"],
  test_af: ["A", "F"],
  test_bc: ["B", "C"],
  test_bd: ["B", "D"],
  test_be: ["B", "E"],
  test_bf: ["B", "F"],
  test_cd: ["C", "D"],
  test_ce: ["C", "E"],
  test_cf: ["C", "F"],
  test_de: ["D", "E"],
  test_df: ["D", "F"],
  test_ef: ["E", "F"]
};

export const DEFAULT_LEARNING_PROBABILITIES: Record<string, Record<string, number>> = {
  train_ab: { A: 0.8, B: 0.2 },
  train_cd: { C: 0.7, D: 0.3 },
  train_ef: { E: 0.6, F: 0.4 }
};

export const DEFAULT_LEARNING_CRITERIA: Record<string, number> = {
  train_ab: 0.65,
  train_cd: 0.6,
  train_ef: 0.5
};

export const DEFAULT_SYMBOL_IDS = ["kana_1", "kana_2", "kana_3", "kana_4", "kana_5", "kana_6"] as const;

export type BlockKind = "learning" | "transfer";

export type RoleAssignment = {
  subject_id: number;
  seed: number;
  role_to_symbol_id: Record<Role, string>;
  symbol_id_to_role: Record<string, Role>;
  symbol_ids: string[];
};

export type PSSScheduleRow = {
  block_idx: number;
  block_num: number;
  block_kind: BlockKind;
  block_trial_count: number;
  trial_idx: number;
  trial_order: number;
  pair_index: number;
  pair_trial_idx: number;
  pair_id: string;
  condition: string;
  pair_roles: [Role, Role];
  left_role: Role;
  right_role: Role;
  correct_role: Role | null;
  left_symbol_id: string;
  right_symbol_id: string;
  feedback_enabled: boolean;
  orientation: "canonical" | "swapped";
  role_assignment_seed: number;
  block_seed: number;
  is_block_last_trial: boolean;
};

export type LearningBlockSummary = {
  pair_accuracy: Record<string, number>;
  pair_counts: Record<string, { n: number; correct: number; threshold: number }>;
  pair_passed: Record<string, boolean>;
  overall_accuracy: number;
  total_trials: number;
  total_correct: number;
  mean_rt: number | null;
  passed: boolean;
  thresholds: Record<string, number>;
};

export type TransferBlockSummary = {
  total_trials: number;
  timeouts: number;
  role_counts: Record<string, number>;
  role_choice_rate: Record<string, number | null>;
  choose_a_rate: number | null;
  avoid_b_rate: number | null;
  pair_choice_rate: Record<string, Record<string, number>>;
  mean_rt: number | null;
};

export type LearningProgress = {
  passed: boolean;
  completedBlocks: number;
  totalChoiceTrials: number;
  lastSummary: LearningBlockSummary | null;
};

function normalizeRole(value: unknown): Role {
  const token = String(value ?? "").trim().toUpperCase();
  if (ROLE_ORDER.includes(token as Role)) {
    return token as Role;
  }
  throw new Error(`Unsupported role: ${String(value)}`);
}

export function coerceSubjectId(value: unknown, fallback = 101): number {
  const digits = String(value ?? "")
    .split("")
    .filter((char) => /\d/.test(char))
    .join("");
  return digits.length > 0 ? Number(digits) : Number(fallback);
}

export function parsePairRoles(pairId: unknown): [Role, Role] {
  const token = String(pairId ?? "").trim().toLowerCase();
  if (!token) {
    throw new Error("pair_id is empty");
  }
  const suffix = token.split("_").pop() ?? "";
  if (suffix.length !== 2) {
    throw new Error(`pair_id ${String(pairId)} does not end with a two-role token`);
  }
  const left = normalizeRole(suffix[0]);
  const right = normalizeRole(suffix[1]);
  return [left, right];
}

export function correctRoleForPair(pairId: unknown): Role {
  const [left] = parsePairRoles(pairId);
  return left;
}

export function isLearningPair(pairId: unknown): boolean {
  return String(pairId ?? "").trim().toLowerCase().startsWith("train_");
}

export function isTransferPair(pairId: unknown): boolean {
  return String(pairId ?? "").trim().toLowerCase().startsWith("test_");
}

export function buildRoleAssignment(options: {
  subjectId: number;
  seedBase: number;
  symbolIds?: readonly string[];
  policy?: string;
}): RoleAssignment {
  const symbols = [...(options.symbolIds ?? DEFAULT_SYMBOL_IDS)].map(String);
  if (new Set(symbols).size !== ROLE_ORDER.length || symbols.length !== ROLE_ORDER.length) {
    throw new Error(`Expected ${ROLE_ORDER.length} symbol ids, got ${symbols.length}`);
  }

  const shuffled = [...symbols];
  const normalizedPolicy = String(options.policy ?? "").trim().toLowerCase();
  if (normalizedPolicy === "random_per_subject") {
    new PythonRandom(Number(options.seedBase) * 1009 + Number(options.subjectId) * 37).shuffle(shuffled);
  }

  const role_to_symbol_id = Object.fromEntries(
    ROLE_ORDER.map((role, index) => [role, shuffled[index]])
  ) as Record<Role, string>;
  const symbol_id_to_role = Object.fromEntries(
    Object.entries(role_to_symbol_id).map(([role, symbol]) => [symbol, role])
  ) as Record<string, Role>;

  return {
    subject_id: Number(options.subjectId),
    seed: Number(options.seedBase) * 1009 + Number(options.subjectId) * 37,
    role_to_symbol_id,
    symbol_id_to_role,
    symbol_ids: symbols
  };
}

export function resolveBlockSeed(settings: TaskSettings | Record<string, unknown>, blockIdx: number): number {
  const seeds = Array.isArray((settings as Record<string, unknown>).block_seed)
    ? ((settings as Record<string, unknown>).block_seed as Array<number | null | undefined>)
    : [];
  if (blockIdx >= 0 && blockIdx < seeds.length) {
    const candidate = seeds[blockIdx];
    if (candidate != null && String(candidate).trim() !== "") {
      return Number(candidate);
    }
  }
  const base = Number((settings as Record<string, unknown>).overall_seed ?? 0);
  return base + Number(blockIdx) * 10007;
}

function buildBlockTrials(options: {
  blockIdx: number;
  blockKind: BlockKind;
  blockSeed: number;
  pairOrder: readonly string[];
  trialsPerPair: number;
  roleAssignment: RoleAssignment;
  learningProbabilities?: Record<string, Record<string, number>> | null;
  leftRightBalancePolicy?: string;
}): PSSScheduleRow[] {
  const rng = new PythonRandom(Number(options.blockSeed) * 7919 + Number(options.blockIdx) * 104729);
  const trials: PSSScheduleRow[] = [];
  const trialsPerPair = Math.max(0, Math.floor(Number(options.trialsPerPair ?? 0)));
  if (trialsPerPair <= 0) {
    return trials;
  }

  const exactBalance = String(options.leftRightBalancePolicy ?? "").trim().toLowerCase() === "exact_within_block";
  for (let pairIndex = 0; pairIndex < options.pairOrder.length; pairIndex += 1) {
    const pairId = String(options.pairOrder[pairIndex]);
    const [canonicalLeft, canonicalRight] = parsePairRoles(pairId);
    if (exactBalance && trialsPerPair % 2 !== 0) {
      throw new Error(`${pairId} requires an even number of trials when left/right balance is exact.`);
    }

    const half = Math.floor(trialsPerPair / 2);
    const orientations = [...new Array(half).fill(false), ...new Array(half).fill(true)];
    if (trialsPerPair % 2) orientations.push(Boolean(rng.randBelow(2)));
    const shuffledOrientations = rng.shuffle(orientations);
    let correctRole: Role | null = null;
    if (options.blockKind === "learning") {
      const probabilities = (options.learningProbabilities ?? DEFAULT_LEARNING_PROBABILITIES)[pairId];
      const left = probabilities?.[canonicalLeft];
      const right = probabilities?.[canonicalRight];
      if (![left, right].every(p => Number.isFinite(p) && p >= 0 && p <= 1) || left === right) {
        throw new Error("Invalid learning probabilities for " + pairId);
      }
      correctRole = left > right ? canonicalLeft : canonicalRight;
    }

    for (let pairTrialIdx = 0; pairTrialIdx < shuffledOrientations.length; pairTrialIdx += 1) {
      const swapped = Boolean(shuffledOrientations[pairTrialIdx]);
      const leftRole = swapped ? canonicalRight : canonicalLeft;
      const rightRole = swapped ? canonicalLeft : canonicalRight;
      trials.push({
        block_idx: Number(options.blockIdx),
        block_num: Number(options.blockIdx) + 1,
        block_kind: options.blockKind,
        block_trial_count: 0,
        trial_idx: 0,
        trial_order: 0,
        pair_index: Number(pairIndex),
        pair_trial_idx: Number(pairTrialIdx) + 1,
        pair_id: pairId,
        condition: pairId,
        pair_roles: [canonicalLeft, canonicalRight],
        left_role: leftRole,
        right_role: rightRole,
        correct_role: correctRole,
        left_symbol_id: options.roleAssignment.role_to_symbol_id[leftRole],
        right_symbol_id: options.roleAssignment.role_to_symbol_id[rightRole],
        feedback_enabled: options.blockKind === "learning",
        orientation: swapped ? "swapped" : "canonical",
        role_assignment_seed: options.roleAssignment.seed,
        block_seed: Number(options.blockSeed),
        is_block_last_trial: false
      });
    }
  }

  const blockTrialCount = trials.length;
  return rng.shuffle(trials).map((trial, trialIndex) => ({
    ...trial,
    block_trial_count: blockTrialCount,
    trial_idx: trialIndex + 1,
    trial_order: trialIndex + 1,
    is_block_last_trial: trialIndex === blockTrialCount - 1
  }));
}

export function buildLearningBlockSchedule(options: {
  blockIdx: number;
  blockSeed: number;
  pairOrder?: readonly string[];
  trialsPerPair?: number;
  roleAssignment: RoleAssignment;
  learningProbabilities?: Record<string, Record<string, number>> | null;
  leftRightBalancePolicy?: string;
}): PSSScheduleRow[] {
  return buildBlockTrials({
    blockIdx: options.blockIdx,
    blockKind: "learning",
    blockSeed: options.blockSeed,
    pairOrder: options.pairOrder ?? LEARNING_PAIR_ORDER,
    trialsPerPair: options.trialsPerPair ?? 20,
    roleAssignment: options.roleAssignment,
    learningProbabilities: options.learningProbabilities ?? DEFAULT_LEARNING_PROBABILITIES,
    leftRightBalancePolicy: options.leftRightBalancePolicy ?? "exact_within_block"
  });
}

export function buildTransferBlockSchedule(options: {
  blockIdx: number;
  blockSeed: number;
  pairOrder?: readonly string[];
  trialsPerPair?: number;
  roleAssignment: RoleAssignment;
  leftRightBalancePolicy?: string;
}): PSSScheduleRow[] {
  return buildBlockTrials({
    blockIdx: options.blockIdx,
    blockKind: "transfer",
    blockSeed: options.blockSeed,
    pairOrder: options.pairOrder ?? TRANSFER_PAIR_ORDER,
    trialsPerPair: options.trialsPerPair ?? 10,
    roleAssignment: options.roleAssignment,
    leftRightBalancePolicy: options.leftRightBalancePolicy ?? "exact_within_block"
  });
}

export function sampleLearningOutcome(
  pairId: unknown,
  chosenRole: unknown,
  learningProbabilities: Record<string, Record<string, number>> | null | undefined,
  rng: () => number
): [boolean, number] {
  const pairKey = String(pairId ?? "");
  const roleKey = String(chosenRole ?? "").toUpperCase();
  const pairProbs = learningProbabilities?.[pairKey] ?? DEFAULT_LEARNING_PROBABILITIES[pairKey] ?? {};
  const probability = Number(pairProbs[roleKey]);
  return [rng() < probability, probability];
}

export function evaluateLearningBlock(
  trials: Array<Record<string, unknown>>,
  criteria?: Record<string, number> | null
): LearningBlockSummary {
  const thresholds = {
    ...DEFAULT_LEARNING_CRITERIA,
    ...(criteria ?? {})
  };

  const pair_accuracy: Record<string, number> = {};
  const pair_counts: Record<string, { n: number; correct: number; threshold: number }> = {};
  const pair_passed: Record<string, boolean> = {};
  let total = 0;
  let correctTotal = 0;

  for (const pairId of Object.keys(thresholds)) {
    const rows = trials.filter((row) => String(row.pair_id ?? row.condition ?? "") === pairId);
    const nRows = rows.length;
    const nCorrect = rows.filter((row) => Boolean(row.response_correct ?? false)).length;
    const accuracy = nRows > 0 ? nCorrect / nRows : 0;
    pair_accuracy[pairId] = accuracy;
    pair_counts[pairId] = { n: nRows, correct: nCorrect, threshold: Number(thresholds[pairId]) };
    pair_passed[pairId] = nRows > 0 && accuracy >= Number(thresholds[pairId]);
    total += nRows;
    correctTotal += nCorrect;
  }

  const meanRtValues = trials
    .map((row) => row.response_rt)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const meanRt = meanRtValues.length > 0 ? meanRtValues.reduce((sum, value) => sum + value, 0) / meanRtValues.length : null;

  return {
    pair_accuracy,
    pair_counts,
    pair_passed,
    overall_accuracy: total > 0 ? correctTotal / total : 0,
    total_trials: total,
    total_correct: correctTotal,
    mean_rt: meanRt,
    passed: Object.values(pair_passed).length > 0 ? Object.values(pair_passed).every(Boolean) : false,
    thresholds
  };
}

export function summarizeTransferBlock(trials: Array<Record<string, unknown>>): TransferBlockSummary {
  const offered: Record<string, number> = {};
  const roleCounts = Object.fromEntries(ROLE_ORDER.map((role) => [role, 0])) as Record<string, number>;
  const pairCounts: Record<string, Record<string, number>> = {};
  const rts: number[] = [];
  let timeouts = 0;

  for (const row of trials) {
    const chosenRole = String(row.chosen_role ?? row.selected_role ?? "").toUpperCase();
    if (ROLE_ORDER.includes(chosenRole as Role)) {
      roleCounts[chosenRole] += 1;
      for (const role of parsePairRoles(row.pair_id)) offered[role] = (offered[role] ?? 0) + 1;
    }

    const pairId = String(row.pair_id ?? row.condition ?? "");
    if (!pairCounts[pairId]) {
      pairCounts[pairId] = Object.fromEntries(ROLE_ORDER.map((role) => [role, 0])) as Record<string, number>;
    }
    if (chosenRole) {
      pairCounts[pairId][chosenRole] += 1;
    }

    if (Boolean(row.choice_timeout ?? false)) {
      timeouts += 1;
    }

    const rt = row.response_rt;
    if (typeof rt === "number" && Number.isFinite(rt)) {
      rts.push(rt);
    }
  }

  const total = trials.length;
  const role_choice_rate = Object.fromEntries(
    ROLE_ORDER.map((role) => [role, offered[role] ? roleCounts[role] / offered[role] : null])
  ) as Record<string, number | null>;

  const pair_choice_rate = Object.fromEntries(
    Object.entries(pairCounts).map(([pairId, counts]) => {
      const countTotal = Object.values(counts).reduce((sum, value) => sum + value, 0);
      return [
        pairId,
        Object.fromEntries(
          ROLE_ORDER.map((role) => [role, countTotal > 0 ? counts[role] / countTotal : 0])
        ) as Record<string, number>
      ];
    })
  ) as Record<string, Record<string, number>>;

  const rate = (field: string) => {
    const valid = trials.filter(row => typeof row[field] === "boolean");
    return valid.length ? valid.filter(row => row[field]).length / valid.length : null;
  };

  return {
    choose_a_rate: rate("choose_a"),
    avoid_b_rate: rate("avoid_b"),
    total_trials: total,
    timeouts,
    role_counts: roleCounts,
    role_choice_rate,
    pair_choice_rate,
    mean_rt: rts.length > 0 ? rts.reduce((sum, value) => sum + value, 0) / rts.length : null
  };
}

export class ScoreTracker {
  private score: number;

  constructor(initialScore = 0) {
    this.score = Number.isFinite(initialScore) ? Number(initialScore) : 0;
  }

  peek(): number {
    return this.score;
  }

  update(delta: number): number {
    const increment = Number.isFinite(delta) ? Number(delta) : 0;
    this.score += increment;
    return this.score;
  }
}

export default {
  ROLE_ORDER,
  LEARNING_PAIR_ORDER,
  TRANSFER_PAIR_ORDER,
  PAIR_ROLE_MAP,
  DEFAULT_LEARNING_PROBABILITIES,
  DEFAULT_LEARNING_CRITERIA,
  DEFAULT_SYMBOL_IDS,
  buildLearningBlockSchedule,
  buildRoleAssignment,
  buildTransferBlockSchedule,
  coerceSubjectId,
  correctRoleForPair,
  evaluateLearningBlock,
  isLearningPair,
  isTransferPair,
  parsePairRoles,
  resolveBlockSeed,
  sampleLearningOutcome,
  ScoreTracker,
  summarizeTransferBlock
};
