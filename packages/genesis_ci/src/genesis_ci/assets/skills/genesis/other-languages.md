# Genesis for a project that is not Python

Follow this file when `map prepare` reports `"engine": "agent"`. It replaces sections
2, 3 and 5 of `SKILL.md`, except the parts of section 5 this file sends you to;
locating the CLI, rendering and the later requests stay as described there. The pages
the user gets are the same. `plan` and `submit` take their JSON the way `SKILL.md`
says: on standard input with `--input -` and a quoted heredoc, or from a file in the
temporary directory your environment names.

What differs is who finds things. Genesis has no analyzer for this language, so there
are no facts, no detected entries and no check that a flow leaves nothing out:

- **You** find the ways into the system, read the code and describe each flow.
- **The CLI** freezes the source, confirms that every quote you cite is in the frozen
  file at the lines you give, checks that the steps form one connected flow, and
  places each changed line on the step that cites it.

A path you do not draw is not reported as missing. Read each entry to its ends,
including the failure paths, before you submit.

## 1. Prepare

```
genesis map prepare --repo /absolute/app
genesis map prepare --repo /absolute/app --base MERGE_BASE --head REV
```

Without `--base` the session maps the code as it is. With `--base REV` it also lists
what changed since that revision. For one commit, a commit range, a branch, a pull
request or uncommitted work, choose `--base` and `--head` as step 1 of section 5 in
`SKILL.md` says; the flags mean the same here. Two things differ. This engine does
not count the untracked files it could read, and the report does not name them:
check `git status -s` yourself and add `--include-untracked` when new files belong to
the change. And `resumed` is true only once a plan is accepted; accepted explanations
are kept either way. Run `map size` first as `SKILL.md` says: here `prepare` only
freezes the files and takes seconds, but the file limit applies the same way. The
result has `session_id`, `files` (how many head-side files were frozen) and
`file_types`.

A review can remove the last source file. With a readable base, `files: 0` then
means the head is empty, not that the comparison is empty. Read `diff` and assess
the removals in `task_change`. When no head flow remains, skip planning and flow
submissions and render the changes off the map. A map without `--base` still needs
head source.

Tests are told apart by their path: a folder named `test`, `tests`, `__tests__`,
`spec`, `specs` or `e2e` anywhere in it, or a file name that starts with `test_` or
contains `.test.`, `.spec.`, `_test.` or `_spec.`. In `diff`, a test change has a
`kind` that starts with `test_`: go by that. A test file the rule misses is listed as
source and needs a verdict: use `unknown` and say in the note that it is a test.

If the project has some Python files, `prepare` answers with `"engine": "python"` and
reads only those. When its result has `other_languages.note`, most of the source, or
in a review most of the changed source, is in other languages: run it again with
`--engine agent`. The agent engine reads the
Python files too, without the Python analysis.

## 2. Plan

Find the entries yourself: routes, commands, jobs, queue and event handlers, exported
functions other systems call. Read the router, the command table and the job
registration, not only the file names. Then write the plan. It is what a reader sees
first, so write what the product does, not a list of endpoints.

```json
{
  "domains": [{"key": "checkout", "name": "Checkout"}],
  "flows": [
    {
      "key": "place",
      "name": "Place an order",
      "summary": "A shopper pays for a cart and gets a confirmation.",
      "tier": "primary",
      "domain": "checkout",
      "entries": [
        {
          "name": "POST /orders",
          "kind": "http_route",
          "evidence": [
            {"path": "src/routes.ts", "start_line": 6, "end_line": 9,
             "quote": "router.post(\"/orders\""}
          ]
        }
      ]
    }
  ]
}
```

```
genesis map plan --repo /absolute/app --session SESSION_ID --input -
```

- A flow is one business process a person would name. `tier` is `primary` for a process
  that decides something or has an effect, `supporting` for lookups and upkeep. Put the
  list, get, update and delete of one thing into one supporting flow.
- `kind` is one of `http_route`, `cli_command`, `task`, `scheduled`, `public_api`,
  `agent_tool`, `handler`, `main`.
- `quote` is a short piece of text copied from inside the cited lines. Line numbers
  refer to the file as `prepare` froze it.
- Each entry starts one flow. The plan can be submitted again; a flow whose entries did
  not change keeps its accepted description.
- In a change session you may plan only the flows the changed files belong to. Say so
  in your report.

Tell the user the scope before the long part: which flows you are about to describe and
what you left out.

## 3. Describe each flow

Take `next_task` from `status` and repeat until it is null or `task_change`.

```
genesis map status  --repo /absolute/app --session SESSION_ID
genesis map context --repo /absolute/app --session SESSION_ID --task TASK_ID
genesis map submit  --repo /absolute/app --session SESSION_ID --task TASK_ID --input -
genesis map query   --repo /absolute/app --session SESSION_ID --search "text"
```

`context` gives the entries with their source and, in a change session, the changes
this flow carries or could carry. Read on from there with your own tools; `query
--search` finds lines in the frozen source and gives each an `evidence_id` you can
cite instead of a range. With `--head REV` the frozen files are those of that
revision, not what is checked out: read them with `git show REV:path`, and take line
numbers from them or from `query`, never from the working tree. Without `--head` they
are the working tree as it was when `prepare` ran.

```json
{
  "name": "Place an order",
  "summary": "A shopper pays for a cart and gets a confirmation.",
  "steps": [
    {"key": "start", "name": "Shopper submits the order", "kind": "trigger",
     "evidence": [{"path": "src/routes.ts", "start_line": 6, "end_line": 7,
                   "quote": "router.post(\"/orders\""}]},
    {"key": "stock", "name": "Every item in stock?", "kind": "decision",
     "evidence": [{"path": "src/checkout.ts", "start_line": 15, "end_line": 15,
                   "quote": "inventory.inStock"}]},
    {"key": "out", "name": "Tell the shopper it is out of stock", "kind": "result",
     "evidence": [{"path": "src/checkout.ts", "start_line": 16, "end_line": 16,
                   "quote": "out_of_stock"}]},
    {"key": "charge", "name": "Charge the card", "kind": "external",
     "evidence": [{"path": "src/checkout.ts", "start_line": 20, "end_line": 20,
                   "quote": "stripe.charge"}]}
  ],
  "edges": [
    {"source": "start", "target": "stock", "relation": "sequence"},
    {"source": "stock", "target": "out", "relation": "branch", "branch": "no"},
    {"source": "stock", "target": "charge", "relation": "branch", "branch": "yes"}
  ],
  "observations": [
    {"statement": "Retries send no idempotency key, so a shopper can be charged twice.",
     "severity": "medium", "category": "data_integrity", "step": "charge",
     "evidence": [{"path": "src/checkout.ts", "start_line": 21, "end_line": 23,
                   "quote": "stripe.charge"}],
     "gap": "No test makes the payment provider time out."}
  ]
}
```

- Step `kind`: `trigger` (what sets the flow off; one per entry), `action`, `decision`,
  `external` (a call to an outside system: payment provider, database, model, queue),
  `result` (an end the user or caller sees).
- Name steps in business language. Cite the few lines that do what the step says, not
  the whole function: a change belongs to the step that cites its lines, and a wide
  citation pulls unrelated changes onto the step.
- Every step must be reachable from a trigger through edges.
- Edge `relation`: `sequence`, `branch`, `loop`, `exception`, `call`. A `branch` edge
  leaves a `decision` and names in `branch` the outcome it takes, in words a reader
  understands. A decision has an edge for each way it can go.
- Draw the failure paths and retry loops the code has.
- When the code does not show that a step happens, or that one step leads to another,
  set `"resolution": "candidate"` (likely) or `"unknown"` on that step or edge, with a
  `reason`. Only an `unknown` step may come without `evidence`. The page marks such a
  step as Unconfirmed or Unknown and draws such an edge as uncertain.
- `observations` are risks you noticed, each on a step with the lines that show it.
  `severity` is `info`, `low` or `medium`; `category` is `reliability`, `correctness`,
  `data_integrity`, `security`, `performance` or `other`.
- A flow takes at most 60 steps, 150 edges and 8 observations; more is refused.
- Do not send `anchors`, `omitted` or `unexpanded_reason`.
- **Stages.** A reader takes in about seven blocks across. The width of a flow is its
  longest path from the trigger to an end: branches that run side by side do not add
  to it. A flow that is wider gets `stages`: each folds a run of steps into one block
  that counts as one, and the reader opens the block to see its steps. Count before
  your first submission and put the stages in it. This is where you abstract, so name a stage for what its steps get done
  together ("Check the payment", not "Steps 3 to 6"):

  ```
  "stages": [
    {"key": "pay", "name": "Charge the card and handle a decline", "steps": ["charge", "declined", "retry"]}
  ]
  ```

  A stage holds two or more steps that run one after another; no step outside it may
  run between them. The trigger stays outside. Keep outside the stages the decisions
  and outcomes a reader needs to follow the flow, and fold the work in between. A step
  belongs to one stage at most.

A result with `too_wide` is accepted, but the flow is more than seven blocks across with
its stages folded: the map stays partial and `next_task` comes back to it until you add
or widen stages.

A submission is accepted or rejected as a whole. `errors` names each problem by the
step or edge it is about; fix them and submit again. `quote_not_found` means the text
is not in those lines of the frozen file: find the line with `query --search`, or read
the file at the session's head revision, and correct the range or cite the
`evidence_id`.

## 4. Changes since a revision

```
genesis map diff --repo /absolute/app --session SESSION_ID
```

In a change session, `diff` lists changed lines and file renames at any time, with
`before`, `after` and a `placement`. Each side names its own `path`.

- Whitespace edits are retained: spaces inside literals and indentation can change
  behavior. Read them before deciding whether they only change formatting.
- `source_renamed` and `test_renamed` preserve the old and new paths even when the
  contents are identical. Check imports, callers and configuration that still name
  the old path, including unchanged files. A move between source and test paths is
  a source change and needs a verdict. An empty renamed file has no line evidence:
  it appears under `unanalyzed_changes`, and `empty_file_renames` keeps the report
  partial. Read its path references separately and report that limitation.

- A change is `projected` when a step cites its lines. Describing the flows is what
  brings changes onto the map.
- For an `unassigned` change in code a flow runs through, add or widen a step so that it
  cites those lines, and submit the flow again. Leave a change unassigned only when no
  flow passes through it; report it as off the map.
- A change that only removes lines belongs to a step that cites the line just before
  or just after the place they were removed from. When the removed code was part of a
  flow, make that flow's step cite one of those lines. Only a deleted file has no line
  left to cite: its change stays off the map, so explain it and report it as off it.
- `unanalyzed_changes` are changed files Genesis does not read: configuration,
  documents, and code with an extension it does not read, such as `.mts`. Read them as
  step 4 of section 5 in `SKILL.md` says, and report what they change as your own
  reading. Changed files in `.genesis/` and in folders passed to `--exclude` are not
  listed: the limitation `changed_files_left_out` counts them by folder, untracked
  ones included. Give that count as files Genesis did not analyze.
- A session lists the first 200 changes. With more, the rest are not listed, `render`
  exits 2 even when every listed change is explained, and the report's limitations say
  `changes_truncated`. Tell the user the review covers only part of the change, and
  review a smaller range (fewer commits, or `--exclude PATH` for generated folders) to
  cover the rest.

The CLI takes explanations before any flow is described, but a change then has no
place on the map and is only listed as off it. So plan and describe the flows the
changed code belongs to first; only those flows are needed.

When the flows are done, `next_task` is `task_change`:

```
genesis map context --repo /absolute/app --session SESSION_ID --task task_change
genesis map submit  --repo /absolute/app --session SESSION_ID --task task_change --input -
```

```json
{
  "changes": [
    {
      "change_id": "chg_18745c68532a2379",
      "summary": "Free shipping now starts above $35 instead of $50.",
      "short_summary": "Free shipping from $35",
      "verdict": "covered",
      "note": "The test places orders at 35 and 35.01 and asserts which total includes shipping.",
      "tests": [
        {"name": "free shipping starts above 35", "asserts": true,
         "evidence": [{"path": "tests/checkout.test.ts", "start_line": 8, "end_line": 13,
                       "quote": "expect(total(35.01)).toBe(35.01)"}],
         "check": {"assertion": "expect(total(35.01)).toBe(35.01)",
                   "scenario": "An order of 35.01 qualifies for free shipping.",
                   "detects": "With the old threshold of 50, shipping is added and the total is above 35.01, failing this assertion."}}
      ]
    },
    {
      "change_id": "chg_8fd88ccb25378bae",
      "summary": "A card charge that times out is retried, up to 3 times.",
      "verdict": "not_reached",
      "note": "No test makes the payment provider time out."
    }
  ]
}
```

- `summary` says what is different for a user or another system, not which lines moved.
- Every change outside test files needs a `verdict` and a `note`. Find the tests
  yourself and read them:
  - `covered`: a cited test takes the changed path and would fail if this change were
    undone. At least one cited test has `"asserts": true`.
  - `reached_only`: tests run the code but miss the changed path, or assert nothing
    about it. Cite them; the note says what is missing.
  - `not_reached`: no test gets there. Cite none.
  - `unknown`: it could not be told; the note says why.
- `asserts` is true for a test that checks what the changed code produces, and
  false for one that only runs it. The tests cited for `reached_only` usually have
  it false.
- For `covered`, each test with `asserts: true` needs a `check`: copy the exact
  `assertion` from its cited head-side lines, describe the actual input/setup in
  `scenario`, and explain why undoing this particular change breaks the assertion
  in `detects`. Choose the verdict after reading the actual fixtures, parameter
  values and mocks, tracing that input into the changed behavior, and finding the
  exact observation checked. Read relevant definitions when this context is missing.
  Keep the head-side test, setup and assertion fixed; reason from source about the
  outcome with the change and with only this change undone. In `detects`, state those
  outcomes and why the same assertion accepts the current one and rejects the undone
  one. State, exception, mock and conditional failure checks can also qualify.
  Different results alone are insufficient: a test asserting a positive price accepts
  both 5 and 6, so it does not detect an added fee. An even-quantity test misses a fee
  that applies only to odd quantities. Both are `reached_only`. Do not substitute
  an invented input, an older test or a failure due to some other reverted change.
  If necessary evidence remains unresolved, use `unknown` and name what is missing.
  Revise the verdict when the concrete facts do not support it. Do not execute either
  version. The CLI checks the assertion text exists in the citation; it cannot
  establish that it is an assertion or prove your reasoning.
- One change can hold several values, such as two constants on neighbouring lines.
  `covered` needs, for each value, a test that would fail if that value were
  undone. When only some have one, use `reached_only` and name the others in the
  note.
- A change to a test file gets a `summary` and no verdict.
- Verdicts come from reading tests. Never say a test ran or passed.

This submission takes less than the one section 5 of `SKILL.md` describes for Python.
Anything else is refused:

- One entry per change, with `change_id`. There is no `change_ids`: when several
  changes are parts of one change in behaviour, give each its own entry.
- Tests are cited under `tests`, with evidence. There is no `test_ids`.
- `short_summary` and `effect` are optional, as in `SKILL.md`.
- There is no `risks` list. Read for risks as step 4 of section 5 in `SKILL.md`
  describes, with two differences: the CLI gives no `read_for_risks`,
  `unchanged_callers` or `lands_on` here, so find the callers of each changed function
  yourself, with `query --search` or your own search, and read them first. Then record
  each risk as an `observation` on the step it concerns and submit that flow again.
  The report ties an observation to a change only when one of its evidence items cites
  lines inside that change's `after` range in `diff`: cite those as well as the code
  the risk lands on. A risk that comes only from removed lines cannot be tied to a
  change; state it in your report as your own reading. A flow holds at most 8
  observations, map and review together: when there are more, keep the most serious
  and give the rest in your report as your own reading.

Assessments can be sent in several submissions; each replaces what was said before
about the changes it names.

## 5. Render and report

Render as in section 4 of `SKILL.md`. In a map session exit code 0 means every planned
flow is accepted. In a change session it means every listed change is explained, with
a verdict on each one outside the tests, and no more than 200 changes were found.
Planned flows you have not described do not change that exit code, so check `status`
before you call the map finished.

Report as described there, with one addition. Say in one sentence that Genesis has no
analyzer for this language: each step was checked against the source, and a path you
did not draw would not have been flagged.

After a change review, report instead as "Rendering and reporting a review" in section
5 of `SKILL.md` says, from "Give the user the path of `view.html`" to "Verdict words",
and add the same sentence. This engine lists no possibly affected or removed flows and
no possible entries, so leave those parts out. The risks are the observations you
recorded. Every verdict is your own reading of the tests, and the CLI checks only that
the lines you quote exist.
