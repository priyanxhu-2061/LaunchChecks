# Code review

A review reads the code and answers 34 topics that fast-built apps often miss. It does not run anything. `lc` is the tool named in the skill that sent you here.

1. Run `lc topics`. It lists each topic with what to look for.
2. Look at `codeFiles` in the output of `lc start`.
   - **Up to 150:** answer all topics yourself. Follow the "Rules" part of `${CLAUDE_PLUGIN_ROOT}/agents/review-data.md`, and write your answers as a JSON file.
   - **More than 150:** tell the user that four reviewers will work at the same time, and that a large review can cost several dollars (about $5.50 for 1,300 files when we measured it). Start the agents `launchchecks:review-data`, `launchchecks:review-access`, `launchchecks:review-failure` and `launchchecks:review-upkeep` together. Give each the source folder and the output of `lc topics --group GROUP` for its group. Save each answer as its own JSON file, without changing it.
3. Keep the JSON files outside the tested project, for example in the run folder. Run `lc review --run DIR --file A.json`, with one `--file` for each file.
4. If an answer is refused, open the code it is about and correct the answer. Do not guess a line to get past the check. If you cannot find the place, answer `cannot-tell`.
5. Open the code behind every `high` problem yourself. If it does not hold up, correct the answer and run `lc review` again with it.

When you tell the user about the review:

- Put the `high` problems first. Name the file, and what could happen.
- Say that these come from reading the code and were not tested. Never say that a topic "passed".
- Mention how many topics could not be answered.
