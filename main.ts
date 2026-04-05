import {
  StimBank,
  SubInfo,
  TaskSettings,
  TrialBuilder,
  mountTaskApp,
  next_trial_id,
  parsePsyflowConfig,
  reset_trial_counter,
  set_trial_context,
  type CompiledTrial
} from "psyflow-web";

import { runTrial } from "./src/run_trial";
import {
  buildLearningBlockSchedule,
  buildRoleAssignment,
  buildTransferBlockSchedule,
  coerceSubjectId,
  DEFAULT_LEARNING_CRITERIA,
  DEFAULT_LEARNING_PROBABILITIES,
  DEFAULT_SYMBOL_IDS,
  formatPhaseLabel,
  LEARNING_PAIR_ORDER,
  resolveBlockSeed,
  ScoreTracker,
  TRANSFER_PAIR_ORDER,
  type LearningProgress,
  type RoleAssignment
} from "./src/utils";

const TASK_ID = "H000040-probabilistic-stimulus-selection";
const TASK_NAME = "Probabilistic Stimulus Selection Task";
const TASK_DESCRIPTION =
  "Browser companion for the canonical T000040 probabilistic stimulus selection task.";

type TaskSettingsView = TaskSettings & Record<string, unknown>;

type ConditionGenerationConfig = {
  learning_pair_order?: string[];
  transfer_pair_order?: string[];
  learning_trials_per_pair?: number;
  transfer_trials_per_pair?: number;
  learning_criteria?: Record<string, number>;
  max_learning_blocks?: number;
  left_right_balance_policy?: string;
  symbol_role_shuffle_policy?: string;
  no_response_policy?: string;
};

async function loadConfig() {
  const configUrl = new URL("./config/config.yaml", import.meta.url);
  const response = await fetch(configUrl);
  if (!response.ok) {
    throw new Error(`Failed to load config: ${response.status} ${response.statusText}`);
  }
  const yamlText = await response.text();
  return parsePsyflowConfig(yamlText, import.meta.url);
}

function getResponseKeyLabels(settings: TaskSettingsView): { left: string; right: string } {
  const keyLabels = (settings.response_key_labels as Record<string, unknown> | undefined) ?? {};
  return {
    left: String(keyLabels.left ?? String(settings.response_key_left ?? "a").toUpperCase()),
    right: String(keyLabels.right ?? String(settings.response_key_right ?? "l").toUpperCase())
  };
}

function setManySettings(target: TaskSettingsView, values: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(values)) {
    target[key] = value;
  }
}

function createInstructionTrial(stimBank: StimBank, settings: TaskSettingsView): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: next_trial_id(),
    block_id: "instructions",
    trial_index: -1,
    condition: "instructions"
  });

  const { left, right } = getResponseKeyLabels(settings);
  const unit = trial.unit("instructions").addStim(
    stimBank.get_and_format("instruction_text", {
      left_key_label: left,
      right_key_label: right
    })
  );

  if (Boolean(settings.voice_enabled) && stimBank.has("instruction_text_voice")) {
    unit.addStim(stimBank.get("instruction_text_voice"));
  }

  set_trial_context(unit, {
    trial_id: trial.trial_id,
    phase: "instructions",
    deadline_s: null,
    valid_keys: ["space"],
    block_id: "instructions",
    condition_id: "instructions",
    task_factors: {
      stage: "instructions",
      left_key: String(settings.response_key_left ?? "a"),
      right_key: String(settings.response_key_right ?? "l")
    },
    stim_id: "instruction_text"
  });
  unit.waitAndContinue({ keys: ["space"] });
  return trial.build();
}

function createBlockReadyTrial(options: {
  stimBank: StimBank;
  phase: "learning" | "transfer";
  phaseLabel: string;
  blockId: string;
  blockNum: number;
  when: () => boolean;
  readyDuration: number;
}): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: next_trial_id(),
    block_id: options.blockId,
    trial_index: options.blockNum - 1,
    condition: `${options.phase}_ready`
  });

  const unit = trial.unit(`${options.phase}_ready`).when(options.when).addStim(
    options.stimBank.get_and_format("block_ready", {
      phase_label: options.phaseLabel
    })
  );

  set_trial_context(unit, {
    trial_id: trial.trial_id,
    phase: `${options.phase}_ready`,
    deadline_s: null,
    valid_keys: [],
    block_id: options.blockId,
    condition_id: `${options.phase}_ready`,
    task_factors: {
      stage: `${options.phase}_ready`,
      phase_label: options.phaseLabel,
      block_id: options.blockId,
      block_num: options.blockNum
    },
    stim_id: "block_ready"
  });
  unit.show({ duration: options.readyDuration });
  return trial.build();
}

function createGoodbyeTrial(
  stimBank: StimBank,
  progress: LearningProgress,
  scoreTracker: ScoreTracker
): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: next_trial_id(),
    block_id: "good_bye",
    trial_index: progress.totalChoiceTrials,
    condition: "good_bye"
  });
  const unit = trial.unit("good_bye").addStim(stimBank.get("good_bye"));
  set_trial_context(unit, {
    trial_id: trial.trial_id,
    phase: "good_bye",
    deadline_s: null,
    valid_keys: ["space"],
    block_id: "good_bye",
    condition_id: "good_bye",
    task_factors: {
      stage: "good_bye",
      learning_passed: progress.passed,
      total_trials: progress.totalChoiceTrials,
      score_total: scoreTracker.peek()
    },
    stim_id: "good_bye"
  });
  unit.set_state({
    task_factors: () => ({
      stage: "good_bye",
      learning_passed: progress.passed,
      total_trials: progress.totalChoiceTrials,
      score_total: scoreTracker.peek()
    })
  });
  unit.waitAndContinue({ keys: ["space"] });
  return trial.build();
}

function buildTrials(
  settings: TaskSettingsView,
  stimBank: StimBank,
  conditionGeneration: ConditionGenerationConfig,
  scoreTracker: ScoreTracker,
  progress: LearningProgress
): CompiledTrial[] {
  reset_trial_counter();

  const subjectId = coerceSubjectId(settings.subject_id ?? 101);
  const roleAssignment: RoleAssignment = buildRoleAssignment({
    subjectId,
    seedBase: Number(settings.overall_seed ?? 40040),
    symbolIds: [...DEFAULT_SYMBOL_IDS],
    policy: String(
      conditionGeneration.symbol_role_shuffle_policy ??
        settings.symbol_role_shuffle_policy ??
        "random_per_subject"
    )
  });

  settings.role_assignment = roleAssignment;
  settings.role_assignment_policy = String(
    conditionGeneration.symbol_role_shuffle_policy ??
      settings.symbol_role_shuffle_policy ??
      "random_per_subject"
  );
  settings.symbol_pool = [...roleAssignment.symbol_ids];

  const maxLearningBlocks = Math.max(
    1,
    Number(conditionGeneration.max_learning_blocks ?? settings.max_learning_blocks ?? 6)
  );
  const learningConditions = (
    conditionGeneration.learning_pair_order ?? (settings.learning_conditions as string[]) ?? LEARNING_PAIR_ORDER
  ).map(String);
  const transferConditions = (
    conditionGeneration.transfer_pair_order ?? (settings.transfer_conditions as string[]) ?? TRANSFER_PAIR_ORDER
  ).map(String);
  const learningTrialsPerPair = Math.max(
    1,
    Number(conditionGeneration.learning_trials_per_pair ?? settings.learning_trials_per_pair ?? 20)
  );
  const transferTrialsPerPair = Math.max(
    1,
    Number(conditionGeneration.transfer_trials_per_pair ?? settings.transfer_trials_per_pair ?? 10)
  );
  const learningCriteria = {
    ...DEFAULT_LEARNING_CRITERIA,
    ...(settings.learning_criteria as Record<string, number> | undefined),
    ...(conditionGeneration.learning_criteria ?? {})
  };
  const learningProbabilities = {
    ...DEFAULT_LEARNING_PROBABILITIES,
    ...(settings.learning_probabilities as Record<string, Record<string, number>> | undefined)
  };
  const leftRightBalancePolicy = String(
    conditionGeneration.left_right_balance_policy ??
      settings.left_right_balance_policy ??
      "exact_within_block"
  );
  const readyDuration = Number(settings.ready_duration ?? 3.0);

  const trials: CompiledTrial[] = [];
  trials.push(createInstructionTrial(stimBank, settings));

  for (let blockIdx = 0; blockIdx < maxLearningBlocks; blockIdx += 1) {
    const blockNum = blockIdx + 1;
    const blockId = `learning_block_${String(blockNum).padStart(2, "0")}`;
    const blockWhen = () => !progress.passed;
    trials.push(
      createBlockReadyTrial({
        stimBank,
        phase: "learning",
        phaseLabel: formatPhaseLabel("learning", blockNum),
        blockId,
        blockNum,
        when: blockWhen,
        readyDuration
      })
    );

    const blockSeed = resolveBlockSeed(settings, blockIdx);
    const schedule = buildLearningBlockSchedule({
      blockIdx,
      blockSeed,
      pairOrder: learningConditions,
      trialsPerPair: learningTrialsPerPair,
      roleAssignment,
      learningProbabilities,
      leftRightBalancePolicy
    });

    for (const condition of schedule) {
      const trial = new TrialBuilder({
        trial_id: next_trial_id(),
        block_id: blockId,
        trial_index: condition.trial_idx - 1,
        condition: condition.pair_id
      });
      runTrial(trial, condition, {
        settings,
        stimBank,
        scoreTracker,
        progress,
        blockIdx,
        blockActiveWhen: blockWhen,
        learningCriteria,
        maxLearningBlocks
      });
      trials.push(trial.build());
    }
  }

  for (let completedBlocks = 1; completedBlocks <= maxLearningBlocks; completedBlocks += 1) {
    const blockWhen = () => progress.completedBlocks === completedBlocks;
    trials.push(
      createBlockReadyTrial({
        stimBank,
        phase: "transfer",
        phaseLabel: formatPhaseLabel("transfer", 1),
        blockId: "transfer_block",
        blockNum: 1,
        when: blockWhen,
        readyDuration
      })
    );

    const blockSeed = resolveBlockSeed(settings, completedBlocks);
    const schedule = buildTransferBlockSchedule({
      blockIdx: completedBlocks,
      blockSeed,
      pairOrder: transferConditions,
      trialsPerPair: transferTrialsPerPair,
      roleAssignment,
      leftRightBalancePolicy
    });

    for (const condition of schedule) {
      const trial = new TrialBuilder({
        trial_id: next_trial_id(),
        block_id: "transfer_block",
        trial_index: condition.trial_idx - 1,
        condition: condition.pair_id
      });
      runTrial(trial, condition, {
        settings,
        stimBank,
        scoreTracker,
        progress,
        blockIdx: completedBlocks,
        blockActiveWhen: blockWhen,
        learningCriteria,
        maxLearningBlocks
      });
      trials.push(trial.build());
    }
  }

  trials.push(createGoodbyeTrial(stimBank, progress, scoreTracker));
  return trials;
}

export async function main(root: HTMLElement): Promise<unknown> {
  const parsed = await loadConfig();
  const settings = TaskSettings.from_dict(parsed.task_config) as TaskSettingsView;
  const settingsView = settings as TaskSettingsView;
  const conditionGeneration = (parsed.raw.condition_generation ?? {}) as ConditionGenerationConfig;

  settingsView.triggers = parsed.trigger_config;
  setManySettings(settingsView, {
    learning_probabilities:
      (settingsView.learning_probabilities as Record<string, Record<string, number>> | undefined) ??
      DEFAULT_LEARNING_PROBABILITIES,
    learning_criteria:
      (settingsView.learning_criteria as Record<string, number> | undefined) ?? DEFAULT_LEARNING_CRITERIA,
    learning_conditions: settingsView.learning_conditions ?? [...LEARNING_PAIR_ORDER],
    transfer_conditions: settingsView.transfer_conditions ?? [...TRANSFER_PAIR_ORDER],
    learning_trials_per_pair: Number(
      conditionGeneration.learning_trials_per_pair ?? settingsView.learning_trials_per_pair ?? 20
    ),
    transfer_trials_per_pair: Number(
      conditionGeneration.transfer_trials_per_pair ?? settingsView.transfer_trials_per_pair ?? 10
    ),
    max_learning_blocks: Number(conditionGeneration.max_learning_blocks ?? settingsView.max_learning_blocks ?? 6),
    left_right_balance_policy: String(
      conditionGeneration.left_right_balance_policy ??
        settingsView.left_right_balance_policy ??
        "exact_within_block"
    ),
    symbol_role_shuffle_policy: String(
      conditionGeneration.symbol_role_shuffle_policy ??
        settingsView.symbol_role_shuffle_policy ??
        "random_per_subject"
    ),
    no_response_policy: String(
      conditionGeneration.no_response_policy ??
        settingsView.no_response_policy ??
        "timeout_counts_as_incorrect_on_learning"
    )
  });

  const subInfo = new SubInfo(parsed.subform_config);
  const stimBank = new StimBank(parsed.stim_config);

  if (Boolean(settingsView.voice_enabled)) {
    const voiceName =
      typeof settingsView.voice_name === "string" && settingsView.voice_name.trim().length > 0
        ? settingsView.voice_name
        : "zh-CN-YunyangNeural";
    stimBank.convert_to_voice("instruction_text", {
      voice: voiceName,
      assetBaseUrl: new URL("./assets/", import.meta.url),
      fallbackToSpeech: true
    });
  }

  const scoreTracker = new ScoreTracker(0);
  const progress: LearningProgress = {
    passed: false,
    completedBlocks: 0,
    totalChoiceTrials: 0,
    lastSummary: null
  };

  return mountTaskApp({
    root,
    task_id: TASK_ID,
    task_name: TASK_NAME,
    task_description: TASK_DESCRIPTION,
    settings,
    subInfo,
    stimBank,
    buildTrials: () => buildTrials(settingsView, stimBank, conditionGeneration, scoreTracker, progress)
  });
}

export default main;
