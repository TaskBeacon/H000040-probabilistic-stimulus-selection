# Validation Checklist

Use this checklist after the web port is created.

## Structural Checks

- [ ] `taskbeacon.yaml` uses `id: H000040` and `variant: html`
- [ ] `slug` matches the local canonical task
- [ ] `main.ts` exports a `main(root)` entry point
- [ ] `src/run_trial.ts` exists and builds the logical trial stages
- [ ] `src/utils.ts` exists and contains the schedule, outcome, and summary helpers
- [ ] `notify-psyflow-web.yml` exists under `.github/workflows`

## Semantic Checks

- [ ] The trial order is choice -> feedback (learning only) -> iti
- [ ] The valid response keys are `a` and `l`
- [ ] `train_ab`, `train_cd`, and `train_ef` are the only learning conditions
- [ ] The fifteen `test_*` pairings are the only transfer conditions
- [ ] Learning blocks repeat until criterion is met or the six-block cap is reached
- [ ] The transfer block uses the completed-learning-block count when selecting its seed
- [ ] Missing responses are treated as learning timeouts and remain feedback-free in transfer
- [ ] The goodbye screen offers the exit key without revealing the hidden score
- [ ] The instruction voice remains disabled when `voice_enabled: false`

## Data Checks

- [ ] Reduced rows are one row per presented choice trial. Test 210 rows on first-block success and 510 at the cap.
- [ ] Reduced rows preserve the local top-level fields:
  `subject_id`, `run_mode`, `presentation_index`, `trial_id`, `block_id`, `block_idx`, `block_num`, `block_kind`, `phase`, `phase_kind`, `condition`,
  `condition_id`, `pair_id`, `pair_roles`, `left_role`, `right_role`, `correct_role`,
  `left_symbol_id`, `right_symbol_id`, `pair_trial_idx`, `trial_idx`, `feedback_enabled`,
  `score_total_before`, `score_total`, `response_key`, `response_side`, `selected_role`,
  `chosen_role`, `choice_timeout`, `choice_forced`, `response_rt`, `choice_rt`,
  `response_correct`, `choice_correct`, `feedback_win`, `reward_probability`, `score_delta`,
  `feedback_stim_id`
- [ ] `trial_id` stays monotonic for the scored trials
- [ ] `block_id`, `block_idx`, `trial_idx`, and `condition` match the local trial metadata
- [ ] `score_total_before` and `score_total` match the hidden cumulative score logic
- [ ] `response_correct` and `choice_correct` match the learning/transfer distinction

## Browser Checks

- [ ] The task loads through the shared `psyflow-web` runner
- [ ] `H000040-probabilistic-stimulus-selection` appears in the generated task manifest
- [ ] The kana symbols render correctly in the 1280x720 preview shell
- [ ] The instruction text, feedback text, block-ready text, and goodbye text remain readable in the browser
- [ ] The optional instruction voice asset is present, but `voice_enabled` remains off by default
- [ ] The transfer variants only become active after the corresponding number of learning blocks has completed

## Notes

- Do not shorten block or trial counts for this task unless you are intentionally creating a separate preview variant.
- Hardware trigger codes are retained in config for provenance, but the browser runtime does not emit serial triggers.
- The runtime-dependent transfer seed is preserved by compiling one transfer schedule variant per possible completed-learning-block count.
