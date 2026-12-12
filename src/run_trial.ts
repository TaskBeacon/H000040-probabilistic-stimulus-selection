import { PythonRandom, TrialBuilder, set_trial_context, type StimBank, type TaskSettings } from "psyflow-web";

import {
  correctRoleForPair,
  evaluateLearningBlock,
  isLearningPair,
  isTransferPair,
  parsePairRoles,
  sampleLearningOutcome,
  summarizeTransferBlock,
  type BlockKind,
  type LearningProgress,
  type PSSScheduleRow,
  type Role,
  type ScoreTracker
} from "./utils";

type PSSTaskSettings = TaskSettings &
  Record<string, unknown> & {
    response_key_left?: string;
    response_key_right?: string;
    symbol_x_left_px?: number;
    symbol_x_right_px?: number;
    ready_duration?: number;
    response_timeout?: number;
    feedback_duration?: number;
    iti_duration?: number;
    learning_probabilities?: Record<string, Record<string, number>>;
    learning_criteria?: Record<string, number>;
    correct_score_delta?: number;
    incorrect_score_delta?: number;
    triggers?: Record<string, unknown>;
    max_learning_blocks?: number;
  };

type TrialUnit = ReturnType<TrialBuilder["unit"]>;
type TrialSnapshotLike = Record<string, any>;

type ResolvedOutcome = {
  response_key: string;
  response_side: "left" | "right" | null;
  selected_role: Role | null;
  chosen_role: Role | null;
  choice_timeout: boolean;
  choice_forced: boolean;
  choice_rt: number | null;
  response_correct: boolean | null;
  choice_correct: boolean | null;
  feedback_win: boolean | null;
  reward_probability: number | null;
  score_delta: number;
  feedback_stim_id: string | null;
};

type RunTrialOptions = {
  settings: PSSTaskSettings;
  stimBank: StimBank;
  scoreTracker: ScoreTracker;
  progress: LearningProgress;
  blockIdx: number;
  blockActiveWhen?: () => boolean;
  learningCriteria: Record<string, number>;
  maxLearningBlocks: number;
};

function getNumberSetting(settings: PSSTaskSettings, key: string, fallback: number): number {
  const value = Number(settings[key]);
  return Number.isFinite(value) ? value : fallback;
}

function getTriggerMap(settings: PSSTaskSettings): Record<string, unknown> {
  const raw = settings.triggers;
  return raw && typeof raw === "object" ? raw : {};
}

function getNumberTrigger(settings: PSSTaskSettings, key: string): number | null {
  const value = Number(getTriggerMap(settings)[key]);
  return Number.isFinite(value) ? value : null;
}

function getStageState(snapshot: TrialSnapshotLike, unitLabel: string): Record<string, unknown> {
  return (snapshot.units?.[unitLabel] as Record<string, unknown>) ?? {};
}

function readResponseKey(snapshot: TrialSnapshotLike, unitLabel: string): string {
  const state = getStageState(snapshot, unitLabel);
  return String(state.response ?? state.response_key ?? "").trim().toLowerCase();
}

function readResponseRt(snapshot: TrialSnapshotLike, unitLabel: string): number | null {
  const state = getStageState(snapshot, unitLabel);
  const rt = state.rt ?? state.response_rt;
  return typeof rt === "number" && Number.isFinite(rt) ? rt : null;
}

function addChoiceStimuli(
  unit: TrialUnit,
  stimBank: StimBank,
  leftSymbolId: string,
  rightSymbolId: string,
  leftX: number,
  rightX: number
): TrialUnit {
  unit.addStim(
    stimBank.rebuild(leftSymbolId, { pos: [leftX, 0] }),
    stimBank.rebuild(rightSymbolId, { pos: [rightX, 0] })
  );
  return unit;
}

function resolveOutcome(
  snapshot: TrialSnapshotLike,
  settings: PSSTaskSettings,
  pairId: string,
  blockKind: BlockKind,
  leftKey: string,
  rightKey: string,
  leftRole: Role,
  rightRole: Role,
  correctRole: Role | null,
  learningProbabilities: Record<string, Record<string, number>>,
  trialRng: () => number
): ResolvedOutcome {
  const responseKey = readResponseKey(snapshot, `${blockKind}_choice`);
  const responseRt = readResponseRt(snapshot, `${blockKind}_choice`);
  const choiceTimeout = responseKey !== leftKey && responseKey !== rightKey;
  const responseSide = responseKey === leftKey ? "left" : responseKey === rightKey ? "right" : null;
  const selectedRole = responseSide === "left" ? leftRole : responseSide === "right" ? rightRole : null;
  const choiceForced = false;
  const responseCorrect = blockKind === "learning" ? !choiceTimeout && selectedRole === correctRole : null;
  const choiceCorrect = responseCorrect;
  const correctScoreDelta = getNumberSetting(settings, "correct_score_delta", 1);
  const incorrectScoreDelta = getNumberSetting(settings, "incorrect_score_delta", 0);

  let feedbackWin: boolean | null = null;
  let rewardProbability: number | null = null;
  if (blockKind === "learning") {
    if (selectedRole != null) {
      const sampled = sampleLearningOutcome(pairId, selectedRole, learningProbabilities, trialRng);
      feedbackWin = sampled[0];
      rewardProbability = sampled[1];
    } else {
      feedbackWin = false;
      rewardProbability = null;
    }
  }

  const scoreDelta =
    blockKind === "learning"
      ? feedbackWin
        ? correctScoreDelta
        : incorrectScoreDelta
      : 0;
  const feedbackStimId =
    blockKind === "learning"
      ? feedbackWin
        ? "feedback_correct"
        : "feedback_incorrect"
      : null;

  return {
    response_key: responseKey,
    response_side: responseSide,
    selected_role: selectedRole,
    chosen_role: selectedRole,
    choice_timeout: choiceTimeout,
    choice_forced: choiceForced,
    choice_rt: choiceTimeout ? null : responseRt,
    response_correct: responseCorrect,
    choice_correct: choiceCorrect,
    feedback_win: feedbackWin,
    reward_probability: rewardProbability,
    score_delta: scoreDelta,
    feedback_stim_id: feedbackStimId
  };
}

function setTrialStateMany(trial: TrialBuilder, entries: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(entries)) {
    trial.setTrialState(key, value);
  }
}

export function runTrial(
  trial: TrialBuilder,
  condition: PSSScheduleRow,
  options: RunTrialOptions
): TrialBuilder {
  const typedSettings = options.settings;
  const stimBank = options.stimBank;
  const row = condition as PSSScheduleRow;
  const blockKind = String(row.block_kind ?? (isLearningPair(row.pair_id) ? "learning" : "transfer")).toLowerCase() as BlockKind;
  const pairId = String(row.pair_id);
  const [canonicalLeftRole, canonicalRightRole] = parsePairRoles(pairId);
  const leftRole = String(row.left_role ?? canonicalLeftRole).toUpperCase() as Role;
  const rightRole = String(row.right_role ?? canonicalRightRole).toUpperCase() as Role;
  const correctRole = row.correct_role ?? (blockKind === "learning" ? correctRoleForPair(pairId) : null);
  const correctRoleValue = correctRole ? String(correctRole).toUpperCase() as Role : null;
  const leftSymbolId = String(row.left_symbol_id);
  const rightSymbolId = String(row.right_symbol_id);
  const blockIdx = Number.isFinite(Number(options.blockIdx)) ? Number(options.blockIdx) : 0;
  const blockNum = Number(row.block_num ?? blockIdx + 1);
  const trialIdx = Number(row.trial_idx ?? 1);
  const pairTrialIdx = Number(row.pair_trial_idx ?? 1);
  const blockId = String(row.block_kind === "transfer" ? "transfer_block" : `learning_block_${blockNum.toString().padStart(2, "0")}`);
  const learningPhase = blockKind === "learning";
  const blockActiveWhen = options.blockActiveWhen ?? (() => true);
  const choicePhase = `${blockKind}_choice`;
  const feedbackPhase = `${blockKind}_feedback`;
  const itiPhase = `${blockKind}_iti`;
  const responseTimeout = getNumberSetting(typedSettings, "response_timeout", 4.0);
  const feedbackDuration = getNumberSetting(typedSettings, "feedback_duration", 1.0);
  const itiDuration = getNumberSetting(typedSettings, "iti_duration", 1.0);
  const leftX = getNumberSetting(typedSettings, "symbol_x_left_px", -220);
  const rightX = getNumberSetting(typedSettings, "symbol_x_right_px", 220);
  const leftKey = String(typedSettings.response_key_left ?? "a").trim().toLowerCase();
  const rightKey = String(typedSettings.response_key_right ?? "l").trim().toLowerCase();
  const learningProbabilities = (typedSettings.learning_probabilities ?? {}) as Record<
    string,
    Record<string, number>
  >;
  const trialSeed = Number(row.block_seed) * 1009 + blockIdx * 97 + trialIdx * 53;
  const rewardDraw = new PythonRandom(trialSeed).random();
  const trialRng = () => rewardDraw;
  const responseTriggerMap: Record<string, number> = {};
  const leftTrigger = getNumberTrigger(typedSettings, "left_response");
  const rightTrigger = getNumberTrigger(typedSettings, "right_response");
  if (leftTrigger != null) {
    responseTriggerMap[leftKey] = leftTrigger;
  }
  if (rightTrigger != null) {
    responseTriggerMap[rightKey] = rightTrigger;
  }

  setTrialStateMany(trial, {
    trial_id: trial.trial_id,
    subject_id: typedSettings.subject_id,
    run_mode: typedSettings.preview_mode === "demo" ? "demo" : "human",
    role_assignment_seed: row.role_assignment_seed,
    trial_seed: trialSeed,
    block_seed: row.block_seed,
    orientation: row.orientation,
    block_id: blockId,
    block_idx: blockIdx,
    block_num: blockNum,
    block_kind: blockKind,
    phase: blockKind,
    phase_kind: blockKind,
    condition: pairId,
    condition_id: pairId,
    pair_id: pairId,
    pair_roles: [canonicalLeftRole, canonicalRightRole],
    left_role: leftRole,
    right_role: rightRole,
    correct_role: correctRoleValue,
    left_symbol_id: leftSymbolId,
    right_symbol_id: rightSymbolId,
    pair_trial_idx: pairTrialIdx,
    trial_idx: trialIdx,
    feedback_enabled: learningPhase
  });

  let cachedOutcome: ResolvedOutcome | null = null;
  const getOutcome = (snapshot: TrialSnapshotLike): ResolvedOutcome => {
    if (!cachedOutcome) {
      cachedOutcome = resolveOutcome(
        snapshot,
        typedSettings,
        pairId,
        blockKind,
        leftKey,
        rightKey,
        leftRole,
        rightRole,
        correctRoleValue,
        learningProbabilities,
        trialRng
      );
    }
    return cachedOutcome;
  };

  const choice = addChoiceStimuli(
    trial.unit(choicePhase).when(blockActiveWhen),
    stimBank,
    leftSymbolId,
    rightSymbolId,
    leftX,
    rightX
  );
  const correctKey =
    learningPhase && correctRoleValue != null ? (leftRole === correctRoleValue ? leftKey : rightKey) : null;
  choice.captureResponse({
    keys: [leftKey, rightKey],
    duration: responseTimeout,
    onset_trigger: getNumberTrigger(typedSettings, "trial_onset"),
    correct_keys: correctKey != null ? [correctKey] : undefined,
    terminate_on_response: true,
    response_trigger: responseTriggerMap,
    timeout_trigger: getNumberTrigger(typedSettings, "timeout")
  });
  choice.set_state({
    response_trigger: (snapshot: TrialSnapshotLike) => responseTriggerMap[getOutcome(snapshot).response_key] ?? null,
    timeout_trigger: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).choice_timeout
      ? getNumberTrigger(typedSettings, "timeout") : null,
    response_key: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).response_key,
    response_side: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).response_side,
    selected_role: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).selected_role,
    chosen_role: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).chosen_role,
    choice_timeout: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).choice_timeout,
    choice_forced: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).choice_forced,
    response_rt: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).choice_rt,
    choice_rt: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).choice_rt,
    response_correct: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).response_correct,
    choice_correct: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).choice_correct,
    task_factors: (snapshot: TrialSnapshotLike) => {
      const outcome = getOutcome(snapshot);
      const scoreBefore = options.scoreTracker.peek();
      const scoreAfter = scoreBefore + (learningPhase ? outcome.score_delta : 0);
      return {
        stage: choicePhase,
        block_kind: blockKind,
        block_idx: blockIdx,
        block_num: blockNum,
        trial_idx: trialIdx,
        pair_id: pairId,
        left_role: leftRole,
        right_role: rightRole,
        correct_role: correctRoleValue,
        feedback_enabled: learningPhase,
        left_symbol_id: leftSymbolId,
        right_symbol_id: rightSymbolId,
        response_timeout: responseTimeout,
        response_key: outcome.response_key,
        response_side: outcome.response_side,
        selected_role: outcome.selected_role,
        chosen_role: outcome.chosen_role,
        choice_timeout: outcome.choice_timeout,
        choice_forced: outcome.choice_forced,
        choice_rt: outcome.choice_rt,
        response_correct: outcome.response_correct,
        choice_correct: outcome.choice_correct,
        score_total_before: scoreBefore,
        score_total: scoreAfter
      };
    }
  });
  choice.to_dict();
  set_trial_context(choice, {
    trial_id: trial.trial_id,
    phase: choicePhase,
    deadline_s: responseTimeout,
    valid_keys: [leftKey, rightKey],
    block_id: blockId,
    condition_id: pairId,
    task_factors: {
      stage: choicePhase,
      block_kind: blockKind,
      block_idx: blockIdx,
      block_num: blockNum,
      trial_idx: trialIdx,
      pair_id: pairId,
      left_role: leftRole,
      right_role: rightRole,
      correct_role: correctRoleValue,
      feedback_enabled: learningPhase,
      left_symbol_id: leftSymbolId,
      right_symbol_id: rightSymbolId,
      response_timeout: responseTimeout
    },
    stim_id: `${leftSymbolId}+${rightSymbolId}`
  });

  if (learningPhase) {
    const feedback = trial
      .unit(feedbackPhase)
      .when(blockActiveWhen)
      .addStim((snapshot: TrialSnapshotLike) =>
        stimBank.get((getOutcome(snapshot).feedback_stim_id ?? "feedback_incorrect") as string)
      );
    feedback.set_state({
      feedback_win: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).feedback_win,
      reward_probability: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).reward_probability,
      score_delta: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).score_delta,
      feedback_stim_id: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).feedback_stim_id,
      stim_id: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).feedback_stim_id ?? "feedback_incorrect",
      task_factors: (snapshot: TrialSnapshotLike) => ({
        stage: feedbackPhase,
        block_kind: blockKind,
        block_idx: blockIdx,
        block_num: blockNum,
        trial_idx: trialIdx,
        pair_id: pairId,
        selected_role: getOutcome(snapshot).selected_role,
        correct_role: correctRoleValue,
        choice_correct: getOutcome(snapshot).choice_correct,
        feedback_win: getOutcome(snapshot).feedback_win,
        reward_probability: getOutcome(snapshot).reward_probability,
        score_delta: getOutcome(snapshot).score_delta,
        score_total_before: options.scoreTracker.peek(),
        score_total: options.scoreTracker.peek() + getOutcome(snapshot).score_delta
      })
    });
    set_trial_context(feedback, {
      trial_id: trial.trial_id,
      phase: feedbackPhase,
      deadline_s: feedbackDuration,
      valid_keys: [],
      block_id: blockId,
      condition_id: pairId,
      task_factors: {
        stage: feedbackPhase,
        block_kind: blockKind,
        block_idx: blockIdx,
        block_num: blockNum,
        trial_idx: trialIdx,
        pair_id: pairId,
        selected_role: null,
        correct_role: correctRoleValue,
        choice_correct: null,
        feedback_win: null,
        reward_probability: null,
        score_delta: null,
        score_total: null
      },
      stim_id: (snapshot: TrialSnapshotLike) => getOutcome(snapshot).feedback_stim_id ?? "feedback_incorrect"
    });
    feedback.show({ duration: feedbackDuration, onset_trigger: getNumberTrigger(typedSettings, "feedback_onset") }).to_dict();
  } else {
    setTrialStateMany(trial, {
      feedback_win: null,
      reward_probability: null,
      score_delta: 0,
      feedback_stim_id: null
    });
  }

  const iti = trial.unit(itiPhase).when(blockActiveWhen).addStim(stimBank.get("iti_fixation"));
  set_trial_context(iti, {
    trial_id: trial.trial_id,
    phase: itiPhase,
    deadline_s: itiDuration,
    valid_keys: [],
    block_id: blockId,
    condition_id: pairId,
    task_factors: {
      stage: itiPhase,
      block_kind: blockKind,
      block_idx: blockIdx,
      block_num: blockNum,
      trial_idx: trialIdx,
      pair_id: pairId,
      score_total: null
    },
    stim_id: "iti_fixation"
  });
  iti.show({ duration: itiDuration, onset_trigger: getNumberTrigger(typedSettings, "iti_onset") }).to_dict();
  iti.set_state({
    task_factors: (snapshot: TrialSnapshotLike) => {
      const scoreBefore = options.scoreTracker.peek();
      const scoreAfter = scoreBefore + (learningPhase ? getOutcome(snapshot).score_delta : 0);
      return {
        stage: itiPhase,
        block_kind: blockKind,
        block_idx: blockIdx,
        block_num: blockNum,
        trial_idx: trialIdx,
        pair_id: pairId,
        score_total_before: scoreBefore,
        score_total: scoreAfter
      };
    }
  });

  trial.finalize((snapshot: TrialSnapshotLike, runtime, helpers) => {
    // The shared reducer runs finalizers before it omits empty alternative branches.
    if (!snapshot.units[choicePhase]) return;
    const outcome = getOutcome(snapshot);
    const scoreBefore = options.scoreTracker.peek();
    const scoreDelta = learningPhase ? outcome.score_delta : 0;
    const scoreAfter = learningPhase ? options.scoreTracker.update(scoreDelta) : scoreBefore;

    const novel = !learningPhase && !outcome.choice_timeout && !["test_ab", "test_cd", "test_ef"].includes(pairId);
    const chooseA = novel && row.pair_roles.includes("A") ? outcome.selected_role === "A" : null;
    const avoidB = novel && row.pair_roles.includes("B") ? outcome.selected_role !== "B" : null;
    helpers.setTrialState("choose_a", chooseA);
    helpers.setTrialState("avoid_b", avoidB);
    helpers.setTrialState("choice_made", !outcome.choice_timeout);
    if (!learningPhase) {
      helpers.setTrialState("learning_passed", options.progress.passed);
      helpers.setTrialState("learning_blocks_completed", options.progress.completedBlocks);
    }
    helpers.setTrialState("response_key", outcome.response_key);
    helpers.setTrialState("response_side", outcome.response_side);
    helpers.setTrialState("selected_role", outcome.selected_role);
    helpers.setTrialState("chosen_role", outcome.chosen_role);
    helpers.setTrialState("choice_timeout", outcome.choice_timeout);
    helpers.setTrialState("choice_forced", outcome.choice_forced);
    helpers.setTrialState("response_rt", outcome.choice_rt);
    helpers.setTrialState("choice_rt", outcome.choice_rt);
    helpers.setTrialState("response_correct", outcome.response_correct);
    helpers.setTrialState("choice_correct", outcome.choice_correct);
    helpers.setTrialState("feedback_win", outcome.feedback_win);
    helpers.setTrialState("reward_probability", outcome.reward_probability);
    helpers.setTrialState("score_delta", scoreDelta);
    helpers.setTrialState("feedback_stim_id", outcome.feedback_stim_id);
    helpers.setTrialState("score_total_before", scoreBefore);
    helpers.setTrialState("score_total", scoreAfter);

    options.progress.totalChoiceTrials += 1;
    helpers.setTrialState("presentation_index", options.progress.totalChoiceTrials);

    if (learningPhase && row.is_block_last_trial) {
      const previousRows = runtime
        .getReducedRows()
        .filter((entry) => String(entry.block_id ?? "") === blockId);
      const currentTrialRow = {
        pair_id: pairId,
        response_correct: outcome.response_correct ?? false,
        response_rt: outcome.choice_rt,
        choice_timeout: outcome.choice_timeout,
        block_idx: blockIdx,
        block_id: blockId,
        block_kind: blockKind
      };
      const summary = evaluateLearningBlock([...previousRows, currentTrialRow], options.learningCriteria);
      options.progress.completedBlocks += 1;
      options.progress.passed = summary.passed;
      options.progress.lastSummary = summary;

      helpers.setTrialState("learning_block_passed", summary.passed);
      helpers.setTrialState("learning_overall_accuracy", summary.overall_accuracy);
      helpers.setTrialState("learning_total_trials", summary.total_trials);
      helpers.setTrialState("learning_total_correct", summary.total_correct);
      helpers.setTrialState("learning_mean_rt", summary.mean_rt);
      for (const [pair, accuracy] of Object.entries(summary.pair_accuracy)) {
        helpers.setTrialState(`learning_pair_accuracy_${pair}`, accuracy);
      }
      for (const [pair, passed] of Object.entries(summary.pair_passed)) {
        helpers.setTrialState(`learning_pair_passed_${pair}`, passed);
      }

      console.log(
        `[pss] learning block ${blockNum}: overall=${(summary.overall_accuracy * 100).toFixed(1)}% ` +
          `passed=${summary.passed} pair=${JSON.stringify(summary.pair_accuracy)}`
      );
      if (blockNum === Number(options.maxLearningBlocks) && !summary.passed) {
        console.log(
          `[pss] learning criterion was not met within ${Number(options.maxLearningBlocks)} block(s); proceeding to transfer.`
        );
      }
    }

    if (isTransferPair(pairId) && row.is_block_last_trial) {
      const previousRows = runtime
        .getReducedRows()
        .filter(
          (entry) =>
            String(entry.block_id ?? "") === blockId &&
            Number(entry.block_idx ?? -1) === blockIdx
        );
      const currentTrialRow = {
        pair_id: pairId,
        chosen_role: outcome.chosen_role,
        choose_a: chooseA,
        avoid_b: avoidB,
        selected_role: outcome.selected_role,
        choice_timeout: outcome.choice_timeout,
        response_rt: outcome.choice_rt
      };
      const summary = summarizeTransferBlock([...previousRows, currentTrialRow]);
      helpers.setTrialState("transfer_choose_a_rate", summary.choose_a_rate);
      helpers.setTrialState("transfer_avoid_b_rate", summary.avoid_b_rate);
      helpers.setTrialState("transfer_total_trials", summary.total_trials);
      helpers.setTrialState("transfer_timeouts", summary.timeouts);
      helpers.setTrialState("transfer_mean_rt", summary.mean_rt);
      for (const [role, rate] of Object.entries(summary.role_choice_rate)) {
        helpers.setTrialState(`transfer_role_choice_rate_${role.toLowerCase()}`, rate);
      }
      console.log(
        `[pss] transfer: role_rates=${JSON.stringify(summary.role_choice_rate)} timeouts=${summary.timeouts}`
      );
    }
  });

  return trial;
}

export { runTrial as run_trial };

export default runTrial;
