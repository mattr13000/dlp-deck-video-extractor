# Decisions

With three or more open product choices, offer an offline form instead of asking them one by one in the chat. Below three, ask in the chat, one at a time.

Write the questions to a file outside the project tree, for example in your temporary folder, then create the form:

    node .harness/run.mjs decide form search-page --from questions.json --open

    {"title": "Search page", "context": "Optional intro for the user.", "questions": [
      {"id": "layout", "question": "List or grid?", "context": "Optional detail.",
       "options": [{"id": "list", "label": "List", "impact": "Denser, better on phones"},
                   {"id": "grid", "label": "Grid", "impact": "More visual, needs images"}],
       "recommended": "list"}]}

Names and ids are short lowercase slugs. Each question has at least two options. `later` is reserved for "decide later". Give every question a recommendation and its impact, in the user's language. The form lets the user accept all recommendations, change exceptions, defer and comment. It keeps a draft in their browser.

The user copies the answers from the form and pastes them in the chat:

    DECISIONS search-page
    layout = grid | we already have images
    filters = later

Record the pasted text exactly, through standard input or a file, then read it back:

    node .harness/run.mjs decide record search-page answers.txt
    node .harness/run.mjs decide show search-page

`?` means still open. Recording refuses unknown questions or options without storing anything. Decisions are shared by every worktree and stay out of Git, like tickets. Name the decision in the ticket's `## Open decisions` and copy the chosen options there. To change the questions, run `decide form NAME --from FILE` again: answers to questions that remain are kept. Ask again about questions left open or deferred when they block the work.
