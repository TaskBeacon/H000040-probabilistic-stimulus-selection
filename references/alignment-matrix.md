# Alignment Matrix

Canonical local task: `T000040-probabilistic-stimulus-selection`
Web companion task: `H000040-probabilistic-stimulus-selection`

## Must Align

| Area | Canonical Python task | Web companion | Notes |
|---|---|---|---|
| Task meaning | Chinese probabilistic stimulus selection task | same | Preserve the learning/transfer structure and kana role assignment. |
| Task identity | `slug: probabilistic-stimulus-selection` | same | Keep the same conceptual task name and numeric pairing. |
| Block semantics | learning blocks repeat until criteria are met or `max_learning_blocks=6`; transfer follows | same | The browser port must preserve criterion-driven repetition. |
| Condition set | three learning pairs and fifteen transfer pairs | same | Keep `train_ab`, `train_cd`, `train_ef`, and all `test_*` pairings. |
| Stage order | choice -> feedback (learning only) -> iti | same | There is no trial-level fixation stage in this task. |
| Response window | `4.0 s` with keys `a` and `l` | same | Keep the response deadline and valid keys aligned. |
| Score logic | hidden cumulative score increments only on rewarded learning trials | same | No participant-facing penalty is introduced. |
| Adaptive rule | learning criteria and completion-dependent transfer seed | same | The browser companion precompiles transfer variants to preserve the runtime-dependent seed selection. |
| Instruction meaning | Chinese instructions explain the two-key choice mapping and phase difference | same | Keep the wording in `config/config.yaml`. |
| Reduced export semantics | one logical trial per reduced row | same | Preserve the canonical analysis contract. |

## May Differ

| Area | Local task | Browser companion | Why it is allowed |
|---|---|---|---|
| Shell | PsychoPy desktop window | psyflow-web browser runtime | Platform-specific shell behavior is expected. |
| Fullscreen | Desktop window control | Shared web runner / preview shell | The browser companion can remain windowed for review. |
| Cursor | PsychoPy cursor behavior | Browser cursor policy | The shared runner owns cursor handling. |
| Hardware triggers | Mock driver by default | Trigger map kept as config metadata | The browser runtime does not emit serial triggers. |
| Save path | `./outputs/human` | Shared config value ignored by browser | Browser output is handled by the shared runner. |
| Voice playback | Local MP3 asset is preserved but disabled in config | Browser speech synthesis stays disabled by config | Keeps the browser companion text-only unless intentionally reconfigured. |
| Runtime backend | Python `random` in the local runtime | Shared PythonRandom | Determinism is preserved, but the implementation lives in TypeScript. |

## Keep In Task Repo

- `taskbeacon.yaml`
- `README.md`
- `config/config.yaml`
- `main.ts`
- `src/run_trial.ts`
- `src/utils.ts`
- `assets/README.md`
- `assets/instruction_text_voice.mp3`
- `references/alignment-matrix.md`
- `references/validation-checklist.md`

## Move To `psyflow-web`

- fullscreen and shell presentation
- preflight form and participant collection
- shared jsPsych runtime
- keyboard handling
- countdown helper
- generic browser export UI
- speech synthesis bridge

## Review Questions

- If the browser companion produces a different transfer seed for the same participant, did we lose the completed-learning-block dependency?
- If a learning block passes in the browser but not in the Python task, did the criterion thresholds or schedule generation drift?
- If a helper appears reusable across multiple `H` tasks, should it move into `psyflow-web` instead of staying in the task repo?
