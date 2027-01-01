# Neighbours

What others do in the same field. This rests on the README and the licence of each project, and on the pages named with it, read on 1 January 2027. We did not run any of them and did not read their code, so something may be missing or wrong here. Tell us in an issue, and we repair it.

Most of them do more than Checkpoint. It does one thing: it hands work over, with what was decided, by whom and why, what is open, and what was wrong.

## When another one fits better

- **You use one agent on one computer.** Its own memory may be enough. [Claude Code](https://code.claude.com/docs/en/memory) reads the `CLAUDE.md` that you write, or your `AGENTS.md` when there is no `CLAUDE.md`, and keeps notes by itself in a folder for each repository, without any setup.
- **You want to find things by their meaning.** `checkpoint find` goes by words only. [Mem0](https://github.com/mem0ai/mem0) (Apache-2.0) remembers what users said and like, for assistants and products. [Basic Memory](https://github.com/basicmachines-co/basic-memory) (AGPL-3.0) keeps notes as Markdown files that you and your AI both read and write.
- **You want everything recorded without asking the agent.** Look at ai-memory, claude-mem, SpecStory or Entire below.
- **You need to know which task can begin now.** Look at Beads.

## From one agent to the next

**[ai-memory](https://github.com/akitaonrails/ai-memory)** (MIT). A server that you run. Hooks in more than twenty agents record the work, and the next agent gets a handoff that says where the last one stopped, what failed and what is open. The memory is Markdown in git, with a search by words, links and, if you want, meaning, and it works for teams. It is the nearest to our purpose and does much more. Checkpoint needs no server on one computer, and an agent writes down on purpose what matters, in items with a fixed form.

**[Beads](https://github.com/gastownhall/beads)** (MIT). An issue tracker for agents: a graph of tasks that wait for each other, in Dolt, a database with versions. An agent can claim a task, `bd remember` keeps facts about the project, `bd init` writes its instructions into `AGENTS.md`, and it syncs through your git remote. Checkpoint has no order of tasks. It keeps a picture of the whole, with decisions, questions and lessons beside the tasks.

**[agent-mem](https://github.com/lmaksym/agent-mem)** (MIT, alpha). A folder `.context/` of Markdown files with decisions, patterns, mistakes and lessons, with commands to commit, branch and merge. It is on npm, sets itself up in the files of your agents, and can push its folder to a remote. Checkpoint keeps single items with an id that stays and a person's own words, and a merge stops when both sides changed one item. agent-mem has a command that settles conflicts by itself. Its last change is from 23 February 2026.

**[Entire CLI](https://github.com/entireio/cli)** (MIT). It belongs to a git host for people and agents, and saves the prompts, the transcript and the touched files of each agent session as a checkpoint that is linked to a commit of your code. It can resume the session later, searches by words and meaning, and redacts the secrets that it detects. Its add-on [entire-brain](https://docs.entire.com/guides/brain/overview) makes a project memory out of this, your documents and your code, with the reasons for decisions. A checkpoint of ours holds no transcript and is not tied to commits of code. The full record can lie beside it, on your computer only, and is never pushed.

**[claude-mem](https://github.com/thedotmack/claude-mem)** (Apache-2.0). A second agent takes notes while yours works, and the next session starts with a short index of them. It works with Claude Code, Codex, Cursor, OpenCode and more, and can sync through its own service. In Checkpoint the agent that did the work writes the notes itself.

**[AgentMemory](https://github.com/rohitg00/agentmemory)** (Apache-2.0). A server on your computer that many agents share through hooks or MCP: what one saves, another can recall, with the session that it came from. Checkpoint needs no server on one computer, and hands over the whole picture instead of single answers to a search.

**[SpecStory](https://github.com/specstoryai/getspecstory)** (Apache-2.0). It saves the whole conversations with many agents in `.specstory/history/`, and can resume a session in another agent. An optional cloud makes them searchable for a team. A checkpoint holds no conversation, only what came out of it.

## Memory with a history

**[mnem](https://github.com/Uranid/mnem)** (Apache-2.0). A graph of knowledge with versions, made out of code, documents and chats, and searched by meaning, words and links. It has branches, a three-way merge, and facts that can be revoked, and its own program is the server for push and pull. It is made for finding and has one writer at a time. Checkpoint is made for handing over, and lies in plain git, where many can write at once.

**[Memoria](https://github.com/matrixorigin/memoria)** (Apache-2.0). Memories in the database MatrixOne, with snapshots, branches, merge and a way back. It searches by meaning, looks for contradictions by itself, connects to agents through MCP, and has a hosted service. Checkpoint needs no database, only git and Node.

**[memgit](https://pypi.org/project/memgit/)** (MIT). One small file for each memory, with commit, diff, merge and rollback. It connects to many agents through MCP, takes over what Claude Code remembers, and syncs through a git remote or, for money, through its own encrypted service. When both sides changed the same memory, memgit takes the newest one. Checkpoint stops and asks.

**[Contexa](https://github.com/swadhinbiswas/contexa)** (MIT). The paper below as a library in seven languages, over a folder `.GCC/` of Markdown and YAML that also holds a running log of observations, thoughts and actions. Checkpoint uses real git instead of files that follow its model, and keeps single items instead of summaries. The README of Contexa does not say what happens when two sides contradict each other. Its last change is from March 2026.

**[Git Context Controller, arXiv 2508.00031](https://arxiv.org/abs/2508.00031)**. The paper gives an agent the commands COMMIT, BRANCH, MERGE and CONTEXT over a folder with a roadmap, summaries and a detailed log, and reports better results on SWE-Bench and BrowseComp with it. We share the idea that memory should have a history like code. Checkpoint measures no such gain, and it adds what we did not find in the part we read: single items with their source, two times, a filter for secrets, and events. (We read the summary, the introduction and the part on the files, not the whole paper.)

## A whole agent

**[Letta Code](https://github.com/letta-ai/letta-code)** (Apache-2.0). An agent that rewrites its own memory, skills and prompts over time, tracks all of its context with git, and can sync it to a GitHub repository of yours. Checkpoint is no agent and changes nobody's prompt: any agent can write to it, and any other can read it.
