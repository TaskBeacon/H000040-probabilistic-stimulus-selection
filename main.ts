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
  DEFAULT_SYMBOL_IDS,
  resolveBlockSeed,
  ScoreTracker,
  type LearningProgress,
  type RoleAssignment
} from "./src/utils";

const TASK_ID = "H000040-probabilistic-stimulus-selection";
const TASK_NAME = "Probabilistic Stimulus Selection Task";
const TASK_DESCRIPTION =
  "Browser companion for the canonical T000040 probabilistic stimulus selection task.";

type TaskSettingsView = TaskSettings & Record<string, unknown>;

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

function createInstructionTrial(stimBank: StimBank, settings: TaskSettingsView): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: "instructions",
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
  trial.excludeFromReduced();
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
  onsetTrigger: number;
  readyId: string;
}): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: options.readyId,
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
  unit.show({ duration: options.readyDuration, onset_trigger: options.onsetTrigger });
  trial.excludeFromReduced();
  return trial.build();
}

function createGoodbyeTrial(
  stimBank: StimBank,
  progress: LearningProgress,
  scoreTracker: ScoreTracker
): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: "good_bye",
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
  trial.excludeFromReduced();
  return trial.build();
}

export function buildTrials(
  settings: TaskSettingsView,
  stimBank: StimBank
): CompiledTrial[] {
  reset_trial_counter();
  const scoreTracker = new ScoreTracker(0);
  const progress: LearningProgress = {
    passed: false, completedBlocks: 0, totalChoiceTrials: 0, lastSummary: null
  };
  const subjectId = coerceSubjectId(settings.subject_id);
  const roleAssignment: RoleAssignment = buildRoleAssignment({
    subjectId,
    seedBase: Number(settings.overall_seed),
    symbolIds: [...DEFAULT_SYMBOL_IDS],
    policy: String(settings.symbol_role_shuffle_policy)
  });
  settings.role_assignment = roleAssignment;
  settings.role_assignment_policy = settings.symbol_role_shuffle_policy;
  settings.symbol_pool = [...roleAssignment.symbol_ids];

  const maxLearningBlocks = Number(settings.max_learning_blocks);
  const learningConditions = settings.learning_conditions as string[];
  const transferConditions = settings.transfer_conditions as string[];
  const learningTrialsPerPair = Number(settings.learning_trials_per_pair);
  const transferTrialsPerPair = Number(settings.transfer_trials_per_pair);
  const learningCriteria = settings.learning_criteria as Record<string, number>;
  const learningProbabilities = settings.learning_probabilities as Record<string, Record<string, number>>;
  const leftRightBalancePolicy = String(settings.left_right_balance_policy);
  const readyDuration = Number(settings.ready_duration);
  const onsetTrigger = Number((settings.triggers as Record<string, number>).block_onset);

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
        phaseLabel: String(settings.learning_label).replace("{block_num}", String(blockNum)),
        onsetTrigger, readyId: "learning_ready_" + blockNum,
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
      trials.push(trial.omitIfEmpty().build());
    }
  }

  for (let completedBlocks = 1; completedBlocks <= maxLearningBlocks; completedBlocks += 1) {
    const blockWhen = () => progress.completedBlocks === completedBlocks;
    trials.push(
      createBlockReadyTrial({
        stimBank,
        phase: "transfer",
        phaseLabel: String(settings.transfer_label),
        onsetTrigger, readyId: "transfer_ready_" + completedBlocks,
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
      trials.push(trial.omitIfEmpty().build());
    }
  }

  trials.push(createGoodbyeTrial(stimBank, progress, scoreTracker));
  return trials;
}

export async function main(root: HTMLElement): Promise<unknown> {
  const parsed = await loadConfig();
  const settings = TaskSettings.from_dict(parsed.task_config) as TaskSettingsView;
  const settingsView = settings as TaskSettingsView;
  settingsView.triggers = parsed.trigger_config;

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

  return mountTaskApp({
    root,
    task_id: TASK_ID,
    task_name: TASK_NAME,
    task_description: TASK_DESCRIPTION,
    settings,
    subInfo,
    stimBank,
    buildTrials: () => buildTrials(settingsView, stimBank)
  });
}

export default main;
