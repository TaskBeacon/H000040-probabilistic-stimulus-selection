import { describe, it, expect } from "vitest";
import {
  ExecutionRecorder, parsePsyflowConfig, resolveValue, StimBank, TaskSettings, type RawStageRow
} from "psyflow-web";
import config from "../config/config.yaml?raw";
import { buildTrials } from "../main";

function simulate(succeed: boolean) {
  const parsed = parsePsyflowConfig(config, import.meta.url);
  const settings = TaskSettings.from_dict(parsed.task_config);
  settings.add_subinfo({subject_id: 999, preview_mode: "demo"});
  settings.triggers = parsed.trigger_config;
  const bank = new StimBank(parsed.stim_config);
  const recorder = new ExecutionRecorder();
  const trials = buildTrials(settings, bank);
  for (const compiled of trials) {
    recorder.ensureTrial(compiled);
    const row = compiled.trial_state;
    for (const unit of compiled.units) {
      const snapshot = recorder.buildSnapshot(compiled.trial_id);
      if (unit.when && !resolveValue(unit.when, snapshot, recorder)) continue;
      const state: Record<string, unknown> = {};
      if (unit.unit_label.endsWith("_choice")) {
        const timeout = row.trial_idx === 2;
        const key = succeed && row.correct_role === row.right_role ? "l" : "a";
        state.response = timeout ? null : key;
        state.rt = timeout ? null : .42;
      }
      snapshot.units[unit.unit_label] = state;
      for (const [key, value] of Object.entries(unit.state_patch ?? {})) {
        state[key] = resolveValue(value, snapshot, recorder);
      }
      recorder.storeStageResult(compiled, unit.unit_label, state, {} as RawStageRow, unit.export_to_reduced);
    }
    recorder.finalizeTrial(compiled);
  }
  return recorder.getReducedRows();
}

describe("adaptive learning and transfer", () => {
  it("advances after the first successful block and skips all inactive branches", () => {
    const rows = simulate(true);
    expect(rows).toHaveLength(210);
    expect(rows[0]).toMatchObject({subject_id:"999", run_mode:"demo", left_role:"D", left_symbol_id:"kana_4",
      learning_choice_response_trigger:32, choice_correct:true});
    expect(rows[1]).toMatchObject({choice_timeout:true, choice_forced:false, choice_correct:false,
      reward_probability:null, learning_choice_timeout_trigger:33});
    expect(rows[59]).toMatchObject({learning_block_passed:true, learning_total_correct:59});
    expect(rows[60]).toMatchObject({pair_id:"test_bf", left_role:"F", left_symbol_id:"kana_6",
      response_correct:null, feedback_win:null, score_delta:0, learning_passed:true});
    expect(rows[209]).toMatchObject({presentation_index:210, transfer_total_trials:150,
      transfer_timeouts:1, score_total:rows[59].score_total});
  });

  it("preserves exactly six failed blocks and a single transfer test", () => {
    const rows = simulate(false);
    expect(rows).toHaveLength(510);
    expect(rows[360]).toMatchObject({learning_blocks_completed:6, learning_passed:false});
    expect(rows[509]).toMatchObject({presentation_index:510, transfer_total_trials:150});
    expect(new Set(rows.map(r => r.trial_id)).size).toBe(510);
  });
});
